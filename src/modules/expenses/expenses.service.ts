import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AppConfig } from '../../config/configuration';
import {
  ExpenseKind,
  PaymentMethodType,
  StockItemType,
} from '../../common/constants/enums';
import {
  DISH_UNIT_LABELS,
  EXPENSE_KIND_LABELS,
  formatQuantity,
  INGREDIENT_UNIT_LABELS,
} from '../../common/constants/labels';
import { Permission } from '../../common/constants/permissions';
import { type AuthUser, hasPermission } from '../../common/types/auth-user';
import { paginated } from '../../common/types/paginated';
import { optionalDateRange } from '../../common/utils/date-range';
import { money, sumMoney } from '../../common/utils/money';
import { TransactionService } from '../../database/transaction/transaction.service';
import { AuditAction } from '../audit/audit.actions';
import { AuditService } from '../audit/audit.service';
import { OrdersService } from '../orders/orders.service';
import { PaymentMethodsService } from '../payment-methods/payment-methods.service';
import { RealtimeService } from '../realtime/realtime.service';
import { ShiftsService } from '../shifts/shifts.service';
import { StockService } from '../stock/stock.service';
import { UsersService } from '../users/users.service';
import type {
  CancelExpenseDto,
  CreateCompanyExpenseDto,
  CreateCompanyGoodsDto,
  CreateMealExpenseDto,
  ExpenseListQueryDto,
  MealKind,
  SettleOrderExpenseDto,
} from './dto/expense.dto';
import {
  type ExpenseLine,
  ExpensesRepository,
} from './repo/expenses.repository';

const formatSum = (value: number) =>
  `${Math.round(value)
    .toLocaleString('ru-RU')
    .replace(/\u00a0/g, ' ')} сум`;

const UNIT_LABELS: Record<string, string> = {
  ...INGREDIENT_UNIT_LABELS,
  ...DISH_UNIT_LABELS,
};

/** «Говядина × 2 кг, Coca-Cola × 3 шт» — goods taken, for the log. */
const describeGoods = (lines: ExpenseLine[]) =>
  lines
    .map(
      (line) =>
        `${line.name} × ${formatQuantity(line.quantity)} ${UNIT_LABELS[line.unit] ?? line.unit}`,
    )
    .join(', ');

/** «Плов × 1, Чай × 2» — the dishes of a meal for the log. */
const describeLines = (lines: ExpenseLine[]) =>
  lines
    .map((line) => `${line.name} × ${formatQuantity(line.quantity)}`)
    .join(', ');

/**
 * «Расходы» — the POS tab next to Столы / С собой / Доставка / Зал.
 *
 * Who may do what:
 *  - расход компании and расход шефа: «Финансы»;
 *  - расход сотрудника: anyone who takes orders books a meal for himself and
 *    sees his own; «Финансы» books for any employee, sees everyone's and is
 *    the only one who cancels.
 */
@Injectable()
export class ExpensesService {
  private readonly timeZone: string;

  constructor(
    private readonly expenses: ExpensesRepository,
    private readonly orders: OrdersService,
    private readonly shifts: ShiftsService,
    private readonly stock: StockService,
    private readonly paymentMethods: PaymentMethodsService,
    private readonly users: UsersService,
    private readonly tx: TransactionService,
    private readonly realtime: RealtimeService,
    private readonly audit: AuditService,
    config: ConfigService,
  ) {
    this.timeZone = config.getOrThrow<AppConfig>('app').timezone;
  }

  async list(query: ExpenseListQueryDto, actor: AuthUser) {
    const manager = this.isManager(actor);
    if (query.kind !== ExpenseKind.Staff && !manager) {
      throw new ForbiddenException('Недостаточно прав');
    }
    if (!manager && !hasPermission(actor, Permission.OrdersCreate)) {
      throw new ForbiddenException('Недостаточно прав');
    }
    const range = optionalDateRange(query);
    const { items, total, totals } = await this.expenses.list({
      kind: query.kind,
      page: query.page,
      limit: query.limit,
      search: query.search,
      // An employee without «Финансы» sees only his own meals.
      employeeId: manager ? query.employeeId : actor.id,
      methodId: query.methodId,
      status: query.status,
      subject: query.kind === ExpenseKind.Company ? query.subject : undefined,
      from: range.from,
      until: range.until,
      timeZone: this.timeZone,
    });
    return {
      ...paginated(items, total, query.page, query.limit),
      totals,
    };
  }

