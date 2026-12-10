import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import type { ExpenseKind, PaySchedule } from '../../../common/constants/enums';
import { num, WAITER_SHARE_SQL } from '../../../common/utils/sql';
import { likeContains } from '../../../common/utils/strings';
import { BaseRepository } from '../../../database/base.repository';
import type {
  ExpenseStatus,
  ExpenseSubject,
  MealSettlement,
} from '../dto/expense.dto';
import { ExpenseItem } from '../entities/expense-item.entity';
import { Expense } from '../entities/expense.entity';

export interface ExpenseListFilter {
  kind: ExpenseKind;
  page: number;
  limit: number;
  search?: string;
  employeeId?: number;
  methodId?: number;
  status?: ExpenseStatus;
  subject?: ExpenseSubject;
  settlement?: MealSettlement;
  from?: string;
  /** Exclusive upper bound, local wall-clock time. */
  until?: string;
  timeZone: string;
}

type Ref = { id: number; fullName: string } | null;

export interface ExpenseLine {
  name: string;
  quantity: number;
  unit: string;
  total: number;
}

export interface ExpenseRow {
  id: number;
  kind: ExpenseKind;
  shiftId: number;
  shiftOpen: boolean;
  amount: number;
  /** Расход компании товаром: `lines` are the goods taken. */
  isGoods: boolean;
  method: { id: number; name: string; type: string } | null;
  employee: Ref;
  order: { id: number; number: number; status: string } | null;
  lines: ExpenseLine[];
  comment: string | null;
  /** SALARY: the days paid for; COMPANY: the days the money covers. */
  periodFrom: string | null;
  periodTo: string | null;
  /** STAFF: the payout that closed the meal (null — waiting for one). */
  settledBy: {
    id: number;
    periodFrom: string;
    periodTo: string;
    createdAt: Date;
  } | null;
  /** SALARY: the meals it closed. */
  settled: { count: number; amount: number } | null;
  createdAt: Date;
  createdBy: Ref;
  cancelledAt: Date | null;
  cancelledBy: Ref;
  cancelReason: string | null;
}

interface RawRow {
  id: number;
  kind: ExpenseKind;
  shift_id: number;
  shift_open: boolean;
  amount: string;
  is_goods: boolean;
  method_id: number | null;
  method_name: string | null;
  method_type: string | null;
  employee_id: number | null;
  employee_name: string | null;
  order_id: number | null;
  order_number: number | null;
  order_status: string | null;
  lines: ExpenseLine[] | null;
  comment: string | null;
  period_from: string | null;
  period_to: string | null;
  settled_by_id: number | null;
  settled_from: string | null;
  settled_to: string | null;
  settled_at: Date | null;
  settled: { count: number; amount: string } | null;
  created_at: Date;
  created_by_id: number;
  created_by_name: string;
  cancelled_at: Date | null;
  cancelled_by_id: number | null;
  cancelled_by_name: string | null;
  cancel_reason: string | null;
}

/**
 * One row of the list: the expense, its people, the payment method and —
 * for a meal — the dishes. A cancelled meal shows the dishes cancelled with
 * it, a live one its active dishes.
 */
