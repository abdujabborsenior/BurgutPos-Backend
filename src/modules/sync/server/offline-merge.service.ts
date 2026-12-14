import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  OrderItemStatus,
  OrderStatus,
  ShiftStatus,
} from '../../../common/constants/enums';
import { isOwnId } from '../../../common/utils/device-ids';
import {
  addMoney,
  compare,
  mulMoney,
  subQty,
  sumMoney,
} from '../../../common/utils/money';
import type { SyncConfig } from '../../../config/configuration';
import { TransactionService } from '../../../database/transaction/transaction.service';
import { OrdersService } from '../../orders/orders.service';
import { RealtimeService } from '../../realtime/realtime.service';
import { ShiftsService } from '../../shifts/shifts.service';
import { StockService } from '../../stock/stock.service';
import { ConflictKind } from '../entities/sync-conflict.entity';
import { SyncConflictsRepository } from '../repo/sync-conflicts.repository';
import { SyncDevicesRepository } from '../repo/sync-devices.repository';
import { SyncMarksRepository } from '../repo/sync-marks.repository';
import {
  type CreatedRow,
  type Row,
  SyncMergeRepository,
} from '../repo/sync-merge.repository';
import { UNNUMBERED_TABLES } from '../sync.constants';
import type { BatchCommit, BatchPart, BatchResult } from '../wire';
import { CatalogueKeeper } from './catalogue-keeper';
import {
  changedColumns,
  MergeSession,
  type RowChange,
  type Step,
} from './merge-session';

/**
 * What happens to one order in one action of the computer.
 *
 *  new       the order was opened on the computer
 *  apply     nobody closed or reopened it meanwhile: write the change
 *  override  cancelled here, paid there: the money is real, the payment wins
 *  closed    open for the computer, closed here by then
 *  reject    both sides closed it, differently: what is here stands
 *  same      both sides cancelled it: nothing to add
 */
type Verdict = 'new' | 'apply' | 'override' | 'closed' | 'reject' | 'same';

interface OrderPlan {
  verdict: Verdict;
  /** The order here, as it was before this action; null — new. */
  server: Row | null;
  change: RowChange | null;
  /**
   * The lines were written exactly as on the computer, so its stock movements
   * can be taken as they are. Otherwise the stock is moved by what was
   * actually written.
   */
  exact: boolean;
  /** What the written lines did to the stock: + returned, − taken. */
  stock: { orderId: number; dishId: number; quantity: number }[];
  /** Where dishes that came too late went (instead of this order). */
  late: number | null;
}

const isOpen = (row: Row | null): boolean => row?.status === OrderStatus.Open;
const isSettled = (status: unknown): boolean =>
  status === OrderStatus.Paid || status === OrderStatus.Expense;

/** Sums the server counts itself while the order is open. */
const TOTALS = [
  'subtotal',
  'discount_amount',
  'service_amount',
  'total',
] as const;
/** What the guest's bill was made of — taken whole when the order was paid. */
const BILL = [
  ...TOTALS,
  'discount_type',
  'discount_value',
  'service_percent',
  'delivery_fee',
] as const;

/** Columns of catalogue rows a computer may change without the internet. */
const GOODS_COLUMNS = ['price', 'cost_price', 'track_stock', 'is_available'];

/**
 * Brings the work a computer did without the internet into the database.
 *
 * The computer sends facts — its own change log, action by action, with every
 * row before and after. They are replayed in order onto whatever is here now:
 *
 *  - what only the computer touched is written as it is;
 *  - stock moves by differences, so a dish sold on two sides is taken twice;
 *  - an order is closed once. The first closing stands, except that a payment
 *    beats a cancellation; the other side's version is reported;
 *  - dishes that came to a closed order become a new open order at the table.
 *
 * Nothing is dropped silently: whatever is not written as the person did it
 * ends up in `sync_conflicts` for the manager. An action that cannot be
 * written at all is kept there with its data, and the rest goes on.
 *
 * One batch is one transaction, alone in the database (`runAlone`). Actions
 * are numbered in the log they were done in, and each is merged once, however
 * many times it arrives and whoever brings it.
 *
 * Computers without the internet that see each other do the same among
 * themselves: the leader merges the others' work into its copy. The server
 * then gets that work as it was done (`CarriedWork`), in the place where the
 * leader merged it, and not the leader's result.
 */
@Injectable()
export class OfflineMergeService {
  private readonly logger = new Logger(OfflineMergeService.name);
  private readonly isCopy: boolean;

  constructor(
    private readonly rows: SyncMergeRepository,
    private readonly marks: SyncMarksRepository,
    private readonly conflicts: SyncConflictsRepository,
    private readonly devices: SyncDevicesRepository,
    private readonly catalogue: CatalogueKeeper,
    private readonly orders: OrdersService,
    private readonly stock: StockService,
    private readonly shifts: ShiftsService,
    private readonly tx: TransactionService,
    private readonly realtime: RealtimeService,
    config: ConfigService,
  ) {
    this.isCopy = config.getOrThrow<SyncConfig>('sync').role === 'device';
  }

