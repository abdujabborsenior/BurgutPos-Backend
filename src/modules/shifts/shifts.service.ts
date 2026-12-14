import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AppConfig } from '../../config/configuration';
import { CashOperationType, ShiftStatus } from '../../common/constants/enums';
import { formatSum } from '../../common/constants/labels';
import { inRussian, t } from '../../common/i18n/t';
import type { AuthUser } from '../../common/types/auth-user';
import { paginated } from '../../common/types/paginated';
import { optionalDateRange } from '../../common/utils/date-range';
import { formatId } from '../../common/utils/device-ids';
import { addMoney, compare, money, subMoney } from '../../common/utils/money';
import { TransactionService } from '../../database/transaction/transaction.service';
import { AuditAction } from '../audit/audit.actions';
import { AuditService } from '../audit/audit.service';
import { RealtimeService } from '../realtime/realtime.service';
import type {
  CashOperationDto,
  CashOperationListQueryDto,
  CloseShiftDto,
  OpenShiftDto,
  ShiftListQueryDto,
} from './dto/shift.dto';
import type { Shift } from './entities/shift.entity';
import { CashOperationsRepository } from './repo/cash-operations.repository';
import {
  type ShiftAggregates,
  ShiftsRepository,
} from './repo/shifts.repository';

const userRef = (user: { id: number; fullName: string } | null | undefined) =>
  user ? { id: user.id, fullName: user.fullName } : null;

@Injectable()
export class ShiftsService {
  private readonly timeZone: string;

  constructor(
    private readonly shifts: ShiftsRepository,
    private readonly cashOperations: CashOperationsRepository,
    private readonly tx: TransactionService,
    private readonly realtime: RealtimeService,
    private readonly audit: AuditService,
    config: ConfigService,
  ) {
    this.timeZone = config.getOrThrow<AppConfig>('app').timezone;
  }

  /** Lightweight status for every POS terminal. */
  async currentStatus() {
    const shift = await this.shifts.findOpen();
    return shift
      ? {
          id: shift.id,
          openedAt: shift.openedAt,
          openedBy: userRef(shift.openedBy),
        }
      : null;
  }

  async current() {
    const shift = await this.shifts.findOpen();
    return shift ? this.detail(shift.id) : null;
  }

  async getById(id: number) {
    return this.detail(id);
  }

  async list(query: ShiftListQueryDto) {
    const range = optionalDateRange(query);
    const [items, total] = await this.shifts.list({
      page: query.page,
      limit: query.limit,
      status: query.status,
      from: range.from,
      until: range.until,
      timeZone: this.timeZone,
    });
    return paginated(
      items.map((shift) => ({
        id: shift.id,
        status: shift.status,
        openedAt: shift.openedAt,
        closedAt: shift.closedAt,
        openedBy: userRef(shift.openedBy),
        closedBy: userRef(shift.closedBy),
        openingCash: shift.openingCash,
        closingCash: shift.closingCash,
        expectedCash: shift.expectedCash,
        cashDifference:
          shift.closingCash !== null && shift.expectedCash !== null
            ? subMoney(shift.closingCash, shift.expectedCash)
            : null,
        revenue: shift.revenue ?? shift.liveRevenue,
        ordersCount: shift.ordersCount,
      })),
      total,
      query.page,
      query.limit,
    );
  }

  async open(dto: OpenShiftDto, actor: AuthUser) {
    const shift = await this.tx.run(async () => {
      if (await this.shifts.findOpen())
        throw new ConflictException(t('Смена уже открыта'));
      const created = await this.shifts.create({
        status: ShiftStatus.Open,
        openedById: actor.id,
        openingCash: money(dto.openingCash),
        openComment: dto.comment ?? null,
      });
      await this.audit.record(
        actor,
        inRussian(() => ({
          action: AuditAction.ShiftOpen,
          entityType: 'shift',
          entityId: created.id,
          summary: `Смена №${formatId(created.id)} открыта, в кассе ${formatSum(created.openingCash)}`,
        })),
      );
      return created;
    });
    this.realtime.invalidate(['shift', 'dashboard']);
    return this.detail(shift.id);
  }