const SELECT = `
  SELECT e.id, e.kind, e.shift_id, s.status = 'OPEN' AS shift_open, e.amount, e.is_goods,
         e.method_id, m.name AS method_name, m.type AS method_type,
         e.employee_id, emp.full_name AS employee_name,
         e.order_id, o.number AS order_number, o.status AS order_status,
         CASE WHEN e.is_goods THEN COALESCE((
           SELECT json_agg(json_build_object(
                    'name', g.name, 'quantity', g.quantity, 'unit', g.unit, 'total', g.total)
                  ORDER BY g.id)
             FROM expense_items g WHERE g.expense_id = e.id
         ), '[]'::json)
         ELSE COALESCE((
           SELECT json_agg(json_build_object(
                    'name', i.name, 'quantity', i.quantity, 'unit', i.unit, 'total', i.total)
                  ORDER BY i.id)
             FROM order_items i
            WHERE i.order_id = e.order_id
              AND CASE WHEN o.status = 'CANCELLED'
                       THEN i.status = 'CANCELLED' AND i.cancelled_at = o.cancelled_at
                       ELSE i.status = 'ACTIVE' END
         ), '[]'::json) END AS lines,
         e.comment, e.period_from::text AS period_from, e.period_to::text AS period_to,
         e.settled_by_id, sb.period_from::text AS settled_from, sb.period_to::text AS settled_to,
         sb.created_at AS settled_at,
         CASE WHEN e.kind = 'SALARY' THEN (
           SELECT json_build_object('count', COUNT(*), 'amount', COALESCE(SUM(sm.amount), 0))
             FROM expenses sm WHERE sm.settled_by_id = e.id
         ) END AS settled,
         e.created_at,
         e.created_by_id, cb.full_name AS created_by_name,
         e.cancelled_at, e.cancelled_by_id, xb.full_name AS cancelled_by_name,
         e.cancel_reason
    FROM expenses e
    JOIN shifts s ON s.id = e.shift_id
    JOIN users cb ON cb.id = e.created_by_id
    LEFT JOIN payment_methods m ON m.id = e.method_id
    LEFT JOIN users emp ON emp.id = e.employee_id
    LEFT JOIN users xb ON xb.id = e.cancelled_by_id
    LEFT JOIN orders o ON o.id = e.order_id
    LEFT JOIN expenses sb ON sb.id = e.settled_by_id`;

/** The joins a filter may refer to (search by people, method) — for counts and totals. */
const FILTER_FROM = `
    FROM expenses e
    JOIN users cb ON cb.id = e.created_by_id
    LEFT JOIN users emp ON emp.id = e.employee_id
    LEFT JOIN payment_methods m ON m.id = e.method_id`;

const ref = (id: number | null, name: string | null): Ref =>
  id === null ? null : { id, fullName: name ?? '' };

function toRow(raw: RawRow): ExpenseRow {
  return {
    id: raw.id,
    kind: raw.kind,
    shiftId: raw.shift_id,
    shiftOpen: raw.shift_open,
    amount: num(raw.amount),
    isGoods: raw.is_goods,
    method:
      raw.method_id === null
        ? null
        : {
            id: raw.method_id,
            name: raw.method_name ?? '',
            type: raw.method_type ?? '',
          },
    employee: ref(raw.employee_id, raw.employee_name),
    order:
      raw.order_id === null
        ? null
        : {
            id: raw.order_id,
            number: raw.order_number ?? 0,
            status: raw.order_status ?? '',
          },
    lines: (raw.lines ?? []).map((line) => ({
      name: line.name,
      quantity: num(line.quantity),
      unit: line.unit,
      total: num(line.total),
    })),
    comment: raw.comment,
    periodFrom: raw.period_from,
    periodTo: raw.period_to,
    settledBy:
      raw.settled_by_id === null
        ? null
        : {
            id: raw.settled_by_id,
            periodFrom: raw.settled_from ?? '',
            periodTo: raw.settled_to ?? '',
            createdAt: raw.settled_at ?? raw.created_at,
          },
    settled: raw.settled
      ? { count: num(raw.settled.count), amount: num(raw.settled.amount) }
      : null,
    createdAt: raw.created_at,
    createdBy: ref(raw.created_by_id, raw.created_by_name),
    cancelledAt: raw.cancelled_at,
    cancelledBy: ref(raw.cancelled_by_id, raw.cancelled_by_name),
    cancelReason: raw.cancel_reason,
  };
}

@Injectable()
export class ExpensesRepository extends BaseRepository<Expense> {
  constructor(dataSource: DataSource) {
    super(dataSource, Expense);
  }

  async insert(data: Partial<Expense>): Promise<number> {
    const result = await this.repo.insert(this.repo.create(data));
    return (result.identifiers[0] as { id: number }).id;
  }