  /** `carrierNo` — the computer that brought the batch, whoever did the work. */
  merge(
    carrierNo: number,
    batchId: string,
    { parts: expected, deviceNo, log }: BatchCommit,
  ): Promise<BatchResult | { status: 'incomplete' }> {
    return this.tx.runAlone(async () => {
      const bodies = await this.rows.parts(carrierNo, batchId);
      if (bodies.length !== expected) return { status: 'incomplete' };
      await this.rows.forgetParts(carrierNo);
      if (!this.isCopy && !(await this.devices.exists(deviceNo)))
        throw new BadRequestException(`There is no computer ${deviceNo}`);

      const known = BigInt((await this.marks.all())[log] ?? 0);
      const { parts, last } = unseen(
        bodies.map((body) => JSON.parse(body) as BatchPart),
        known,
      );
      if (last === null)
        return { status: 'merged', repeated: true, conflicts: 0 };

      const session = new MergeSession(
        deviceNo,
        parts,
        await this.marks.renames(),
      );
      await this.rows.actAs(deviceNo);
      const steps = await this.withoutRepeated(session);
      await this.catalogue.restoreMissing(steps);
      for (const step of steps) await this.replaySafely(session, step);
      await this.finish(session);
      await this.rows.remember(deviceNo, session.keyed(steps));

      await this.marks.advance({ log, deviceNo }, last);
      await this.marks.saveRenames(session.newRenames());
      if (this.isCopy) {
        // What does not fit together is reported by the server, once.
        await this.rows.carry({
          deviceNo,
          log,
          seq: last,
          parts,
        });
      } else {
        await this.conflicts.insertMany(session.conflicts);
        await this.devices.update(deviceNo, { lastMergeAt: new Date() });
      }
      this.realtime.invalidate([
        'board',
        'orders',
        'counters',
        'stock',
        'menu',
        'shift',
        'dashboard',
        'expenses',
        'team',
        'sync',
      ]);
      return {
        status: 'merged',
        repeated: false,
        conflicts: session.conflicts.length,
      };
    });
  }

  // ─────────────────────────── The same action twice ───────────────────────────

  /**
   * The connection can break after the server did the work and before the
   * answer came; the computer then did the same action on its copy. The key
   * of the action tells: such actions are left out, and the rows they made on
   * the computer are the rows they made here.
   */
  private async withoutRepeated(session: MergeSession): Promise<Step[]> {
    const byKey = new Map<string, Step[]>();
    for (const step of session.steps)
      if (step.key) byKey.set(step.key, [...(byKey.get(step.key) ?? []), step]);
    if (!byKey.size) return session.steps;

    const here = await this.rows.createdBy([...byKey.keys()], session.deviceNo);
    const repeated = new Set<Step>();
    for (const [key, created] of here) {
      const steps = byKey.get(key) ?? [];
      const there = steps.flatMap((step) =>
        step.changes.filter((change) => change.before === null),
      );
      const pairs = pairUp(created, there);
      // Different work under one key: leave both, it will show as two orders.
      if (!pairs) continue;
      for (const { table, from, to } of pairs) session.rename(table, from, to);
      for (const step of steps) repeated.add(step);
    }
    return session.steps.filter((step) => !repeated.has(step));
  }

  // ──────────────────────────────── One action ────────────────────────────────

  private async replaySafely(session: MergeSession, step: Step): Promise<void> {
    const restore = session.mark();
    await this.rows.savepoint();
    try {
      await this.replay(session, step);
      await this.rows.release();
    } catch (error) {
      await this.rows.rollback();
      restore();
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(
        `Computer ${session.deviceNo}: an action of ${step.at.toISOString()} could not be merged: ${message}`,
      );
      session.report(ConflictKind.NotApplied, step.at, {
        error: message,
        // Accounts and sessions hold secrets; everything else is kept whole.
        changes: step.changes.filter(
          ({ table }) => table !== 'users' && table !== 'sessions',
        ),
      });
    }
  }

  private async replay(session: MergeSession, step: Step): Promise<void> {
    const of = (table: string) =>
      step.changes.filter((change) => change.table === table);
    for (const change of step.changes) this.assertOwn(session, change);

    await this.accounts(of('users'), of('sessions'), of('login_events'));
    for (const change of of('shifts')) await this.shift(session, step, change);

    await this.resolveLate(session, of('orders'));
    const plans = await this.planOrders(session, of('orders'));
    const plan = (orderId: number) => this.planFor(plans, orderId);
    for (const [orderId, item] of plans)
      if (item.change) await this.beforeOrder(session, step, orderId, item);
    for (const [orderId, item] of plans)
      if (item.verdict === 'new') await this.newOrder(session, orderId, item);
    await this.items(session, step, of('order_items'), plan);
    for (const [orderId, item] of plans)
      if (item.change && item.verdict !== 'new')
        await this.changeOrder(session, step, orderId, item);

    for (const change of of('payments'))
      await this.payment(session, change, plan);
    for (const change of of('order_prints')) {
      const row = { ...(change.after as Row) };
      row.order_id = session.num('orders', row.order_id);
      await this.rows.insert('order_prints', row);
    }

    const skipped = await this.money(session, step, of, plan);
    if (!skipped)
      await this.movements(session, of('stock_movements'), plans, plan);
    await this.goods(of('dishes'), of('ingredients'));

    for (const change of of('audit_events')) {
      const row = { ...(change.after as Row) };
      const table = { order: 'orders', shift: 'shifts', expense: 'expenses' }[
        String(row.entity_type)
      ];
      if (table && row.entity_id !== null)
        row.entity_id = session.num(table, row.entity_id);
      await this.rows.insert('audit_events', row);
    }
  }

