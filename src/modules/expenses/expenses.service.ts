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
  describePaySchedule,
  formatQuantity,
  formatSum,
  INGREDIENT_UNIT_LABELS,
} from '../../common/constants/labels';
import { Permission } from '../../common/constants/permissions';
import { inRussian, t } from '../../common/i18n/t';
import { type AuthUser, hasPermission } from '../../common/types/auth-user';
import { paginated } from '../../common/types/paginated';
import { optionalDateRange } from '../../common/utils/date-range';
import {
  addDays,
  dateInTimeZone,
  daysBetween,
  formatDateKey,
  formatDateTimeInZone,
  isDateKey,
  todayInTimeZone,
} from '../../common/utils/dates';
import { formatId, idCell } from '../../common/utils/device-ids';
import { addMoney, money, subMoney, sumMoney } from '../../common/utils/money';
import { formatOrderNumber } from '../../common/utils/order-number';
import { TransactionService } from '../../database/transaction/transaction.service';
import { AuditAction } from '../audit/audit.actions';
import { AuditService } from '../audit/audit.service';
import { OrdersService } from '../orders/orders.service';
import { PaymentMethodsService } from '../payment-methods/payment-methods.service';
import { RealtimeService } from '../realtime/realtime.service';
import { ReportExcelService } from '../reports/report-excel.service';
import { ShiftsService } from '../shifts/shifts.service';
import { StockService } from '../stock/stock.service';
import { UsersService } from '../users/users.service';
import {
  type CancelExpenseDto,
  type CreateCompanyExpenseDto,
  type CreateCompanyGoodsDto,
  type CreateMealExpenseDto,
  type CreateSalaryDto,
  type ExpenseExportQueryDto,
  type ExpenseListQueryDto,
  MAX_PERIOD_DAYS,
  type MealKind,
  type SalaryPreviewQueryDto,
  type SettleOrderExpenseDto,
} from './dto/expense.dto';
import {
  type DateRange,
  daysIn,
  defaultPeriod,
  payday,
  type PayTerms,
  rateFor,
} from './pay-period';
import {
  type ExpenseLine,
  type ExpenseRow,
  ExpensesRepository,
  type PayEmployee,
} from './repo/expenses.repository';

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

/** «01.12.2026 — 20.12.2026», or one date for a single day. */
const describePeriod = (range: DateRange) =>
  range.from === range.to
    ? formatDateKey(range.from)
    : `${formatDateKey(range.from)} — ${formatDateKey(range.to)}`;

const termsOf = (employee: PayEmployee): PayTerms => ({
  schedule: employee.schedule,
  periodDays: employee.periodDays,
  rate: employee.rate,
});