  async insertItems(rows: Partial<ExpenseItem>[]): Promise<void> {
    if (!rows.length) return;
    const repo = this.manager.getRepository(ExpenseItem);
    await repo.insert(rows.map((row) => repo.create(row)));
  }

  findItems(expenseId: number): Promise<ExpenseItem[]> {
    return this.manager
      .getRepository(ExpenseItem)
      .find({ where: { expenseId }, order: { id: 'ASC' } });
  }

  /**
   * What can be taken from the stock: active ingredients and the goods of
   * the menu kept on stock, with what is there and the cost of a unit.
   */
  async goodsOptions() {
    const rows = await this.query<{
      item_type: 'DISH' | 'INGREDIENT';
      id: number;
      name: string;
      unit: string;
      quantity: string | null;
      sale_qty: string | null;
      warehouse_qty: string | null;
      cost: string;
    }>(
      `SELECT 'INGREDIENT' AS item_type, g.id, g.name, g.unit::text AS unit, g.quantity,
              NULL AS sale_qty, NULL AS warehouse_qty, g.cost_price AS cost
         FROM ingredients g WHERE g.is_active
       UNION ALL
       SELECT 'DISH', d.id, d.name, d.unit::text, NULL, d.sale_qty, d.warehouse_qty, d.cost_price
         FROM dishes d WHERE d.is_active AND d.track_stock
        ORDER BY name`,
    );
    return rows.map((row) => ({
      itemType: row.item_type,
      itemId: row.id,
      name: row.name,
      unit: row.unit,
      unitCost: num(row.cost),
      quantity: row.quantity === null ? null : num(row.quantity),
      saleQty: row.sale_qty === null ? null : num(row.sale_qty),
      warehouseQty: row.warehouse_qty === null ? null : num(row.warehouse_qty),
    }));
  }

  findByIdForUpdate(id: number): Promise<Expense | null> {
    return this.repo.findOne({
      where: { id },
      lock: { mode: 'pessimistic_write' },
    });
  }

  async update(id: number, patch: Partial<Expense>): Promise<void> {
    await this.repo.update({ id }, patch);
  }

  async findView(id: number): Promise<ExpenseRow | null> {
    const [row] = await this.query<RawRow>(`${SELECT} WHERE e.id = $1`, [id]);
    return row ? toRow(row) : null;
  }