  /** A computer creates rows in its own block of ids and nowhere else. */
  private assertOwn(session: MergeSession, change: RowChange): void {
    if (change.before !== null || UNNUMBERED_TABLES.has(change.table)) return;
    if (!isOwnId(session.deviceNo, Number(change.id)))
      throw new Error(
        `${change.table} ${change.id} is outside the block of computer ${session.deviceNo}`,
      );
  }

  // ───────────────────────────── People signing in ─────────────────────────────

  private async accounts(
    users: RowChange[],
    sessions: RowChange[],
    events: RowChange[],
  ): Promise<void> {
    const later = (a: unknown, b: unknown) =>
      !a || (b && new Date(b as string) > new Date(a as string)) ? b : a;
    for (const { id, after } of users) {
      const server = await this.rows.lock('users', id);
      // Accounts are managed online; offline one only signs in.
      if (server && after)
        await this.rows.patch('users', id, {
          last_login_at: later(server.last_login_at, after.last_login_at),
        });
    }
    for (const { id, before, after } of sessions) {
      if (!after) continue;
      if (!before) {
        await this.rows.insert('sessions', after);
        continue;
      }
      const server = await this.rows.lock('sessions', id);
      if (!server) continue;
      await this.rows.patch('sessions', id, {
        // Signed out anywhere is signed out everywhere.
        revoked_at: server.revoked_at ?? after.revoked_at,
        expires_at: later(server.expires_at, after.expires_at),
        last_used_at: later(server.last_used_at, after.last_used_at),
      });
    }
    for (const { after } of events)
      if (after) await this.rows.insert('login_events', after);
  }

  // ─────────────────────────────────── Shifts ───────────────────────────────────

  /**
   * The restaurant has one open shift. Two computers may each have opened
   * one: the shift already open here stays and takes the other's sales.
   */
  private async shift(
    session: MergeSession,
    step: Step,
    { id, before, after }: RowChange,
  ): Promise<void> {
    if (!after) return;
    if (!before) {
      const open =
        after.status === ShiftStatus.Open ? await this.rows.openShift() : null;
      if (open) {
        session.rename('shifts', id, open.id as number);
        session.report(
          ConflictKind.ShiftOpenedTwice,
          step.at,
          {
            here: await this.shiftFacts(open),
            there: await this.shiftFacts(after),
          },
          { shiftId: Number(open.id) },
        );
        return;
      }
      await this.rows.insert('shifts', after);
      return;
    }

    const shiftId = session.num('shifts', id);
    const server = await this.rows.lock('shifts', shiftId);
    if (!server) throw new Error(`Shift ${shiftId} does not exist`);
    const closes =
      before.status === ShiftStatus.Open && after.status === ShiftStatus.Closed;
    if (!closes) return;
    // Folded into the shift of the others: they are still working in it.
    const folded = String(shiftId) !== id;
    if (server.status !== ShiftStatus.Open || folded) {
      session.report(
        ConflictKind.ShiftClosedTwice,
        step.at,
        {
          folded,
          here: await this.shiftFacts(server),
          there: await this.shiftFacts(after),
        },
        { shiftId },
      );
      return;
    }
    await this.rows.patch(
      'shifts',
      shiftId,
      pick(after, [
        'status',
        'closed_at',
        'closed_by_id',
        'closing_cash',
        'expected_cash',
        'revenue',
        'close_comment',
      ]),
    );
    session.recount.add(shiftId);
  }

  private async shiftFacts(row: Row): Promise<Record<string, unknown>> {
    const closedBy = row.closed_by_id as number | null;
    return {
      id: row.id,
      openedAt: row.opened_at,
      openingCash: row.opening_cash,
      openedBy: await this.rows.userName(row.opened_by_id as number),
      closedAt: row.closed_at,
      closingCash: row.closing_cash,
      closedBy: closedBy === null ? null : await this.rows.userName(closedBy),
    };
  }

  // ─────────────────────────────────── Orders ───────────────────────────────────

  private async planOrders(
    session: MergeSession,
    changes: RowChange[],
  ): Promise<Map<number, OrderPlan>> {
    const plans = new Map<number, OrderPlan>();
    for (const change of changes) {
      const orderId = session.num('orders', change.id);
      const server = await this.rows.lock('orders', orderId);
      plans.set(orderId, {
        verdict: judge(server, change),
        server,
        change,
        exact: true,
        stock: [],
        late: null,
      });
    }
    // Joining orders moves the lines into the other one, which has to be open.
    for (const plan of plans.values()) {
      const after = plan.change?.after;
      if (
        plan.verdict !== 'apply' ||
        after?.status !== OrderStatus.Merged ||
        !isOpen(plan.server)
      )
        continue;
      const target = await this.planFor(
        plans,
        session.num('orders', after.merged_into_id),
      );
      if (!isOpen(target.server)) plan.verdict = 'reject';
    }
    return plans;
  }

  /** The plan of an order this action touches without changing its header. */
  private async planFor(
    plans: Map<number, OrderPlan>,
    orderId: number,
  ): Promise<OrderPlan> {
    let plan = plans.get(orderId);
    if (!plan) {
      const server = await this.rows.lock('orders', orderId);
      plan = {
        verdict: isOpen(server) ? 'apply' : 'closed',
        server,
        change: null,
        exact: true,
        stock: [],
        late: null,
      };
      plans.set(orderId, plan);
    }
    return plan;
  }

