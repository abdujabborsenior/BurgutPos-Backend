import {
  ConflictException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { OrderType } from '../../common/constants/enums';
import { Permission } from '../../common/constants/permissions';
import { inRussian, t } from '../../common/i18n/t';
import { type AuthUser, hasPermission } from '../../common/types/auth-user';
import { compare } from '../../common/utils/money';
import { formatOrderNumber } from '../../common/utils/order-number';
import { TransactionService } from '../../database/transaction/transaction.service';
import { AuditAction } from '../audit/audit.actions';
import { AuditService } from '../audit/audit.service';
import { HallsService } from '../halls/halls.service';
import { RealtimeService } from '../realtime/realtime.service';
import { SettingsService } from '../settings/settings.service';
import { UsersService } from '../users/users.service';
import type { HoldTableDto } from './dto/order.dto';
import type { TableDraft } from './entities/table-draft.entity';
import { calculateOrderTotals, serviceChargePercent } from './order-calculator';
import { OrdersRepository } from './repo/orders.repository';
import { TableDraftsRepository } from './repo/table-drafts.repository';

/**
 * A screen renews its draft every 30 s; one silent for longer than this
 * (closed tab, lost network) no longer keeps the table.
 */
export const TABLE_DRAFT_TTL_MS = 90_000;

export interface TableDraftView {
  user: { id: number; fullName: string };
  itemsCount: number;
  total: number;
  startedAt: Date;
}

/**
 * «Стол занят — оформляется заказ». While an employee is putting a new order
 * together for a table, the table is theirs: the board shows it as taken,
 * nobody else can open an order there, and «Снять блокировку стола» takes it
 * over — the same rules as «Блокировка стола» on an open order.
 */
@Injectable()
export class TableDraftsService {
  constructor(
    private readonly drafts: TableDraftsRepository,
    private readonly orders: OrdersRepository,
    private readonly halls: HallsService,
    private readonly settings: SettingsService,
    private readonly users: UsersService,
    private readonly audit: AuditService,
    private readonly realtime: RealtimeService,
    private readonly tx: TransactionService,
  ) {}

  /** Takes (or renews) the table for the employee's unsent order. */
  async hold(tableId: number, dto: HoldTableDto, actor: AuthUser) {
    const result = await this.tx.run(async () => {
      await this.drafts.lockTable(tableId);
      const table = await this.halls.getTableForOrder(tableId);
      const open = await this.orders.findOpenAtTable(tableId);
      if (open) {
        throw new ConflictException({
          message: t('За «{table}» уже открыт заказ #{number}', {
            table: table.name,
            number: formatOrderNumber(open.number),
          }),
          code: 'TABLE_HAS_ORDER',
          orderId: open.id,
        });
      }

      const row = await this.drafts.find(tableId);
      const live = row !== null && this.isLive(row);
      if (row && live && row.userId !== actor.id) {
        if (!dto.force) throw await this.heldError(row.userId);
        if (!hasPermission(actor, Permission.TablesUnlock)) {
          throw new ForbiddenException(
            t('Недостаточно прав, чтобы снять блокировку стола'),
          );
        }
        const name = (await this.users.getFullName(row.userId)) ?? '—';
        await this.audit.record(
          actor,
          inRussian(() => ({
            action: AuditAction.OrderUnlock,
            entityType: 'table',
            entityId: tableId,
            summary: `«${table.name}»: снята блокировка, новый заказ оформлял(а) ${name}`,
          })),
        );
      }

      const settings = await this.settings.get();
      const { total } = calculateOrderTotals({
        subtotal: dto.subtotal,
        serviceableSubtotal: dto.serviceableSubtotal,
        discountType: null,
        discountValue: 0,
        servicePercent: serviceChargePercent(OrderType.Table, table, settings),
        deliveryFee: 0,
      });
      const mine = row !== null && live && row.userId === actor.id;
      const now = new Date();
      const next = {
        tableId,
        userId: actor.id,
        itemsCount: dto.itemsCount,
        total,
        startedAt: mine ? row.startedAt : now,
        heartbeatAt: now,
      };
      // A copy: the upsert writes the column transformers' output back into
      // the object it is given.
      await this.drafts.save({ ...next });
      const changed =
        !mine ||
        row.itemsCount !== next.itemsCount ||
        compare(row.total, total) !== 0;
      return { changed, draft: next };
    });
    if (result.changed) this.realtime.invalidate(['board', 'counters']);
    return {
      draft: {
        user: { id: actor.id, fullName: actor.fullName },
        itemsCount: result.draft.itemsCount,
        total: result.draft.total,
        startedAt: result.draft.startedAt,
      } satisfies TableDraftView,
    };
  }

  /** The lines were cleared or the screen closed: frees the table if it is mine. */
  async release(tableId: number, actor: AuthUser): Promise<void> {
    const released = await this.tx.run(async () => {
      await this.drafts.lockTable(tableId);
      return this.drafts.remove(tableId, actor.id);
    });
    if (released) this.realtime.invalidate(['board', 'counters']);
  }

  /** Live drafts by table, for the hall board. */
  async forBoard(): Promise<Map<number, TableDraftView>> {
    const rows = await this.drafts.findLive(
      new Date(Date.now() - TABLE_DRAFT_TTL_MS),
    );
    return new Map(
      rows.map((row) => [
        row.tableId,
        {
          user: { id: row.userId, fullName: row.user?.fullName ?? '' },
          itemsCount: row.itemsCount,
          total: row.total,
          startedAt: row.startedAt,
        },
      ]),
    );
  }

  /**
   * Before an order is put on a table (new, moved, reopened): refuses while a
   * colleague is placing an order there. Holds the table until the
   * transaction ends, so a draft cannot slip in between. Inside a transaction.
   */
  async assertFree(tableId: number, actor: AuthUser): Promise<void> {
    await this.drafts.lockTable(tableId);
    const row = await this.drafts.find(tableId);
    if (row && row.userId !== actor.id && this.isLive(row)) {
      throw await this.heldError(row.userId);
    }
  }

  /** The table got its order: the draft has served its purpose. Inside a transaction. */
  async clear(tableId: number): Promise<void> {
    await this.drafts.remove(tableId);
  }

  private isLive(row: Pick<TableDraft, 'heartbeatAt'>): boolean {
    return (
      Date.now() - new Date(row.heartbeatAt).getTime() < TABLE_DRAFT_TTL_MS
    );
  }

  private async heldError(holderId: number) {
    const name =
      (await this.users.getFullName(holderId)) ?? t('другой сотрудник');
    return new ConflictException({
      message: t('Стол занят: {name} оформляет здесь заказ', { name }),
      code: 'TABLE_DRAFT',
      heldBy: { id: holderId, fullName: name },
    });
  }
}