  /**
   * A page of the list and the totals of the whole filter. Totals count
   * live expenses only (the status filter aside); cancelled ones are summed
   * separately so the page can say how many were undone.
   */
  async list(filter: ExpenseListFilter) {
    const params: unknown[] = [filter.kind];
    const bind = (value: unknown) => {
      params.push(value);
      return `$${params.length}`;
    };
    const where = ['e.kind = $1'];
    if (filter.employeeId)
      where.push(`e.employee_id = ${bind(filter.employeeId)}`);
    if (filter.methodId) where.push(`e.method_id = ${bind(filter.methodId)}`);
    if (filter.subject) {
      where.push(filter.subject === 'goods' ? 'e.is_goods' : 'NOT e.is_goods');
    }
    if (filter.settlement) {
      where.push(
        filter.settlement === 'open'
          ? 'e.settled_by_id IS NULL'
          : 'e.settled_by_id IS NOT NULL',
      );
    }
    if (filter.from || filter.until) {
      const tz = bind(filter.timeZone);
      if (filter.from) {
        where.push(
          `e.created_at >= (${bind(filter.from)}::timestamp AT TIME ZONE ${tz})`,
        );
      }
      if (filter.until) {
        where.push(
          `e.created_at < (${bind(filter.until)}::timestamp AT TIME ZONE ${tz})`,
        );
      }
    }
    if (filter.search) {
      const term = bind(likeContains(filter.search));
      where.push(`(e.comment ILIKE ${term} OR emp.full_name ILIKE ${term}
        OR cb.full_name ILIKE ${term}
        OR EXISTS (SELECT 1 FROM order_items si
                    WHERE si.order_id = e.order_id AND si.name ILIKE ${term})
        OR EXISTS (SELECT 1 FROM expense_items sg
                    WHERE sg.expense_id = e.id AND sg.name ILIKE ${term}))`);
    }
    const base = where.join(' AND ');
    const listed =
      filter.status === 'active'
        ? `${base} AND e.cancelled_at IS NULL`
        : filter.status === 'cancelled'
          ? `${base} AND e.cancelled_at IS NOT NULL`
          : base;
    const offset = (filter.page - 1) * filter.limit;
    const page = params.length;

    const [count] = await this.query<{ total: number }>(
      `SELECT COUNT(*)::int AS total ${FILTER_FROM} WHERE ${listed}`,
      params,
    );
    const rows = await this.query<RawRow>(
      `${SELECT} WHERE ${listed}
        ORDER BY e.created_at DESC, e.id DESC
        LIMIT $${page + 1} OFFSET $${page + 2}`,
      [...params, filter.limit, offset],
    );
    const [totals] = await this.query<{
      amount: string;
      count: number;
      cancelled_amount: string;
      cancelled_count: number;
      goods: string;
    }>(
      `SELECT COALESCE(SUM(e.amount) FILTER (WHERE e.cancelled_at IS NULL), 0) AS amount,
              COALESCE(SUM(e.amount) FILTER (WHERE e.cancelled_at IS NULL AND e.is_goods), 0) AS goods,
              COUNT(*) FILTER (WHERE e.cancelled_at IS NULL)::int AS count,
              COALESCE(SUM(e.amount) FILTER (WHERE e.cancelled_at IS NOT NULL), 0) AS cancelled_amount,
              COUNT(*) FILTER (WHERE e.cancelled_at IS NOT NULL)::int AS cancelled_count
         ${FILTER_FROM} WHERE ${base}`,
      params,
    );
    const byMethod = await this.query<{
      id: number;
      name: string;
      type: string;
      amount: string;
      count: number;
    }>(
      `SELECT m.id, m.name, m.type, SUM(e.amount) AS amount, COUNT(*)::int AS count
         ${FILTER_FROM} WHERE ${base} AND e.cancelled_at IS NULL AND m.id IS NOT NULL
        GROUP BY m.id ORDER BY m.sort_order, m.id`,
      params,
    );
    const byEmployee = await this.query<{
      id: number | null;
      name: string | null;
      amount: string;
      count: number;
    }>(
      `SELECT emp.id, emp.full_name AS name, SUM(e.amount) AS amount, COUNT(*)::int AS count
         ${FILTER_FROM} WHERE ${base} AND e.cancelled_at IS NULL
        GROUP BY emp.id ORDER BY SUM(e.amount) DESC, emp.full_name NULLS LAST
        LIMIT 100`,
      params,
    );

    return {
      items: rows.map(toRow),
      total: num(count?.total),
      totals: {
        amount: num(totals?.amount),
        count: num(totals?.count),
        /** Расход компании товаром (valued at cost). */
        goods: num(totals?.goods),
        cancelled: {
          amount: num(totals?.cancelled_amount),
          count: num(totals?.cancelled_count),
        },
        byMethod: byMethod.map((row) => ({
          id: row.id,
          name: row.name,
          type: row.type,
          amount: num(row.amount),
          count: num(row.count),
        })),
        byEmployee: byEmployee.map((row) => ({
          employee: ref(row.id, row.name),
          amount: num(row.amount),
          count: num(row.count),
        })),
      },
    };
  }

  // ─────────────────────────────── Staff pay ───────────────────────────────

  /**
   * An employee with their pay terms, the row locked until the transaction
   * ends: two payouts for one person are written one after the other, so the
   * second sees the first (overlapping periods, meals already closed).
   */
  async lockPayEmployee(id: number): Promise<PayEmployee | null> {
    const [row] = await this.query<PayEmployeeRaw>(
      `${PAY_EMPLOYEES} WHERE u.id = $1 FOR UPDATE OF u`,
      [id],
    );
    return row ? toPayEmployee(row) : null;
  }