  /** Lines others added to an order the computer closed without seeing them. */
  private async beforeOrder(
    session: MergeSession,
    step: Step,
    orderId: number,
    { verdict, server, change }: OrderPlan,
  ): Promise<void> {
    const after = change?.after;
    if (verdict !== 'apply' || !after || !isOpen(server)) return;
    if (after.status === OrderStatus.Open) return;
    const unseen = (await this.rows.activeItems(orderId)).filter(
      (item) => !session.isKnownItem(Number(item.id)),
    );
    if (!unseen.length) return;
    const target =
      after.status === OrderStatus.Merged
        ? session.num('orders', after.merged_into_id)
        : await this.lateOrder(session, step, orderId, unseen, 'server');
    await this.rows.moveItems(
      unseen.map((item) => Number(item.id)),
      target,
    );
    session.recalculate.add(target);
  }

  private async newOrder(
    session: MergeSession,
    orderId: number,
    { change }: OrderPlan,
  ): Promise<void> {
    const row: Row = { ...(change?.after as Row), id: orderId };
    row.shift_id = session.num('shifts', row.shift_id);
    if (row.merged_into_id !== null)
      row.merged_into_id = session.num('orders', row.merged_into_id);
    await this.seat(session, new Date(row.created_at as string), row);
    await this.rows.insert('orders', row);
    if (isSettled(row.status)) this.settle(session, orderId, row);
  }

  /** An open order takes its table; when it is taken, both stay there. */
  private async seat(session: MergeSession, at: Date, row: Row): Promise<void> {
    row.parallel = false;
    if (row.status !== OrderStatus.Open || row.table_id === null) return;
    const other = await this.rows.openOrderAt(
      Number(row.table_id),
      Number(row.id),
    );
    if (!other) return;
    row.parallel = true;
    session.report(
      ConflictKind.TableTwoOrders,
      at,
      {
        table: await this.rows.tableName(Number(row.table_id)),
        number: row.number,
        otherId: other.id,
        otherNumber: other.number,
      },
      { orderId: Number(row.id) },
    );
  }

  private async changeOrder(
    session: MergeSession,
    step: Step,
    orderId: number,
    plan: OrderPlan,
  ): Promise<void> {
    const { verdict, server } = plan;
    const change = plan.change as RowChange;
    const before = change.before as Row;
    const after = change.after;
    if (!after || !server || verdict === 'same') return;
    if (verdict === 'reject')
      return this.reportClosing(session, step, orderId, server, change);
    if (verdict === 'closed') {
      if (
        before.discount_type !== after.discount_type ||
        before.discount_value !== after.discount_value
      )
        session.report(
          ConflictKind.ChangeAfterClose,
          step.at,
          { number: server.number, status: server.status, action: 'discount' },
          { orderId },
        );
      return;
    }

    const changed = new Set(changedColumns(change));
    // Whether another order is at the table is known here, not there.
    const here = ['id', 'number', 'business_date', 'created_at', 'parallel'];
    for (const name of here) changed.delete(name);
    // «Предчек» is counted on both sides.
    const patch: Row = {};
    if (changed.delete('precheck_count'))
      patch.precheck_count =
        Number(server.precheck_count) +
        Number(after.precheck_count) -
        Number(before.precheck_count);

    const settles = isSettled(after.status) && !isSettled(before.status);
    if (after.status === OrderStatus.Open)
      for (const name of TOTALS) changed.delete(name);
    if (settles) for (const name of BILL) changed.add(name);
    Object.assign(patch, pick(after, [...changed]));
    if (patch.merged_into_id != null)
      patch.merged_into_id = session.num('orders', patch.merged_into_id);
    if (verdict === 'override')
      Object.assign(patch, {
        cancelled_at: null,
        cancelled_by_id: null,
        cancel_reason: null,
      });
    if (after.status !== OrderStatus.Open)
      Object.assign(patch, { locked_by_id: null, locked_at: null });

    const merged: Row = { ...server, ...patch };
    const takesTable =
      merged.status === OrderStatus.Open &&
      (changed.has('table_id') || !isOpen(server));
    if (takesTable) {
      await this.seat(session, step.at, merged);
      patch.parallel = merged.parallel;
    }
    await this.rows.patch('orders', orderId, patch);

    if (after.status === OrderStatus.Open) session.recalculate.add(orderId);
    else session.recalculate.delete(orderId);
    if (settles) this.settle(session, orderId, after, step.at);
    else session.settled.delete(orderId);
    if (verdict === 'override')
      session.report(
        ConflictKind.PaidAfterCancel,
        step.at,
        {
          number: server.number,
          here: await this.closingFacts(server),
          there: await this.closingFacts(after),
        },
        { orderId },
      );
  }

  private settle(
    session: MergeSession,
    orderId: number,
    row: Row,
    at = new Date(row.closed_at as string),
  ): void {
    session.settled.set(orderId, { subtotal: Number(row.subtotal), at });
  }