  /** «Расход компании»: money out of the drawer (cash) or paid by card. */
  async createCompany(dto: CreateCompanyExpenseDto, actor: AuthUser) {
    const id = await this.tx.run(async () => {
      const method = (
        await this.paymentMethods.getActiveByIds([dto.methodId])
      ).get(dto.methodId);
      if (!method) throw new BadRequestException('Способ оплаты не найден');
      const employee = await this.requireEmployee(dto.employeeId);
      const amount = money(dto.amount);
      const isCash = method.type === PaymentMethodType.Cash;
      // Cash leaves the drawer: the same lock and check as «Расход».
      const shift = await this.shifts.lockDrawer(isCash ? amount : null);
      const expenseId = await this.expenses.insert({
        kind: ExpenseKind.Company,
        shiftId: shift.id,
        amount,
        methodId: method.id,
        employeeId: dto.employeeId,
        orderId: null,
        comment: dto.comment,
        createdById: actor.id,
      });
      await this.audit.record(actor, {
        action: AuditAction.ExpenseCreate,
        entityType: 'expense',
        entityId: expenseId,
        summary: `Расход компании ${formatSum(amount)} (${method.name}, смена №${shift.id}): взял(а) ${employee}, ${dto.comment}`,
        details: { kind: ExpenseKind.Company },
      });
      return expenseId;
    });
    this.notify();
    return this.view(id);
  }

  /** What can be taken from the stock as «Расход компании» товаром. */
  goodsOptions() {
    return this.expenses.goodsOptions();
  }

  /**
   * «Расход компании» товаром: the goods leave the stock (a movement of type
   * «Расход компании» each) and the expense is their cost. The drawer is not
   * touched; cancelling puts the goods back.
   */
  async createCompanyGoods(dto: CreateCompanyGoodsDto, actor: AuthUser) {
    const id = await this.tx.run(async () => {
      const employee = await this.requireEmployee(dto.employeeId);
      const shift = await this.shifts.requireOpenShift();
      const expenseId = await this.expenses.insert({
        kind: ExpenseKind.Company,
        shiftId: shift.id,
        amount: 0,
        isGoods: true,
        methodId: null,
        employeeId: dto.employeeId,
        orderId: null,
        comment: dto.comment,
        createdById: actor.id,
      });
      const taken = await this.stock.takeForExpense(dto.items, {
        userId: actor.id,
        comment: `Расход компании №${expenseId}: ${employee} — ${dto.comment}`,
      });
      await this.expenses.insertItems(
        taken.map((line) => ({
          expenseId,
          itemType: line.itemType,
          dishId: line.itemType === StockItemType.Dish ? line.itemId : null,
          ingredientId:
            line.itemType === StockItemType.Ingredient ? line.itemId : null,
          location: line.location,
          name: line.name,
          unit: line.unit,
          quantity: line.quantity,
          unitCost: line.unitCost,
          total: line.total,
        })),
      );
      const amount = sumMoney(taken.map((line) => line.total));
      await this.expenses.update(expenseId, { amount });
      await this.audit.record(actor, {
        action: AuditAction.ExpenseCreate,
        entityType: 'expense',
        entityId: expenseId,
        summary: `Расход компании товаром на ${formatSum(amount)} (смена №${shift.id}): взял(а) ${employee} — ${describeGoods(taken)}. ${dto.comment}`,
        details: { kind: ExpenseKind.Company, goods: true },
      });
      return expenseId;
    });
    this.notify();
    return this.view(id);
  }