  /** Active employees (or the given ones) with their pay terms and last payout. */
  async payEmployees(ids?: number[]): Promise<PayEmployee[]> {
    const rows = await this.query<PayEmployeeRaw>(
      `${PAY_EMPLOYEES}
        WHERE u.is_active AND NOT u.is_superadmin
          ${ids ? 'AND u.id = ANY($1::int[])' : ''}
        ORDER BY u.full_name, u.id`,
      ids ? [ids] : [],
    );
    return rows.map(toPayEmployee);
  }

  /**
   * Meals still waiting for a payout per employee: booked since the employee's
   * `pay_since` up to the end of `until` (a local date).
   */
  async openMeals(
    until: string,
    timeZone: string,
    ids?: number[],
  ): Promise<Map<number, { count: number; amount: number }>> {
    const rows = await this.query<{
      employee_id: number;
      count: number;
      amount: string;
    }>(
      `SELECT e.employee_id, COUNT(*)::int AS count, SUM(e.amount) AS amount
         FROM expenses e JOIN users u ON u.id = e.employee_id
        WHERE e.kind = 'STAFF' AND e.settled_by_id IS NULL AND e.cancelled_at IS NULL
          AND e.created_at >= u.pay_since::timestamp AT TIME ZONE $2
          AND e.created_at < ($1::date + 1)::timestamp AT TIME ZONE $2
          ${ids ? 'AND e.employee_id = ANY($3::int[])' : ''}
        GROUP BY e.employee_id`,
      ids ? [until, timeZone, ids] : [until, timeZone],
    );
    return new Map(
      rows.map((row) => [
        num(row.employee_id),
        { count: num(row.count), amount: num(row.amount) },
      ]),
    );
  }

  /** One employee's open meals day by day — what a payout up to `until` closes. */
  async openMealsByDay(
    employeeId: number,
    until: string,
    timeZone: string,
  ): Promise<{ date: string; count: number; amount: number }[]> {
    const rows = await this.query<{
      date: string;
      count: number;
      amount: string;
    }>(
      `SELECT (e.created_at AT TIME ZONE $3)::date::text AS date,
              COUNT(*)::int AS count, SUM(e.amount) AS amount
         FROM expenses e JOIN users u ON u.id = e.employee_id
        WHERE e.kind = 'STAFF' AND e.employee_id = $1
          AND e.settled_by_id IS NULL AND e.cancelled_at IS NULL
          AND e.created_at >= u.pay_since::timestamp AT TIME ZONE $3
          AND e.created_at < ($2::date + 1)::timestamp AT TIME ZONE $3
        GROUP BY 1 ORDER BY 1`,
      [employeeId, until, timeZone],
    );
    return rows.map((row) => ({
      date: row.date,
      count: num(row.count),
      amount: num(row.amount),
    }));
  }

  /**
   * The waiter's share earned by each employee over their own period: paid
   * orders closed on those local days, at the percent snapshotted on payment
   * — the very figure of «По сотрудникам».
   */
  async waiterShares(
    periods: { employeeId: number; from: string; to: string }[],
    timeZone: string,
  ): Promise<Map<number, { orders: number; share: number }>> {
    const open = periods.filter((period) => period.from <= period.to);
    if (!open.length) return new Map();
    const rows = await this.query<{
      employee_id: number;
      orders: number;
      share: string;
    }>(
      `SELECT p.employee_id, COUNT(o.id)::int AS orders,
              COALESCE(SUM(${WAITER_SHARE_SQL}), 0) AS share
         FROM unnest($1::int[], $2::date[], $3::date[]) AS p(employee_id, date_from, date_to)
         JOIN orders o ON o.waiter_id = p.employee_id AND o.status = 'PAID'
          AND o.closed_at >= p.date_from::timestamp AT TIME ZONE $4
          AND o.closed_at < (p.date_to + 1)::timestamp AT TIME ZONE $4
        GROUP BY p.employee_id`,
      [
        open.map((period) => period.employeeId),
        open.map((period) => period.from),
        open.map((period) => period.to),
        timeZone,
      ],
    );
    return new Map(
      rows.map((row) => [
        num(row.employee_id),
        { orders: num(row.orders), share: num(row.share) },
      ]),
    );
  }