  private async reportClosing(
    session: MergeSession,
    step: Step,
    orderId: number,
    server: Row,
    change: RowChange,
  ): Promise<void> {
    const after = change.after as Row;
    const payments: { method: string; amount: number; cashier: string }[] = [];
    for (const { table, before, after: row } of step.changes)
      if (table === 'payments' && !before && row)
        payments.push({
          method: await this.rows.methodName(Number(row.method_id)),
          amount: Number(row.amount),
          cashier: await this.rows.userName(Number(row.cashier_id)),
        });
    const paidBoth = isSettled(after.status) && isSettled(server.status);
    session.report(
      paidBoth ? ConflictKind.OrderClosedTwice : ConflictKind.ChangeAfterClose,
      step.at,
      {
        number: server.number,
        status: server.status,
        action: {
          [OrderStatus.Cancelled]: 'cancel',
          [OrderStatus.Merged]: 'merge',
          [OrderStatus.Open]: 'reopen',
        }[after.status as string],
        here: await this.closingFacts(server),
        there: await this.closingFacts(after),
        payments,
      },
      { orderId },
    );
  }

  private async closingFacts(row: Row): Promise<Record<string, unknown>> {
    const by = (row.closed_by_id ?? row.cancelled_by_id) as number | null;
    return {
      status: row.status,
      total: row.total,
      at: row.closed_at ?? row.cancelled_at,
      by: by === null ? null : await this.rows.userName(by),
      reason: row.cancel_reason,
    };
  }

  // ─────────────────────────────────── Lines ───────────────────────────────────

  private async items(
    session: MergeSession,
    step: Step,
    changes: RowChange[],
    planOf: (orderId: number) => Promise<OrderPlan>,
  ): Promise<void> {
    const refused = new Map<number, Row[]>();
    /** Dishes of a line that was not split: its cancelled part is left out too. */
    const unsplit = new Set<string>();
    /** The order a split line really is in. */
    const splitIn = new Map<string, number>();

    for (const change of changes) {
      const { before, after } = change;
      if (!before || !after) continue;
      const plan = await planOf(session.num('orders', before.order_id));
      const itemId = session.num('order_items', change.id);
      const server = await this.rows.lock('order_items', itemId);
      const deviceOrder = session.num('orders', before.order_id);
      const splitKey = `${deviceOrder}:${String(before.dish_id)}`;
      const orderId = server ? Number(server.order_id) : deviceOrder;
      // The line may live elsewhere: in the order made for late dishes, or
      // still in its own, when joining the two was refused.
      const writable =
        orderId === deviceOrder
          ? plan.verdict === 'apply' || plan.verdict === 'override'
          : isOpen((await planOf(orderId)).server);
      if (!server || !writable) {
        plan.exact = false;
        unsplit.add(splitKey);
        if (server && (plan.verdict === 'closed' || orderId !== deviceOrder))
          refused.set(orderId, [...(refused.get(orderId) ?? []), before]);
        continue;
      }
      if (orderId !== deviceOrder) {
        plan.exact = false;
        session.recalculate.add(orderId);
      }
      const written = await this.changeItem(session, change, server, changes);
      if (!written.exact) plan.exact = false;
      if (written.skipSplit) unsplit.add(splitKey);
      else splitIn.set(splitKey, orderId);
      if (written.stock !== 0)
        plan.stock.push({
          orderId,
          dishId: Number(server.dish_id),
          quantity: written.stock,
        });
    }

    for (const change of changes) {
      if (change.before || !change.after) continue;
      const row = { ...change.after };
      const deviceOrder = session.num('orders', row.order_id);
      const plan = await planOf(deviceOrder);
      const splitKey = `${deviceOrder}:${String(row.dish_id)}`;
      if (row.status === OrderItemStatus.Cancelled && plan.verdict !== 'new') {
        // The cancelled part of a split line goes where the line is.
        if (unsplit.has(splitKey)) continue;
        row.order_id = splitIn.get(splitKey) ?? deviceOrder;
      } else if (plan.verdict === 'closed' || plan.verdict === 'reject') {
        plan.late ??= await this.lateOrder(
          session,
          step,
          deviceOrder,
          changes.flatMap((item) =>
            !item.before && item.after?.status === OrderItemStatus.Active
              ? [item.after]
              : [],
          ),
          'computer',
        );
        row.order_id = plan.late;
        session.recalculate.add(plan.late);
      } else {
        row.order_id = deviceOrder;
      }
      await this.rows.insert('order_items', row);
    }

    for (const [orderId, items] of refused) {
      const server = (await planOf(orderId)).server;
      if (!server) continue;
      session.report(
        ConflictKind.ChangeAfterClose,
        step.at,
        {
          number: server.number,
          status: server.status,
          action: 'cancel_item',
          items: items.map(lineFacts),
        },
        { orderId },
      );
    }
  }