  async close(dto: CloseShiftDto, actor: AuthUser) {
    const shiftId = await this.tx.run(async () => {
      const shift = await this.shifts.findOpenLocked('update');
      if (!shift) throw new ConflictException(t('Нет открытой смены'));
      const open = await this.shifts.countOpenOrders();
      if (open.count > 0) {
        throw new ConflictException(
          t(
            'Есть незакрытые заказы ({count}). Закройте или отмените их перед закрытием смены',
            { count: open.count },
          ),
        );
      }
      const aggregates = await this.shifts.aggregates(shift.id);
      const expected = this.expectedCash(shift, aggregates);
      const counted = money(dto.closingCash);
      await this.shifts.update(shift.id, {
        status: ShiftStatus.Closed,
        closedAt: new Date(),
        closedById: actor.id,
        closingCash: counted,
        expectedCash: expected,
        revenue: money(aggregates.revenue),
        closeComment: dto.comment ?? null,
      });
      const difference = subMoney(counted, expected);
      await this.audit.record(
        actor,
        inRussian(() => ({
          action: AuditAction.ShiftClose,
          entityType: 'shift',
          entityId: shift.id,
          summary: `Смена №${formatId(shift.id)} закрыта: выручка ${formatSum(aggregates.revenue)}, в кассе ${formatSum(counted)}${
            difference === 0
              ? ', без расхождения'
              : `, ${difference > 0 ? 'излишек' : 'недостача'} ${formatSum(Math.abs(difference))}`
          }`,
        })),
      );
      return shift.id;
    });
    this.realtime.invalidate(['shift', 'dashboard', 'counters']);
    return this.detail(shiftId);
  }

  async addCashOperation(dto: CashOperationDto, actor: AuthUser) {
    const shiftId = await this.tx.run(async () => {
      const shift = await this.lockDrawer(
        dto.type === CashOperationType.Out ? dto.amount : null,
      );
      await this.cashOperations.create({
        shiftId: shift.id,
        type: dto.type,
        amount: money(dto.amount),
        comment: dto.comment,
        createdById: actor.id,
      });
      const isIn = dto.type === CashOperationType.In;
      await this.audit.record(
        actor,
        inRussian(() => ({
          action: isIn ? AuditAction.CashIn : AuditAction.CashOut,
          entityType: 'shift',
          entityId: shift.id,
          summary: `${isIn ? 'Приход' : 'Расход'} ${formatSum(dto.amount)} (смена №${formatId(shift.id)}): ${dto.comment}`,
        })),
      );
      return shift.id;
    });
    this.realtime.invalidate(['shift']);
    return this.detail(shiftId);
  }

  /** «Финансы»: every cash operation of the period with приход / расход totals. */
  async listCashOperations(query: CashOperationListQueryDto) {
    const range = optionalDateRange(query);
    const { items, total, totals } = await this.cashOperations.list({
      page: query.page,
      limit: query.limit,
      search: query.search,
      type: query.type,
      userId: query.userId,
      from: range.from,
      until: range.until,
      timeZone: this.timeZone,
    });
    return {
      ...paginated(
        items.map((operation) => ({
          id: operation.id,
          shiftId: operation.shiftId,
          type: operation.type,
          amount: operation.amount,
          comment: operation.comment,
          createdAt: operation.createdAt,
          createdBy: userRef(operation.createdBy),
        })),
        total,
        query.page,
        query.limit,
      ),
      totals: { ...totals, balance: subMoney(totals.in, totals.out) },
    };
  }

  /**
   * Locks the open shift FOR UPDATE — serialising every withdrawal from the
   * drawer (расход, расход компании наличными) and the closing — and, for a
   * withdrawal, checks the drawer holds that much cash.
   */
  async lockDrawer(withdrawal: number | null): Promise<Shift> {
    const shift = await this.shifts.findOpenLocked('update');
    if (!shift) {
      throw new ConflictException({
        message: t('Смена не открыта. Откройте смену, чтобы продолжить'),
        code: 'SHIFT_CLOSED',
      });
    }
    if (withdrawal !== null) {
      const expected = this.expectedCash(
        shift,
        await this.shifts.aggregates(shift.id),
      );
      if (compare(withdrawal, expected) > 0) {
        throw new ConflictException(
          t('В кассе недостаточно наличных: ожидается {amount}', {
            amount: formatSum(expected),
          }),
        );
      }
    }
    return shift;
  }