  /**
   * A staff / boss meal entered in «Расходы»: an order is opened with the
   * dishes (stock taken, kitchen ticket printable) and closed as the
   * expense in the same transaction.
   */
  async createMeal(dto: CreateMealExpenseDto, actor: AuthUser) {
    const employeeId = this.mealEmployee(dto, actor);
    const result = await this.tx.run(async () => {
      const employee = await this.resolveMealEmployee(dto.kind, employeeId);
      const cashMethodId = await this.cashMethodFor(dto.kind);
      const { orderId, addedItemIds } = await this.orders.openForExpense(
        dto.items,
        actor,
        [
          `${EXPENSE_KIND_LABELS[dto.kind]}${employee ? `: ${employee}` : ''}`,
          dto.comment,
        ]
          .filter(Boolean)
          .join('. ')
          .slice(0, 500),
      );
      const expenseId = await this.writeMeal(
        orderId,
        dto.kind,
        employeeId,
        employee,
        cashMethodId,
        dto.comment,
        actor,
      );
      return { expenseId, orderId, addedItemIds };
    });
    this.notify();
    return {
      expense: await this.view(result.expenseId),
      order: await this.orders.getDetail(result.orderId),
      addedItemIds: result.addedItemIds,
    };
  }

  /** «Списать на расход»: an open order (the boss sat at a table) is closed as a meal. */
  async settleOrder(
    orderId: number,
    dto: SettleOrderExpenseDto,
    actor: AuthUser,
  ) {
    const employeeId = this.mealEmployee(dto, actor);
    const expenseId = await this.tx.run(async () => {
      const employee = await this.resolveMealEmployee(dto.kind, employeeId);
      const cashMethodId = await this.cashMethodFor(dto.kind);
      return this.writeMeal(
        orderId,
        dto.kind,
        employeeId,
        employee,
        cashMethodId,
        dto.comment,
        actor,
      );
    });
    this.notify();
    return {
      expense: await this.view(expenseId),
      order: await this.orders.getDetail(orderId),
    };
  }

  /**
   * Undoes a mistaken expense while its shift is still open — the drawer of
   * a closed shift has been counted and must not change afterwards. A meal
   * takes its order along (the boss's cash sale is reversed by a storno row).
   */
  async cancel(id: number, dto: CancelExpenseDto, actor: AuthUser) {
    await this.tx.run(async () => {
      const expense = await this.expenses.findByIdForUpdate(id);
      if (!expense) throw new NotFoundException('Расход не найден');
      if (expense.cancelledAt) {
        throw new ConflictException('Расход уже отменён');
      }
      const shift = await this.shifts.requireOpenShift();
      if (shift.id !== expense.shiftId) {
        throw new ConflictException(
          `Смена №${expense.shiftId} уже закрыта — расход из закрытой смены отменить нельзя`,
        );
      }
      const before = await this.expenses.findView(id);
      if (expense.isGoods) {
        const items = await this.expenses.findItems(id);
        await this.stock.returnForExpense(
          items.map((item) => ({
            itemType: item.itemType,
            itemId: (item.dishId ?? item.ingredientId) as number,
            location: item.location,
            quantity: item.quantity,
          })),
          {
            userId: actor.id,
            comment: `Отмена расхода компании №${id}: ${dto.reason}`,
          },
        );
      }
      if (expense.orderId !== null) {
        await this.orders.cancelExpenseOrder(
          expense.orderId,
          dto.reason,
          dto.returnToStock ?? true,
          actor,
        );
      }
      await this.expenses.update(id, {
        cancelledAt: new Date(),
        cancelledById: actor.id,
        cancelReason: dto.reason,
      });
      const who = before?.employee ? `, ${before.employee.fullName}` : '';
      const what =
        expense.kind === ExpenseKind.Company
          ? (before?.comment ?? '')
          : `заказ #${before?.order?.number ?? '—'}`;
      await this.audit.record(actor, {
        action: AuditAction.ExpenseCancel,
        entityType: 'expense',
        entityId: id,
        summary: `${EXPENSE_KIND_LABELS[expense.kind]} ${formatSum(expense.amount)} отменён (${what}${who}). Причина: ${dto.reason}${
          expense.orderId !== null && dto.returnToStock === false
            ? ' (без возврата на склад)'
            : ''
        }`,
        details: { kind: expense.kind },
      });
    });
    this.notify();
    return this.view(id);
  }