  /** Writes what the action did to a line onto the line as it is here now. */
  private async changeItem(
    session: MergeSession,
    change: RowChange,
    server: Row,
    changes: RowChange[],
  ): Promise<{ exact: boolean; skipSplit: boolean; stock: number }> {
    const before = change.before as Row;
    const after = change.after as Row;
    const changed = new Set(changedColumns(change));
    const patch: Row = {};
    let exact = true;
    let skipSplit = false;
    let stock = 0;
    const take = (...names: string[]) => {
      for (const name of names) {
        changed.delete(name);
        patch[name] = after[name];
      }
    };
    const leave = (...names: string[]) => {
      for (const name of names) changed.delete(name);
    };
    const CANCELLATION = [
      'status',
      'cancelled_by_id',
      'cancelled_at',
      'cancel_reason',
      'stock_returned',
    ];

    if (before.status !== after.status) {
      const quantity = Number(server.quantity);
      if (server.status === after.status) {
        // Somebody here did the same to the line already.
        exact = false;
        leave(...CANCELLATION);
      } else {
        if (compare(quantity, Number(before.quantity)) !== 0) exact = false;
        take(...CANCELLATION);
        if (after.status === OrderItemStatus.Cancelled)
          stock = after.stock_returned ? quantity : 0;
        else stock = before.stock_returned ? -quantity : 0;
      }
    } else if (before.quantity !== after.quantity) {
      // Part of the line was cancelled: take the same part off what is here.
      leave('quantity', 'total');
      const part = subQty(Number(before.quantity), Number(after.quantity));
      const rest = subQty(Number(server.quantity), part);
      if (server.status !== OrderItemStatus.Active || rest <= 0) {
        exact = false;
        skipSplit = true;
      } else {
        patch.quantity = rest;
        patch.total = mulMoney(Number(server.price), rest);
        const split = changes.find(
          (item) =>
            !item.before &&
            item.after?.status === OrderItemStatus.Cancelled &&
            item.after.dish_id === before.dish_id,
        );
        stock = split?.after?.stock_returned ? part : 0;
      }
    }
    if (changed.delete('order_id')) {
      // Orders were joined: the line goes along unless it has left already.
      if (server.order_id === session.num('orders', before.order_id))
        patch.order_id = session.num('orders', after.order_id);
    }
    Object.assign(patch, pick(after, [...changed]));
    await this.rows.patch(
      'order_items',
      session.id('order_items', change.id),
      patch,
    );
    return { exact, skipSplit, stock };
  }

  /** The open order for dishes that came to a closed one (made once). */
  private async lateOrder(
    session: MergeSession,
    step: Step,
    orderId: number,
    items: Row[],
    from: 'computer' | 'server',
  ): Promise<number> {
    const source = (await this.rows.lock('orders', orderId)) as Row;
    const made = await this.rows.lateOrderOf(
      Number(source.late_of_id ?? orderId),
    );
    if (made && isOpen(made)) return Number(made.id);
    const late = await this.orders.openForLateItems(orderId);
    session.report(
      ConflictKind.LateItems,
      step.at,
      {
        from,
        number: source.number,
        closedId: orderId,
        lateNumber: late.number,
        table:
          source.table_id === null
            ? null
            : await this.rows.tableName(Number(source.table_id)),
        items: items.map(lineFacts),
        total: sumMoney(items.map((item) => Number(item.total))),
      },
      { orderId: late.id },
    );
    return late.id;
  }

  /**
   * Computers working together made an order for late dishes in their own
   * merge, and its next actions name it. Here that merge made another one —
   * or none, when the dishes came in time.
   */
  private async resolveLate(
    session: MergeSession,
    changes: RowChange[],
  ): Promise<void> {
    for (const { id, before } of changes) {
      if (before?.late_of_id == null) continue;
      const known = await this.rows.lock('orders', session.num('orders', id));
      if (known) continue;
      const closedId = session.num('orders', before.late_of_id);
      const late = await this.rows.lateOrderOf(closedId);
      session.rename('orders', id, Number(late?.id ?? closedId));
    }
  }

  // ─────────────────────────── Payments, expenses, cash ───────────────────────────

  private async payment(
    session: MergeSession,
    { after }: RowChange,
    planOf: (orderId: number) => Promise<OrderPlan>,
  ): Promise<void> {
    const row = { ...(after as Row) };
    row.order_id = session.num('orders', row.order_id);
    const { verdict } = await planOf(Number(row.order_id));
    if (verdict === 'reject' || verdict === 'same') return;
    await this.inShift(session, row);
    await this.rows.insert('payments', row);
  }

  /** The shift of a row of money; a closed one is counted again at the end. */
  private async inShift(session: MergeSession, row: Row): Promise<void> {
    const shiftId = session.num('shifts', row.shift_id);
    row.shift_id = shiftId;
    const shift = await this.rows.lock('shifts', shiftId);
    if (shift?.status === ShiftStatus.Closed) session.recount.add(shiftId);
  }