/** A payout may name days up to a month ahead (an advance), no further. */
const MAX_DAYS_AHEAD = 31;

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
 *    the only one who cancels;
 *  - выплата зарплаты: «Финансы». It closes the employee's meals booked up to
 *    the end of the period; the employee sees what has accumulated since.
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
    private readonly excel: ReportExcelService,
    config: ConfigService,
  ) {
    this.timeZone = config.getOrThrow<AppConfig>('app').timezone;
  }

  async list(query: ExpenseListQueryDto, actor: AuthUser) {
    const manager = this.isManager(actor);
    if (query.kind !== ExpenseKind.Staff && !manager) {
      throw new ForbiddenException(t('Недостаточно прав'));
    }
    if (!manager && !hasPermission(actor, Permission.OrdersCreate)) {
      throw new ForbiddenException(t('Недостаточно прав'));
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
      settlement:
        query.kind === ExpenseKind.Staff ? query.settlement : undefined,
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
    const period = this.optionalPeriod(dto.periodFrom, dto.periodTo);
    const id = await this.tx.run(async () => {
      const method = (
        await this.paymentMethods.getActiveByIds([dto.methodId])
      ).get(dto.methodId);
      if (!method) {
        throw new BadRequestException(t('Способ оплаты не найден'));
      }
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
        periodFrom: period?.from ?? null,
        periodTo: period?.to ?? null,
        createdById: actor.id,
      });
      await this.audit.record(
        actor,
        inRussian(() => ({
          action: AuditAction.ExpenseCreate,
          entityType: 'expense',
          entityId: expenseId,
          summary: `Расход компании ${formatSum(amount)} (${method.name}, смена №${formatId(shift.id)}): взял(а) ${employee}, ${dto.comment}${
            period ? ` (за ${describePeriod(period)})` : ''
          }`,
          details: { kind: ExpenseKind.Company },
        })),
      );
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
    const period = this.optionalPeriod(dto.periodFrom, dto.periodTo);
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
        periodFrom: period?.from ?? null,
        periodTo: period?.to ?? null,
        createdById: actor.id,
      });
      const taken = await this.stock.takeForExpense(dto.items, {
        userId: actor.id,
        // i18n-ignore — stored in the stock movement, like the audit log
        comment: `Расход компании №${formatId(expenseId)}: ${employee} — ${dto.comment}`,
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
      await this.audit.record(
        actor,
        inRussian(() => ({
          action: AuditAction.ExpenseCreate,
          entityType: 'expense',
          entityId: expenseId,
          summary: `Расход компании товаром на ${formatSum(amount)} (смена №${formatId(shift.id)}): взял(а) ${employee} — ${describeGoods(taken)}. ${dto.comment}${
            period ? ` (за ${describePeriod(period)})` : ''
          }`,
          details: { kind: ExpenseKind.Company, goods: true },
        })),
      );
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
      // The order comment is stored, so it is written in Russian like the log.
      const orderComment = inRussian(() =>
        [
          `${EXPENSE_KIND_LABELS[dto.kind]}${employee ? `: ${employee}` : ''}`,
          dto.comment,
        ]
          .filter(Boolean)
          .join('. ')
          .slice(0, 500),
      );
      const { orderId, addedItemIds } = await this.orders.openForExpense(
        dto.items,
        actor,
        orderComment,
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
      // The shift is locked before the expense row — the order a payout
      // takes them in (shift, then the meals it closes), so the two never
      // wait on each other.
      const shift = await this.shifts.requireOpenShift();
      const expense = await this.expenses.findByIdForUpdate(id);
      if (!expense) throw new NotFoundException(t('Расход не найден'));
      if (expense.cancelledAt) {
        throw new ConflictException(t('Расход уже отменён'));
      }
      if (shift.id !== expense.shiftId) {
        throw new ConflictException(
          t(
            'Смена №{id} уже закрыта — расход из закрытой смены отменить нельзя',
            { id: formatId(expense.shiftId) },
          ),
        );
      }
      if (expense.settledById !== null) {
        throw new ConflictException(
          t(
            'Питание уже закрыто выплатой зарплаты №{id} — сначала отмените выплату',
            { id: formatId(expense.settledById) },
          ),
        );
      }
      const before = await this.expenses.findView(id);
      const reopened =
        expense.kind === ExpenseKind.Salary
          ? await this.expenses.reopenMeals(id)
          : 0;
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
            // i18n-ignore — stored in the stock movement, like the audit log
            comment: `Отмена расхода компании №${formatId(id)}: ${dto.reason}`,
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
      await this.audit.record(
        actor,
        inRussian(() => {
          const who = before?.employee ? `, ${before.employee.fullName}` : '';
          const what =
            expense.kind === ExpenseKind.Company
              ? (before?.comment ?? '')
              : `заказ #${before?.order ? formatOrderNumber(before.order.number) : '—'}`;
          return {
            action: AuditAction.ExpenseCancel,
            entityType: 'expense',
            entityId: id,
            summary:
              expense.kind === ExpenseKind.Salary
                ? `Выплата зарплаты ${formatSum(expense.amount)} отменена (${before?.employee?.fullName ?? '—'}, за ${describePeriod({ from: expense.periodFrom ?? '', to: expense.periodTo ?? '' })}${
                    reopened ? `; питание снова ждёт выплаты: ${reopened}` : ''
                  }). Причина: ${dto.reason}`
                : `${EXPENSE_KIND_LABELS[expense.kind]} ${formatSum(expense.amount)} отменён (${what}${who}). Причина: ${dto.reason}${
                    expense.orderId !== null && dto.returnToStock === false
                      ? ' (без возврата на склад)'
                      : ''
                  }`,
            details: { kind: expense.kind },
          };
        }),
      );
    });
    this.notify();
    return this.view(id);
  }

  // ─────────────────────────────── Staff pay ───────────────────────────────

  /**
   * «Зарплата»: every active employee — what has accumulated since the last
   * payout (meals, the fixed pay and the waiter's share so far) and when the
   * next payday is.
   */
  async salaryBalances() {
    const employees = await this.expenses.payEmployees();
    return this.balancesOf(employees, true);
  }

  /**
   * The same for the signed-in employee: their meals since the last payout.
   * What they earned is shown only to those who may see their earnings.
   */
  async myBalance(actor: AuthUser) {
    if (actor.isSuperadmin) return null;
    const employees = await this.expenses.payEmployees([actor.id]);
    const [balance] = await this.balancesOf(
      employees,
      hasPermission(actor, Permission.WaiterEarnings),
    );
    return balance ?? null;
  }

  /** What a payout for these days would be: earned, meals to close, to pay out. */
  async salaryPreview(query: SalaryPreviewQueryDto) {
    const range = this.payoutPeriod(query.from, query.to);
    const [employee] = await this.expenses.payEmployees([query.employeeId]);
    if (!employee) {
      throw new BadRequestException(t('Сотрудник не найден или деактивирован'));
    }
    return this.preview(employee, range);
  }

  /**
   * «Выплата зарплаты»: the money leaves the drawer (cash) or is paid by card,
   * and the employee's meals booked up to the end of the period are closed by
   * it — they stop accumulating. A cancelled payout opens them again.
   */
  async createSalary(dto: CreateSalaryDto, actor: AuthUser) {
    const range = this.payoutPeriod(dto.periodFrom, dto.periodTo);
    const id = await this.tx.run(async () => {
      const employee = await this.expenses.lockPayEmployee(dto.employeeId);
      if (!employee || !employee.isActive || employee.isSuperadmin) {
        throw new BadRequestException(
          t('Сотрудник не найден или деактивирован'),
        );
      }
      const overlap = await this.expenses.overlappingPayout(
        employee.id,
        range.from,
        range.to,
      );
      if (overlap) {
        throw new ConflictException(
          t(
            'Зарплата за {period} уже выплачена (выплата №{id}) — выберите другие дни',
            {
              period: describePeriod({
                from: overlap.periodFrom,
                to: overlap.periodTo,
              }),
              id: formatId(overlap.id),
            },
          ),
        );
      }
      const method = (
        await this.paymentMethods.getActiveByIds([dto.methodId])
      ).get(dto.methodId);
      if (!method) {
        throw new BadRequestException(t('Способ выплаты не найден'));
      }
      const amount = money(dto.amount);
      const isCash = method.type === PaymentMethodType.Cash;
      const shift = await this.shifts.lockDrawer(
        isCash && amount > 0 ? amount : null,
      );
      const payoutId = await this.expenses.insert({
        kind: ExpenseKind.Salary,
        shiftId: shift.id,
        amount,
        methodId: method.id,
        employeeId: employee.id,
        orderId: null,
        comment: dto.comment || null,
        periodFrom: range.from,
        periodTo: range.to,
        createdById: actor.id,
      });
      const meals = await this.expenses.settleMeals(
        payoutId,
        employee.id,
        range.to,
        this.timeZone,
      );
      await this.audit.record(
        actor,
        inRussian(() => ({
          action: AuditAction.ExpenseCreate,
          entityType: 'expense',
          entityId: payoutId,
          summary: `Выплата зарплаты ${formatSum(amount)} (${method.name}, смена №${formatId(shift.id)}): ${employee.fullName} за ${describePeriod(range)}${
            meals.count
              ? `; закрыто питание: ${meals.count} на ${formatSum(meals.amount)}`
              : ''
          }${dto.comment ? `. ${dto.comment}` : ''}`,
          details: { kind: ExpenseKind.Salary, employeeId: employee.id },
        })),
      );
      return payoutId;
    });
    this.notify();
    return this.view(id);
  }

  /**
   * «Скачать Excel» (superadmin): the days of the period one per row with
   * their expenses by kind, every expense of those days, and the staff.
   */
  async export(query: ExpenseExportQueryDto, actor: AuthUser) {
    if (!actor.isSuperadmin) {
      throw new ForbiddenException(
        t('Выгрузка расходов в Excel доступна только суперадмину'),
      );
    }
    const range = this.checkedPeriod(query.from, query.to, 366);
    const [days, rows, employees] = await Promise.all([
      this.expenses.dailyTotals(range.from, range.to, this.timeZone),
      this.expenses.inDays(range.from, range.to, this.timeZone),
      this.expenses.payEmployees(),
    ]);
    // A meal booked before the employee's ledger opened is never collected.
    const since = new Map(
      employees.map((employee) => [employee.id, employee.since]),
    );
    const awaitsPayout = (row: ExpenseRow) =>
      row.kind === ExpenseKind.Staff &&
      !row.cancelledAt &&
      !row.settledBy &&
      row.employee !== null &&
      dateInTimeZone(row.createdAt, this.timeZone) >=
        (since.get(row.employee.id) ?? '9999-12-31');
    const subtitle = t('Период: {period}', { period: describePeriod(range) });
    const dayRows = days.map((day) => ({
      ...day,
      date: formatDateKey(day.date),
      total: sumMoney([
        day.company,
        day.goods,
        day.staff,
        day.salary,
        day.owner,
      ]),
    }));
    const sum = (
      key:
        'company' | 'goods' | 'staff' | 'salary' | 'owner' | 'cash' | 'total',
    ) => sumMoney(dayRows.map((row) => row[key]));
    const live = rows.filter((row) => !row.cancelledAt);
    const people = new Map<
      number,
      {
        fullName: string;
        meals: number;
        mealsCount: number;
        open: number;
        salary: number;
        salaryCount: number;
      }
    >();
    for (const row of live) {
      if (
        !row.employee ||
        (row.kind !== ExpenseKind.Staff && row.kind !== ExpenseKind.Salary)
      )
        continue;
      const person = people.get(row.employee.id) ?? {
        fullName: row.employee.fullName,
        meals: 0,
        mealsCount: 0,
        open: 0,
        salary: 0,
        salaryCount: 0,
      };
      if (row.kind === ExpenseKind.Staff) {
        person.meals = addMoney(person.meals, row.amount);
        person.mealsCount += 1;
        if (awaitsPayout(row)) person.open = addMoney(person.open, row.amount);
      } else {
        person.salary = addMoney(person.salary, row.amount);
        person.salaryCount += 1;
      }
      people.set(row.employee.id, person);
    }
    const staff = [...people.values()].sort((a, b) =>
      a.fullName.localeCompare(b.fullName, 'ru'),
    );

    const buffer = await this.excel.build([
      {
        name: t('По дням'),
        title: t('Расходы по дням'),
        subtitle,
        columns: [
          { header: t('Дата'), key: 'date', width: 13 },
          {
            header: t('Расход компании'),
            key: 'company',
            kind: 'money',
            width: 18,
          },
          {
            header: t('Товаром со склада'),
            key: 'goods',
            kind: 'money',
            width: 18,
          },
          {
            header: t('Питание сотрудников'),
            key: 'staff',
            kind: 'money',
            width: 20,
          },
          {
            header: t('Выплата зарплаты'),
            key: 'salary',
            kind: 'money',
            width: 18,
          },
          {
            header: t('Расход шефа'),
            key: 'owner',
            kind: 'money',
            width: 16,
          },
          { header: t('Итого'), key: 'total', kind: 'money', width: 18 },
          {
            header: t('В т.ч. наличными из кассы'),
            key: 'cash',
            kind: 'money',
            width: 22,
          },
          { header: t('Записей'), key: 'count', kind: 'number', width: 10 },
        ],
        rows: dayRows,
        totals: {
          date: t('Итого'),
          company: sum('company'),
          goods: sum('goods'),
          staff: sum('staff'),
          salary: sum('salary'),
          owner: sum('owner'),
          total: sum('total'),
          cash: sum('cash'),
          count: dayRows.reduce((total, row) => total + row.count, 0),
        },
      },
      {
        name: t('Все расходы'),
        title: t('Все расходы'),
        subtitle: `${subtitle} · ${t('отменённые — со статусом «Отменён», в итоги не входят')}`,
        columns: [
          { header: '№', key: 'id', kind: 'number', width: 8 },
          { header: t('Дата и время'), key: 'at', width: 17 },
          { header: t('Вид'), key: 'kind', width: 20 },
          { header: t('Сотрудник'), key: 'employee', width: 24 },
          { header: t('Сумма'), key: 'amount', kind: 'money', width: 15 },
          { header: t('Способ'), key: 'method', width: 16 },
          { header: t('Период'), key: 'period', width: 24 },
          { header: t('Содержание'), key: 'content', width: 48 },
          { header: t('Оформил'), key: 'createdBy', width: 22 },
          { header: t('Смена'), key: 'shift', kind: 'number', width: 9 },
          { header: t('Статус'), key: 'status', width: 34 },
        ],
        rows: rows.map((row) => ({
          id: idCell(row.id),
          at: formatDateTimeInZone(row.createdAt, this.timeZone),
          kind: EXPENSE_KIND_LABELS[row.kind],
          employee: row.employee?.fullName ?? '',
          amount: row.amount,
          method: row.isGoods ? t('Товар со склада') : (row.method?.name ?? ''),
          period:
            row.periodFrom && row.periodTo
              ? describePeriod({ from: row.periodFrom, to: row.periodTo })
              : '',
          content: this.describeContent(row),
          createdBy: row.createdBy?.fullName ?? '',
          shift: idCell(row.shiftId),
          status: row.cancelledAt
            ? t('Отменён: {reason}', { reason: row.cancelReason ?? '' })
            : row.settledBy
              ? t('Закрыто выплатой №{id}', {
                  id: formatId(row.settledBy.id),
                })
              : awaitsPayout(row)
                ? t('Ждёт выплаты зарплаты')
                : row.kind === ExpenseKind.Staff
                  ? t('До начала учёта зарплаты')
                  : t('Действует'),
        })),
        totals: {
          at: t('Итого'),
          amount: sumMoney(live.map((row) => row.amount)),
        },
      },
      {
        name: t('Сотрудники'),
        title: t('Питание и зарплата сотрудников'),
        subtitle,
        columns: [
          { header: t('Сотрудник'), key: 'fullName', width: 26 },
          { header: t('Питание'), key: 'meals', kind: 'money', width: 16 },
          {
            header: t('Записей'),
            key: 'mealsCount',
            kind: 'number',
            width: 10,
          },
          {
            header: t('Из них ждёт выплаты'),
            key: 'open',
            kind: 'money',
            width: 20,
          },
          {
            header: t('Выплачено зарплаты'),
            key: 'salary',
            kind: 'money',
            width: 20,
          },
          {
            header: t('Выплат'),
            key: 'salaryCount',
            kind: 'number',
            width: 10,
          },
        ],
        rows: staff,
        totals: {
          fullName: t('Итого'),
          meals: sumMoney(staff.map((row) => row.meals)),
          mealsCount: staff.reduce((total, row) => total + row.mealsCount, 0),
          open: sumMoney(staff.map((row) => row.open)),
          salary: sumMoney(staff.map((row) => row.salary)),
          salaryCount: staff.reduce((total, row) => total + row.salaryCount, 0),
        },
      },
    ]);
    return {
      buffer,
      fileName:
        range.from === range.to
          ? `rashody-${range.from}.xlsx`
          : `rashody-${range.from}-${range.to}.xlsx`,
    };
  }

  /** Balance rows of the given employees as of today. */
  private async balancesOf(employees: PayEmployee[], withEarnings: boolean) {
    const today = todayInTimeZone(this.timeZone);
    const ids = employees.map((employee) => employee.id);
    const periods = employees.map((employee) => ({
      employee,
      from: employee.lastPayout
        ? addDays(employee.lastPayout.periodTo, 1)
        : employee.since,
    }));
    const [meals, shares] = await Promise.all([
      this.expenses.openMeals(today, this.timeZone, ids),
      this.expenses.waiterShares(
        periods.map(({ employee, from }) => ({
          employeeId: employee.id,
          from,
          to: today,
        })),
        this.timeZone,
      ),
    ]);
    return periods.map(({ employee, from }) => {
      const terms = termsOf(employee);
      const due = payday(terms, from);
      // Everything as of today — the fixed pay, the share and the meals all
      // run to the same day (an overdue payday does not stop the earning).
      const accrued = rateFor(terms, { from, to: today });
      const share = shares.get(employee.id) ?? { orders: 0, share: 0 };
      const meal = meals.get(employee.id) ?? { count: 0, amount: 0 };
      const earned = addMoney(accrued, share.share);
      return {
        employee: {
          id: employee.id,
          fullName: employee.fullName,
          roleName: employee.roleName,
        },
        terms: {
          schedule: employee.schedule,
          periodDays: employee.periodDays,
          rate: withEarnings ? employee.rate : null,
          since: employee.since,
        },
        lastPayout: employee.lastPayout
          ? {
              ...employee.lastPayout,
              amount: withEarnings ? employee.lastPayout.amount : null,
            }
          : null,
        /** The unpaid period: from the day after the last payout to its payday. */
        period: { from, payday: due },
        /** Days to the payday: 0 — today, below 0 — overdue. */
        daysLeft: daysBetween(today, due),
        meals: meal,
        earned: withEarnings
          ? {
              rate: accrued,
              share: share.share,
              orders: share.orders,
              total: earned,
            }
          : null,
        /** What is left to pay today: earned so far minus the meals. */
        balance: withEarnings ? subMoney(earned, meal.amount) : null,
        /** The days a payout made now covers by default. */
        suggested: defaultPeriod(terms, from, today),
      };
    });
  }

  private async preview(employee: PayEmployee, range: DateRange) {
    const terms = termsOf(employee);
    const [days, shares, overlap] = await Promise.all([
      this.expenses.openMealsByDay(employee.id, range.to, this.timeZone),
      this.expenses.waiterShares(
        [{ employeeId: employee.id, ...range }],
        this.timeZone,
      ),
      this.expenses.overlappingPayout(employee.id, range.from, range.to),
    ]);
    const rate = rateFor(terms, range);
    const share = shares.get(employee.id) ?? { orders: 0, share: 0 };
    const earned = addMoney(rate, share.share);
    const mealsAmount = sumMoney(days.map((day) => day.amount));
    const earlier = days.filter((day) => day.date < range.from);
    const net = subMoney(earned, mealsAmount);
    return {
      employee: {
        id: employee.id,
        fullName: employee.fullName,
        roleName: employee.roleName,
      },
      terms: {
        schedule: employee.schedule,
        periodDays: employee.periodDays,
        rate: employee.rate,
        since: employee.since,
        label: describePaySchedule(employee.schedule, employee.periodDays),
      },
      period: { ...range, days: daysIn(range) },
      rate,
      share,
      earned,
      meals: {
        count: days.reduce((total, day) => total + day.count, 0),
        amount: mealsAmount,
        days,
        /** Left open from before the period (booked after an earlier payout). */
        earlier: {
          count: earlier.reduce((total, day) => total + day.count, 0),
          amount: sumMoney(earlier.map((day) => day.amount)),
        },
      },
      /** Earned minus the meals; below 0 — the employee owes for the meals. */
      net,
      /** The amount to pay out: the net rounded to whole sums, never below 0. */
      payout: Math.max(0, Math.round(net)),
      overlap,
    };
  }

  /** «Плов × 1, Чай × 2» / goods taken / the comment — one cell of the export. */
  private describeContent(row: ExpenseRow): string {
    if (row.isGoods) {
      return [row.comment, describeGoods(row.lines)]
        .filter(Boolean)
        .join(' — ');
    }
    if (row.kind === ExpenseKind.Staff || row.kind === ExpenseKind.Owner) {
      return [
        row.order
          ? t('Заказ #{number}: {dishes}', {
              number: formatOrderNumber(row.order.number),
              dishes: describeLines(row.lines),
            })
          : '',
        row.comment,
      ]
        .filter(Boolean)
        .join('. ');
    }
    if (row.kind === ExpenseKind.Salary && row.settled?.count) {
      return [
        t('Закрыто питание: {count} на {amount}', {
          count: row.settled.count,
          amount: formatSum(row.settled.amount),
        }),
        row.comment,
      ]
        .filter(Boolean)
        .join('. ');
    }
    return row.comment ?? '';
  }

  /** The days of a payout: a valid range of at most a quarter, at most a month ahead. */
  private payoutPeriod(from: string, to: string): DateRange {
    const range = this.checkedPeriod(from, to, MAX_PERIOD_DAYS);
    const today = todayInTimeZone(this.timeZone);
    if (range.from > addDays(today, MAX_DAYS_AHEAD)) {
      throw new BadRequestException(
        t('Зарплату можно выплатить не более чем на месяц вперёд'),
      );
    }
    return range;
  }

  /** «Продукты на неделю»: both dates or none. */
  private optionalPeriod(from?: string, to?: string): DateRange | null {
    if (!from && !to) return null;
    if (!from || !to) {
      throw new BadRequestException(t('Укажите обе даты периода — с и по'));
    }
    return this.checkedPeriod(from, to, MAX_PERIOD_DAYS);
  }

  private checkedPeriod(from: string, to: string, maxDays: number): DateRange {
    if (!isDateKey(from) || !isDateKey(to)) {
      throw new BadRequestException(t('Некорректная дата периода'));
    }
    if (from > to) {
      throw new BadRequestException(
        t('Дата начала периода позже даты окончания'),
      );
    }
    if (daysIn({ from, to }) > maxDays) {
      throw new BadRequestException(
        t('Период — не более {days} дней', { days: maxDays }),
      );
    }
    return { from, to };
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
          t('Расход шефа оформляет сотрудник с правом «Финансы»'),
        );
      }
      return dto.employeeId ?? null;
    }
    const employeeId = dto.employeeId ?? (actor.isSuperadmin ? null : actor.id);
    if (employeeId === null) {
      throw new BadRequestException(t('Выберите сотрудника'));
    }
    if (employeeId !== actor.id && !manager) {
      throw new ForbiddenException(
        t('Расход другого сотрудника оформляет сотрудник с правом «Финансы»'),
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
          ? t('Руководитель не найден среди активных сотрудников')
          : t('Сотрудник не найден или деактивирован'),
      );
    }
    return name;
  }

  private async requireEmployee(employeeId: number): Promise<string> {
    const name = await this.users.getActiveEmployeeName(employeeId);
    if (!name) {
      throw new BadRequestException(t('Сотрудник не найден или деактивирован'));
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
    await this.audit.record(
      actor,
      inRussian(() => {
        const who =
          kind === ExpenseKind.Owner
            ? employee
              ? `, ${employee}`
              : ''
            : `: ${employee ?? '—'}`;
        return {
          action: AuditAction.ExpenseCreate,
          entityType: 'expense',
          entityId: expenseId,
          summary: `${EXPENSE_KIND_LABELS[kind]}${who} — ${closed.title} на ${formatSum(closed.total)}${
            kind === ExpenseKind.Owner ? ' (оплачен наличными)' : ''
          }: ${describeLines(view?.lines ?? [])}${comment ? `. ${comment}` : ''}`,
          details: { kind, orderId },
        };
      }),
    );
    return expenseId;
  }

  private async view(id: number) {
    const row = await this.expenses.findView(id);
    if (!row) throw new NotFoundException(t('Расход не найден'));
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