  // ─────────────────────────────── Internals ───────────────────────────────

  private isManager(actor: AuthUser) {
    return hasPermission(actor, Permission.FinanceManage);
  }

  /**
   * Who the meal is for. A staff meal defaults to the person entering it;
   * someone else's meal, and any boss meal, need «Финансы».
   */
  private mealEmployee(
    dto: { kind: MealKind; employeeId?: number },
    actor: AuthUser,
  ): number | null {
    const manager = this.isManager(actor);
    if (dto.kind === ExpenseKind.Owner) {
      if (!manager) {
        throw new ForbiddenException(
          'Расход шефа оформляет сотрудник с правом «Финансы»',
        );
      }
      return dto.employeeId ?? null;
    }
    const employeeId = dto.employeeId ?? (actor.isSuperadmin ? null : actor.id);
    if (employeeId === null) {
      throw new BadRequestException('Выберите сотрудника');
    }
    if (employeeId !== actor.id && !manager) {
      throw new ForbiddenException(
        'Расход другого сотрудника оформляет сотрудник с правом «Финансы»',
      );
    }
    return employeeId;
  }

  private async resolveMealEmployee(
    kind: MealKind,
    employeeId: number | null,
  ): Promise<string | null> {
    if (employeeId === null) return null;
    const name = await this.users.getActiveEmployeeName(employeeId);
    if (!name) {
      throw new BadRequestException(
        kind === ExpenseKind.Owner
          ? 'Руководитель не найден среди активных сотрудников'
          : 'Сотрудник не найден или деактивирован',
      );
    }
    return name;
  }

  private async requireEmployee(employeeId: number): Promise<string> {
    const name = await this.users.getActiveEmployeeName(employeeId);
    if (!name) {
      throw new BadRequestException('Сотрудник не найден или деактивирован');
    }
    return name;
  }

  private async cashMethodFor(kind: MealKind): Promise<number | null> {
    if (kind !== ExpenseKind.Owner) return null;
    return (await this.paymentMethods.getActiveCash()).id;
  }

  /** Closes the order as the meal and writes the expense and its log line. */
  private async writeMeal(
    orderId: number,
    kind: MealKind,
    employeeId: number | null,
    employee: string | null,
    cashMethodId: number | null,
    comment: string | undefined,
    actor: AuthUser,
  ): Promise<number> {
    const closed = await this.orders.closeAsExpense(
      orderId,
      kind,
      cashMethodId,
      actor,
    );
    const expenseId = await this.expenses.insert({
      kind,
      shiftId: closed.shiftId,
      amount: closed.total,
      methodId: cashMethodId,
      employeeId,
      orderId,
      comment: comment || null,
      createdById: actor.id,
    });
    const view = await this.expenses.findView(expenseId);
    const who =
      kind === ExpenseKind.Owner
        ? employee
          ? `, ${employee}`
          : ''
        : `: ${employee ?? '—'}`;
    await this.audit.record(actor, {
      action: AuditAction.ExpenseCreate,
      entityType: 'expense',
      entityId: expenseId,
      summary: `${EXPENSE_KIND_LABELS[kind]}${who} — ${closed.title} на ${formatSum(closed.total)}${
        kind === ExpenseKind.Owner ? ' (оплачен наличными)' : ''
      }: ${describeLines(view?.lines ?? [])}${comment ? `. ${comment}` : ''}`,
      details: { kind, orderId },
    });
    return expenseId;
  }

  private async view(id: number) {
    const row = await this.expenses.findView(id);
    if (!row) throw new NotFoundException('Расход не найден');
    return row;
  }

  private notify() {
    this.realtime.invalidate([
      'expenses',
      'shift',
      'dashboard',
      'orders',
      'board',
      'counters',
      'stock',
    ]);
  }
}