  /**
   * Cash operations, expenses and goods receipts. Returns true when the whole
   * action was already done here (an expense cancelled on both sides): then
   * its stock movements are left out as well.
   */
  private async money(
    session: MergeSession,
    step: Step,
    of: (table: string) => RowChange[],
    planOf: (orderId: number) => Promise<OrderPlan>,
  ): Promise<boolean> {
    let skipped = false;
    for (const { after } of of('cash_operations')) {
      const row = { ...(after as Row) };
      await this.inShift(session, row);
      await this.rows.insert('cash_operations', row);
    }

    const left = new Set<string>();
    // A payout is written before the meals that point at it.
    const expenses = [...of('expenses')].sort(
      (a, b) => Number(a.before !== null) - Number(b.before !== null),
    );
    for (const { id, before, after } of expenses) {
      if (!after) continue;
      if (!before) {
        const row = { ...after };
        if (row.order_id !== null) {
          row.order_id = session.num('orders', row.order_id);
          const { verdict } = await planOf(Number(row.order_id));
          if (verdict === 'reject' || verdict === 'same') {
            left.add(id);
            continue;
          }
        }
        await this.inShift(session, row);
        await this.rows.insert('expenses', row);
        if (row.kind === 'SALARY')
          await this.checkSalary(session, step, Number(id), row);
        continue;
      }
      const expenseId = session.num('expenses', id);
      const server = await this.rows.lock('expenses', expenseId);
      if (!server) continue;
      const patch = pick(after, changedColumns({ ...EMPTY, before, after }));
      if (before.cancelled_at === null && after.cancelled_at !== null) {
        if (server.cancelled_at !== null) {
          skipped = true;
          continue;
        }
        await this.inShift(session, { ...server });
      }
      if ('settled_by_id' in patch) {
        if (server.settled_by_id !== before.settled_by_id)
          delete patch.settled_by_id;
        else if (patch.settled_by_id !== null)
          patch.settled_by_id = session.num('expenses', patch.settled_by_id);
      }
      await this.rows.patch('expenses', expenseId, patch);
    }
    for (const { after } of of('expense_items')) {
      const row = { ...(after as Row) };
      if (left.has(String(row.expense_id))) continue;
      row.expense_id = session.num('expenses', row.expense_id);
      await this.rows.insert('expense_items', row);
    }

    for (const { id, before, after } of of('stock_receipts')) {
      if (!after) continue;
      if (!before) {
        await this.rows.insert('stock_receipts', after);
        continue;
      }
      const server = await this.rows.lock('stock_receipts', id);
      if (!server || (server.is_archived && after.is_archived)) {
        skipped = true;
        continue;
      }
      await this.rows.patch(
        'stock_receipts',
        id,
        pick(after, changedColumns({ ...EMPTY, before, after })),
      );
    }
    return skipped;
  }

  private async checkSalary(
    session: MergeSession,
    step: Step,
    id: number,
    row: Row,
  ): Promise<void> {
    const other = await this.rows.overlappingSalary(
      Number(row.employee_id),
      row.period_from as string,
      row.period_to as string,
      id,
    );
    if (!other) return;
    session.report(ConflictKind.SalaryPaidTwice, step.at, {
      expenseId: id,
      otherId: other.id,
      employee: await this.rows.userName(Number(row.employee_id)),
      from: row.period_from,
      to: row.period_to,
      amount: row.amount,
      otherFrom: other.period_from,
      otherTo: other.period_to,
      otherAmount: other.amount,
    });
  }

  // ─────────────────────────────────── Stock ───────────────────────────────────

  private async movements(
    session: MergeSession,
    changes: RowChange[],
    plans: Map<number, OrderPlan>,
    planOf: (orderId: number) => Promise<OrderPlan>,
  ): Promise<void> {
    let userId: number | null = null;
    for (const { after } of changes) {
      const row = { ...(after as Row) };
      userId ??= row.created_by_id as number | null;
      if (row.receipt_id !== null)
        row.receipt_id = session.num('stock_receipts', row.receipt_id);
      if (row.order_id !== null) {
        const orderId = session.num('orders', row.order_id);
        const plan = await planOf(orderId);
        if (plan.verdict === 'same') plan.exact = false;
        if (!plan.exact) continue;
        // Nothing was written into the closed order, so nothing left the stock
        // for it; late dishes took theirs for the order they went to.
        if (
          plan.late === null &&
          (plan.verdict === 'closed' || plan.verdict === 'reject')
        )
          continue;
        row.order_id = plan.late ?? orderId;
      }
      await this.rows.addMovement(row);
    }
    if (userId === null) return;
    // Lines written differently than on the computer: the stock follows them.
    for (const plan of plans.values()) {
      if (plan.exact) continue;
      await this.moveStock(plan.stock, userId);
    }
  }

  private async moveStock(
    moves: OrderPlan['stock'],
    userId: number,
  ): Promise<void> {
    for (const { orderId, dishId, quantity } of moves) {
      const context = {
        orderId,
        userId,
        happened: true,
        // i18n-ignore — stored in the stock movement, like the audit log
        comment: 'Сверка после работы без интернета',
      };
      const line = { dishId, quantity: Math.abs(quantity) };
      if (quantity > 0) await this.stock.returnFromSale([line], context);
      else await this.stock.consumeForSale([line], context);
    }
  }

  /** Prices, cost and the stop-list; quantities move with the movements. */
  private async goods(
    dishes: RowChange[],
    ingredients: RowChange[],
  ): Promise<void> {
    for (const change of [...dishes, ...ingredients]) {
      if (!change.before || !change.after) continue;
      const names = changedColumns(change).filter((name) =>
        GOODS_COLUMNS.includes(name),
      );
      await this.rows.patch(change.table, change.id, pick(change.after, names));
    }
  }

  // ─────────────────────────────────── The end ───────────────────────────────────

  private async finish(session: MergeSession): Promise<void> {
    await this.dropOutdated(session);
    for (const [orderId, { subtotal, at }] of session.settled)
      await this.checkSettled(session, orderId, subtotal, at);

    for (const orderId of session.recalculate) {
      await this.orders.recount(orderId);
      // Every late dish was cancelled on the computer in the end.
      const order = await this.rows.lock('orders', orderId);
      if (
        order?.late_of_id != null &&
        isOpen(order) &&
        !(await this.rows.activeItems(orderId)).length
      )
        await this.rows.patch('orders', orderId, {
          status: OrderStatus.Cancelled,
          cancelled_at: new Date().toISOString(),
          // i18n-ignore — stored with the order
          cancel_reason: 'Все позиции отменены',
        });
    }

    for (const shiftId of session.recount) {
      const figures = await this.shifts.recount(shiftId);
      if (figures)
        session.report(ConflictKind.ShiftRecounted, new Date(), figures, {
          shiftId,
        });
    }
  }