  /** A live payout of the employee whose days meet [from, to]. */
  async overlappingPayout(
    employeeId: number,
    from: string,
    to: string,
  ): Promise<{ id: number; periodFrom: string; periodTo: string } | null> {
    const [row] = await this.query<{
      id: number;
      period_from: string;
      period_to: string;
    }>(
      `SELECT id, period_from::text AS period_from, period_to::text AS period_to
         FROM expenses
        WHERE kind = 'SALARY' AND employee_id = $1 AND cancelled_at IS NULL
          AND period_from <= $3::date AND period_to >= $2::date
        ORDER BY period_from LIMIT 1`,
      [employeeId, from, to],
    );
    return row
      ? { id: row.id, periodFrom: row.period_from, periodTo: row.period_to }
      : null;
  }

  /** Closes the employee's open meals up to the end of `until` by the payout. */
  async settleMeals(
    payoutId: number,
    employeeId: number,
    until: string,
    timeZone: string,
  ): Promise<{ count: number; amount: number }> {
    const [row] = await this.query<{ count: number; amount: string }>(
      `WITH closed AS (
         UPDATE expenses e SET settled_by_id = $1
           FROM users u
          WHERE u.id = e.employee_id AND e.employee_id = $2
            AND e.kind = 'STAFF' AND e.settled_by_id IS NULL AND e.cancelled_at IS NULL
            AND e.created_at >= u.pay_since::timestamp AT TIME ZONE $4
            AND e.created_at < ($3::date + 1)::timestamp AT TIME ZONE $4
         RETURNING e.amount
       )
       SELECT COUNT(*)::int AS count, COALESCE(SUM(amount), 0) AS amount FROM closed`,
      [payoutId, employeeId, until, timeZone],
    );
    return { count: num(row?.count), amount: num(row?.amount) };
  }

  /** A cancelled payout gives its meals back: they wait for the next one. */
  async reopenMeals(payoutId: number): Promise<number> {
    const [row] = await this.query<{ count: number }>(
      `WITH reopened AS (
         UPDATE expenses SET settled_by_id = NULL WHERE settled_by_id = $1 RETURNING id
       )
       SELECT COUNT(*)::int AS count FROM reopened`,
      [payoutId],
    );
    return num(row?.count);
  }

  // ─────────────────────────────── Export ───────────────────────────────

  /** Every day of [from, to] (empty days too) with its live expenses by kind. */
  async dailyTotals(from: string, to: string, timeZone: string) {
    const rows = await this.query<{
      date: string;
      company: string;
      goods: string;
      staff: string;
      salary: string;
      owner: string;
      cash: string;
      count: number;
    }>(
      `WITH days AS (
         SELECT d::date AS date FROM generate_series($1::date, $2::date, interval '1 day') AS d
       ),
       spent AS (
         SELECT (e.created_at AT TIME ZONE $3)::date AS date, e.kind, e.is_goods, e.amount,
                m.type AS method_type
           FROM expenses e LEFT JOIN payment_methods m ON m.id = e.method_id
          WHERE e.cancelled_at IS NULL
            AND e.created_at >= $1::date::timestamp AT TIME ZONE $3
            AND e.created_at < ($2::date + 1)::timestamp AT TIME ZONE $3
       )
       SELECT d.date::text AS date,
              COALESCE(SUM(s.amount) FILTER (WHERE s.kind = 'COMPANY' AND NOT s.is_goods), 0) AS company,
              COALESCE(SUM(s.amount) FILTER (WHERE s.kind = 'COMPANY' AND s.is_goods), 0) AS goods,
              COALESCE(SUM(s.amount) FILTER (WHERE s.kind = 'STAFF'), 0) AS staff,
              COALESCE(SUM(s.amount) FILTER (WHERE s.kind = 'SALARY'), 0) AS salary,
              COALESCE(SUM(s.amount) FILTER (WHERE s.kind = 'OWNER'), 0) AS owner,
              COALESCE(SUM(s.amount) FILTER (WHERE s.method_type = 'CASH'), 0) AS cash,
              COUNT(s.kind)::int AS count
         FROM days d LEFT JOIN spent s ON s.date = d.date
        GROUP BY d.date ORDER BY d.date`,
      [from, to, timeZone],
    );
    return rows.map((row) => ({
      date: row.date,
      company: num(row.company),
      goods: num(row.goods),
      staff: num(row.staff),
      salary: num(row.salary),
      owner: num(row.owner),
      cash: num(row.cash),
      count: num(row.count),
    }));
  }