  /**
   * Returns the open shift and holds a SHARE lock on it until the caller's
   * transaction ends, so the shift cannot be closed underneath an order or
   * payment that is being written into it.
   */
  async requireOpenShift(): Promise<Shift> {
    const shift = await this.shifts.findOpenLocked('share');
    if (!shift) {
      throw new ConflictException({
        message: t('Смена не открыта. Откройте смену, чтобы продолжить'),
        code: 'SHIFT_CLOSED',
      });
    }
    return shift;
  }

  /**
   * Counts the figures of a closed shift again: sales made on a computer
   * without the internet came in after it had been closed. The counted cash
   * stays; returns the figures before and after (null — nothing changed).
   */
  async recount(id: number): Promise<{
    before: { revenue: number; expectedCash: number };
    after: { revenue: number; expectedCash: number };
  } | null> {
    const shift = await this.shifts.findById(id);
    if (!shift || shift.status !== ShiftStatus.Closed) return null;
    const aggregates = await this.shifts.aggregates(id);
    const before = {
      revenue: shift.revenue ?? 0,
      expectedCash: shift.expectedCash ?? 0,
    };
    const after = {
      revenue: money(aggregates.revenue),
      expectedCash: this.expectedCash(shift, aggregates),
    };
    if (
      compare(before.revenue, after.revenue) === 0 &&
      compare(before.expectedCash, after.expectedCash) === 0
    )
      return null;
    await this.shifts.update(id, after);
    return { before, after };
  }

  /** opening + cash payments + приход − расход − расходы наличными. */
  private expectedCash(shift: Shift, aggregates: ShiftAggregates): number {
    return money(
      subMoney(
        subMoney(
          addMoney(
            addMoney(shift.openingCash, aggregates.cashPayments),
            aggregates.cashIn,
          ),
          aggregates.cashOut,
        ),
        aggregates.cashExpenses,
      ),
    );
  }

  private async detail(id: number) {
    const shift = await this.shifts.findById(id);
    if (!shift) throw new NotFoundException(t('Смена не найдена'));
    const aggregates = await this.shifts.aggregates(id);
    const operations = await this.cashOperations.listByShift(id);
    const expected =
      shift.status === ShiftStatus.Closed && shift.expectedCash !== null
        ? shift.expectedCash
        : this.expectedCash(shift, aggregates);

    return {
      id: shift.id,
      status: shift.status,
      openedAt: shift.openedAt,
      closedAt: shift.closedAt,
      openedBy: userRef(shift.openedBy),
      closedBy: userRef(shift.closedBy),
      openComment: shift.openComment,
      closeComment: shift.closeComment,
      summary: {
        ordersCount: aggregates.paidCount,
        revenue: money(aggregates.revenue),
        averageCheck: aggregates.paidCount
          ? Math.round(aggregates.revenue / aggregates.paidCount)
          : 0,
        guests: aggregates.guests,
        discounts: aggregates.discounts,
        service: aggregates.service,
        deliveryFees: aggregates.deliveryFees,
        openOrders: {
          count: aggregates.openCount,
          total: aggregates.openTotal,
        },
        cancelledOrders: {
          count: aggregates.cancelledCount,
          total: aggregates.cancelledTotal,
        },
        payments: aggregates.payments,
        byType: aggregates.byType,
        expenses: aggregates.expenses,
      },
      cash: {
        opening: shift.openingCash,
        payments: money(aggregates.cashPayments),
        in: aggregates.cashIn,
        out: aggregates.cashOut,
        expenses: money(aggregates.cashExpenses),
        expected,
        counted: shift.closingCash,
        difference:
          shift.closingCash !== null
            ? subMoney(shift.closingCash, expected)
            : null,
      },
      cashOperations: operations.map((operation) => ({
        id: operation.id,
        type: operation.type,
        amount: operation.amount,
        comment: operation.comment,
        createdAt: operation.createdAt,
        createdBy: userRef(operation.createdBy),
      })),
    };
  }
}