  /** Two orders at one table are news only while they still are there. */
  private async dropOutdated(session: MergeSession): Promise<void> {
    const kept: typeof session.conflicts = [];
    for (const conflict of session.conflicts) {
      if (
        conflict.kind === ConflictKind.TableTwoOrders &&
        conflict.orderId !== null &&
        !(await this.rows.lock('orders', conflict.orderId))?.parallel
      )
        continue;
      kept.push(conflict);
    }
    session.conflicts = kept;
  }

  /**
   * The guest paid for the order as it was on the computer's screen. When
   * lines here disagree with it (cancelled by somebody else meanwhile), they
   * follow the bill.
   */
  private async checkSettled(
    session: MergeSession,
    orderId: number,
    subtotal: number,
    at: Date,
  ): Promise<void> {
    const order = await this.rows.lock('orders', orderId);
    if (!order || !isSettled(order.status)) return;
    const sum = async () =>
      (await this.rows.activeItems(orderId)).reduce(
        (total, item) => addMoney(total, Number(item.total)),
        0,
      );
    if (compare(await sum(), subtotal) === 0) return;

    const moves: OrderPlan['stock'] = [];
    for (const item of session.knownItems.values()) {
      if (session.num('orders', item.order_id) !== orderId) continue;
      if (item.status !== OrderItemStatus.Active) continue;
      const itemId = session.num('order_items', item.id);
      const server = await this.rows.lock('order_items', itemId);
      if (!server || Number(server.order_id) !== orderId) continue;
      const active = server.status === OrderItemStatus.Active;
      const lacking = subQty(
        Number(item.quantity),
        active ? Number(server.quantity) : 0,
      );
      if (active && lacking === 0) continue;
      await this.rows.patch('order_items', itemId, {
        status: OrderItemStatus.Active,
        quantity: item.quantity,
        total: item.total,
        cancelled_at: null,
        cancelled_by_id: null,
        cancel_reason: null,
        stock_returned: null,
      });
      if (lacking > 0 && (active || server.stock_returned))
        moves.push({
          orderId,
          dishId: Number(item.dish_id),
          quantity: -lacking,
        });
    }
    const closedBy = Number(order.closed_by_id ?? order.created_by_id);
    await this.moveStock(moves, closedBy);

    const lines = await sum();
    if (compare(lines, subtotal) !== 0)
      session.report(
        ConflictKind.TotalMismatch,
        at,
        { number: order.number, paid: subtotal, lines },
        { orderId },
      );
  }
}

const EMPTY = { table: '', id: '' } as const;

function pick(row: Row, names: readonly string[]): Row {
  const out: Row = {};
  for (const name of names) if (name in row) out[name] = row[name];
  return out;
}

const lineFacts = (item: Row) => ({
  name: item.name,
  quantity: item.quantity,
  total: item.total,
});

/** The actions that are not here yet, and the last of them; null — all are. */
export function unseen(
  parts: BatchPart[],
  known: bigint,
): { parts: BatchPart[]; last: string | null } {
  let last = known;
  const fresh = parts.map((part) => ({
    ...part,
    transactions: part.transactions.filter(({ seq }) => {
      const number = BigInt(seq);
      if (number > last) last = number;
      return number > known;
    }),
  }));
  return { parts: fresh, last: last > known ? String(last) : null };
}

/** See `Verdict`. */
export function judge(server: Row | null, change: RowChange): Verdict {
  const { before, after } = change;
  if (!before) return 'new';
  if (!server || !after) return 'closed';
  const moved =
    before.status !== after.status ||
    before.reopen_count !== after.reopen_count;
  const untouched =
    server.status === before.status &&
    server.reopen_count === before.reopen_count;
  if (untouched) return 'apply';
  // Closed and reopened here meanwhile: it is open on both sides again.
  if (before.status === OrderStatus.Open && isOpen(server)) return 'apply';
  if (!moved) return 'closed';
  if (isSettled(after.status) && server.status === OrderStatus.Cancelled)
    return 'override';
  if (
    after.status === OrderStatus.Cancelled &&
    server.status === OrderStatus.Cancelled
  )
    return 'same';
  return 'reject';
}

/**
 * The rows one action created here and on the computer, side by side: the
 * same work creates the same rows in the same order. Null — it was not the
 * same work after all.
 */
export function pairUp(
  here: CreatedRow[],
  there: CreatedRow[],
): { table: string; from: string; to: string }[] | null {
  if (here.length !== there.length) return null;
  const queue = new Map<string, string[]>();
  for (const { table, id } of here)
    queue.set(table, [...(queue.get(table) ?? []), id]);
  const pairs: { table: string; from: string; to: string }[] = [];
  for (const { table, id } of there) {
    const to = queue.get(table)?.shift();
    if (to === undefined) return null;
    pairs.push({ table, from: id, to });
  }
  return pairs;
}