  /** Every expense booked on the local days [from, to], oldest first. */
  async inDays(from: string, to: string, timeZone: string) {
    const rows = await this.query<RawRow>(
      `${SELECT}
        WHERE e.created_at >= $1::date::timestamp AT TIME ZONE $3
          AND e.created_at < ($2::date + 1)::timestamp AT TIME ZONE $3
        ORDER BY e.created_at, e.id`,
      [from, to, timeZone],
    );
    return rows.map(toRow);
  }
}

export interface PayEmployee {
  id: number;
  fullName: string;
  roleName: string | null;
  isActive: boolean;
  isSuperadmin: boolean;
  schedule: PaySchedule;
  periodDays: number | null;
  rate: number;
  since: string;
  lastPayout: {
    id: number;
    periodFrom: string;
    periodTo: string;
    amount: number;
    createdAt: Date;
  } | null;
}

interface PayEmployeeRaw {
  id: number;
  full_name: string;
  role_name: string | null;
  is_active: boolean;
  is_superadmin: boolean;
  pay_schedule: PaySchedule;
  pay_period_days: number | null;
  pay_rate: string;
  pay_since: string;
  last_id: number | null;
  last_from: string | null;
  last_to: string | null;
  last_amount: string | null;
  last_at: Date | null;
}

/** An employee, their pay terms and the live payout that reaches furthest. */
const PAY_EMPLOYEES = `
  SELECT u.id, u.full_name, r.name AS role_name, u.is_active, u.is_superadmin,
         u.pay_schedule, u.pay_period_days, u.pay_rate, u.pay_since::text AS pay_since,
         lp.id AS last_id, lp.period_from::text AS last_from, lp.period_to::text AS last_to,
         lp.amount AS last_amount, lp.created_at AS last_at
    FROM users u
    LEFT JOIN roles r ON r.id = u.role_id
    LEFT JOIN LATERAL (
      SELECT p.id, p.period_from, p.period_to, p.amount, p.created_at
        FROM expenses p
       WHERE p.kind = 'SALARY' AND p.employee_id = u.id AND p.cancelled_at IS NULL
       ORDER BY p.period_to DESC, p.id DESC LIMIT 1
    ) lp ON true`;

function toPayEmployee(row: PayEmployeeRaw): PayEmployee {
  return {
    id: row.id,
    fullName: row.full_name,
    roleName: row.role_name,
    isActive: row.is_active,
    isSuperadmin: row.is_superadmin,
    schedule: row.pay_schedule,
    periodDays: row.pay_period_days,
    rate: num(row.pay_rate),
    since: row.pay_since,
    lastPayout:
      row.last_id === null
        ? null
        : {
            id: row.last_id,
            periodFrom: row.last_from ?? '',
            periodTo: row.last_to ?? '',
            amount: num(row.last_amount),
            createdAt: row.last_at ?? new Date(0),
          },
  };
}
