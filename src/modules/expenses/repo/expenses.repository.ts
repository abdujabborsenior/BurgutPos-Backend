import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import type { ExpenseKind } from '../../../common/constants/enums';
import { num } from '../../../common/utils/sql';
import { likeContains } from '../../../common/utils/strings';
import { BaseRepository } from '../../../database/base.repository';
import type { ExpenseStatus, ExpenseSubject } from '../dto/expense.dto';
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
         e.comment, e.created_at,
         e.created_by_id, cb.full_name AS created_by_name,
         e.cancelled_at, e.cancelled_by_id, xb.full_name AS cancelled_by_name,
         e.cancel_reason
    FROM expenses e
    JOIN shifts s ON s.id = e.shift_id
    JOIN users cb ON cb.id = e.created_by_id
    LEFT JOIN payment_methods m ON m.id = e.method_id
    LEFT JOIN users emp ON emp.id = e.employee_id
    LEFT JOIN users xb ON xb.id = e.cancelled_by_id
    LEFT JOIN orders o ON o.id = e.order_id`;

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
}
