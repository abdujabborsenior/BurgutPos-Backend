/**
 * Demo data for the parts of the app added with the 27-permission catalog:
 *   • roles that show what the permissions do — «Старший официант», and the
 *     two stand-alone ones «Владелец» (Только дашборд) and «Кладовщик»
 *     (Управление остатками) with their employees;
 *   • today's live actions only a person at the till produces — a changed
 *     order type, a moved table, another waiter, a forced table unlock, a
 *     restored cancelled order, a cash «приход»;
 *   • «Журнал событий» for the whole history: everything the data itself
 *     records (cancellations, discounts, restored orders, shifts, cash, stock)
 *     is rebuilt from it with the right dates, plus a few past events the
 *     data cannot show (type changes, unlocks, price changes…).
 *
 * Every part is idempotent: running the seed again adds only what is missing.
 */
import {
  CashOperationType,
  OrderStatus,
  OrderType,
} from '../../../common/constants/enums';
import {
  DEFAULT_ROLES,
  Permission,
} from '../../../common/constants/permissions';
import { addDays, todayInTimeZone } from '../../../common/utils/dates';
import { DERIVED_AUDIT_ACTIONS } from '../../../modules/audit/audit.actions';
import { STAFF_PASSWORD } from './catalog';
import type { Context, Staff } from './demo.seed';
import { addMinutes, Random, zonedInstant } from './random';

const random = new Random(20261130);

const exists = async (ctx: Context, sql: string, params: unknown[] = []) =>
  (
    await ctx.db.query<{ found: boolean }[]>(
      `SELECT EXISTS (${sql}) AS found`,
      params,
    )
  )[0].found;

// ─────────────────────────────── Roles & people ───────────────────────────────

const SENIOR_WAITER: Permission[] = [
  Permission.OrdersCreate,
  Permission.OrdersEdit,
  Permission.OrdersManageAll,
  Permission.OrdersPreview,
  Permission.TablesUnlock,
  Permission.OrdersTransfer,
  Permission.OrdersChangeType,
  Permission.OrdersPrint,
  Permission.OrdersDiscount,
  Permission.OrdersCancelItems,
  Permission.WaiterEarnings,
];

export const MANAGER_PERMISSIONS: Permission[] = [
  Permission.AdminManage,
  Permission.DashboardView,
  Permission.ReportsView,
  Permission.ShiftsManage,
  Permission.AuditView,
  Permission.FinanceManage,
  Permission.StockManage,
];

export const TRAINEE_PERMISSIONS: Permission[] = [
  Permission.OrdersCreate,
  Permission.OrdersEdit,
  Permission.OrdersPrint,
];

/**
 * «Старший официант», «Владелец» (Только дашборд), «Кладовщик» (Управление
 * остатками) and their people. The first time it runs it also brings the
 * demo roles made for the old catalog to sensible sets of the new one.
 */
export async function addAccessVariety(ctx: Context): Promise<boolean> {
  const { services, owner } = ctx;
  const { items: roles } = await services.roles.list();
  const byName = new Map(roles.map((role) => [role.name, role]));
  if (byName.has('Владелец')) return false;

  const intended: Record<string, Permission[]> = {
    Кассир: DEFAULT_ROLES[1].permissions,
    Официант: DEFAULT_ROLES[2].permissions,
    Менеджер: MANAGER_PERMISSIONS,
    Стажёр: TRAINEE_PERMISSIONS,
  };
  for (const [name, permissions] of Object.entries(intended)) {
    const role = byName.get(name);
    const description = DEFAULT_ROLES.find(
      (item) => item.name === name,
    )?.description;
    if (role) {
      await services.roles.update(
        role.id,
        { permissions, ...(description ? { description } : {}) },
        owner,
      );
    }
  }

  const created = new Map<string, number>();
  for (const role of [
    {
      name: 'Старший официант',
      description: 'Зал целиком: чужие столы, перенос, скидки, отмена блюд',
      permissions: SENIOR_WAITER,
    },
    {
      name: 'Владелец',
      description: 'Только дашборд — без меню и других разделов',
      permissions: [Permission.DashboardOnly],
    },
    {
      name: 'Кладовщик',
      description: 'Только количество блюд в продаже',
      permissions: [Permission.StockQuantities],
    },
  ]) {
    const existing = byName.get(role.name);
    created.set(
      role.name,
      existing?.id ?? (await services.roles.create(role, owner)).id,
    );
  }

  const people = [
    {
      login: 'akmal',
      fullName: 'Акмаль Юсупов',
      phone: '+998 90 700 10 10',
      role: 'Владелец',
    },
    {
      login: 'rustam',
      fullName: 'Рустам Назаров',
      phone: '+998 94 315 62 08',
      role: 'Кладовщик',
    },
  ];
  for (const person of people) {
    if (
      await exists(ctx, `SELECT 1 FROM users WHERE login = $1`, [person.login])
    )
      continue;
    await services.users.create(
      {
        login: person.login,
        fullName: person.fullName,
        phone: person.phone,
        roleId: created.get(person.role) as number,
        password: STAFF_PASSWORD,
        isActive: true,
      },
      owner,
    );
  }

  // One of the waiters is promoted: «Старший официант» with history behind him.
  const [senior] = await ctx.db.query<{ id: number }[]>(
    `SELECT id FROM users WHERE login = 'shuhrat'`,
  );
  if (senior) {
    await services.users.update(
      senior.id,
      { roleId: created.get('Старший официант') },
      owner,
    );
  }
  return true;
}

// ─────────────────────────────── Today, live ───────────────────────────────

const todayHas = async (ctx: Context, action: string) =>
  exists(
    ctx,
    `SELECT 1 FROM audit_events WHERE action = $1 AND (created_at AT TIME ZONE $2)::date = $3::date`,
    [action, ctx.timeZone, todayInTimeZone(ctx.timeZone)],
  );

interface OpenOrderRow {
  id: number;
  type: OrderType;
  tableId: number | null;
  waiterId: number | null;
}

const openOrders = (ctx: Context) =>
  ctx.db.query<OpenOrderRow[]>(
    `SELECT id, type, table_id AS "tableId", waiter_id AS "waiterId"
       FROM orders WHERE status = 'OPEN' ORDER BY id`,
  );

/**
 * What a working day at the till produces and the simulation does not: run
 * through the real services so the board, the order and «Журнал событий»
 * show them exactly as they would after a real shift.
 */
export async function addTodayActions(ctx: Context): Promise<string[]> {
  const today = todayInTimeZone(ctx.timeZone);
  const [shift] = await ctx.db.query<{ id: number; cashierId: number }[]>(
    `SELECT id, opened_by_id AS "cashierId" FROM shifts
      WHERE status = 'OPEN' AND (opened_at AT TIME ZONE $1)::date::text = $2`,
    [ctx.timeZone, today],
  );
  if (!shift || !ctx.cashiers.length) return [];
  const cashier: Staff =
    ctx.cashiers.find((staff) => staff.id === shift.cashierId) ??
    ctx.cashiers[0];
  const { orders, shifts } = ctx.services;
  const added: string[] = [];
  const tryStep = async (label: string, step: () => Promise<boolean>) => {
    try {
      if (await step()) added.push(label);
    } catch (error) {
      // A step that does not fit today's state (no free table…) is skipped.
      process.stdout.write(
        `[demo] пропущено «${label}»: ${error instanceof Error ? error.message : String(error)}\n`,
      );
    }
  };

  await tryStep('смена типа заказа', async () => {
    if (await todayHas(ctx, 'order.type')) return false;
    const order = (await openOrders(ctx)).find(
      (row) => row.type === OrderType.Takeaway || row.type === OrderType.Hall,
    );
    if (!order) return false;
    await orders.changeType(
      order.id,
      {
        type:
          order.type === OrderType.Takeaway
            ? OrderType.Hall
            : OrderType.Takeaway,
      },
      cashier.actor,
    );
    return true;
  });

  await tryStep('перенос на другой стол', async () => {
    if (await todayHas(ctx, 'order.move')) return false;
    const open = await openOrders(ctx);
    const busy = new Set(open.map((row) => row.tableId));
    const free = ctx.tables.filter((table) => !busy.has(table.id));
    const order = open.find((row) => row.type === OrderType.Table);
    if (!order || !free.length) return false;
    await orders.moveToTable(
      order.id,
      { tableId: random.pick(free).id },
      cashier.actor,
    );
    return true;
  });

  await tryStep('смена официанта', async () => {
    if (await todayHas(ctx, 'order.waiter')) return false;
    const order = [...(await openOrders(ctx))]
      .reverse()
      .find((row) => row.type === OrderType.Table && row.waiterId !== null);
    const other = ctx.waiters.find((staff) => staff.id !== order?.waiterId);
    if (!order || !other) return false;
    await orders.changeWaiter(order.id, { waiterId: other.id }, cashier.actor);
    return true;
  });

  await tryStep('снятая блокировка стола', async () => {
    if (await todayHas(ctx, 'order.unlock')) return false;
    const open = await openOrders(ctx);
    const order = open.find(
      (row) =>
        row.waiterId !== null &&
        ctx.waiters.some((staff) => staff.id === row.waiterId),
    );
    const waiter = ctx.waiters.find((staff) => staff.id === order?.waiterId);
    if (!order || !waiter) return false;
    // The waiter has the table open on a tablet; the cashier takes it over
    // to take the payment, then leaves the screen.
    await orders.lock(order.id, {}, waiter.actor);
    await orders.lock(order.id, { force: true }, cashier.actor);
    await orders.unlock(order.id, cashier.actor);
    return true;
  });

  await tryStep('восстановленный отменённый заказ', async () => {
    if (
      await exists(
        ctx,
        `SELECT 1 FROM orders WHERE shift_id = $1 AND reopen_reason = 'Заказ отменили по ошибке'`,
        [shift.id],
      )
    )
      return false;
    const [cancelled] = await ctx.db.query<{ id: number }[]>(
      `SELECT o.id FROM orders o
        WHERE o.shift_id = $1 AND o.status = 'CANCELLED'
          -- «По отменам» for today must keep at least one cancelled order.
          AND (SELECT COUNT(*) FROM orders c WHERE c.shift_id = $1 AND c.status = 'CANCELLED') > 1
          AND (o.table_id IS NULL OR NOT EXISTS (
                SELECT 1 FROM orders x WHERE x.table_id = o.table_id AND x.status = 'OPEN'))
        ORDER BY o.cancelled_at DESC LIMIT 1`,
      [shift.id],
    );
    if (!cancelled) return false;
    await orders.reopen(
      cancelled.id,
      { reason: 'Заказ отменили по ошибке' },
      ctx.owner,
    );
    const order = await orders.getDetail(cancelled.id);
    if (order.total > 0) {
      await orders.pay(
        order.id,
        { payments: [{ methodId: ctx.methods[0].id, amount: order.total }] },
        cashier.actor,
      );
    }
    return true;
  });

  await tryStep('приход в кассу', async () => {
    if (
      await exists(
        ctx,
        `SELECT 1 FROM cash_operations WHERE shift_id = $1 AND type = 'IN'`,
        [shift.id],
      )
    )
      return false;
    await shifts.addCashOperation(
      {
        type: CashOperationType.In,
        amount: 300000,
        comment: 'Размен из сейфа',
      },
      cashier.actor,
    );
    await ctx.db.query(
      `UPDATE cash_operations SET created_at = $2 WHERE shift_id = $1 AND type = 'IN'`,
      [shift.id, addMinutes(new Date(), -95)],
    );
    return true;
  });

  return added;
}

// ─────────────────────────────── Журнал событий ───────────────────────────────

const TYPE_LABEL = (column: string) =>
  `CASE ${column} WHEN 'TABLE' THEN 'Стол' WHEN 'TAKEAWAY' THEN 'С собой' WHEN 'DELIVERY' THEN 'Доставка' ELSE 'Зал' END`;
/** «Заказ #412 («Стол 5»)» / «Заказ #413 (С собой)» — as OrdersService names an order. */
const ORDER_NAME = (o: string, t: string) =>
  `'Заказ #' || ${o}.number || CASE WHEN ${t}.name IS NOT NULL THEN ' («' || ${t}.name || '»)' ELSE ' (' || ${TYPE_LABEL(`${o}.type`)} || ')' END`;
const SUM = (expr: string) =>
  `replace(to_char(round(${expr})::bigint, 'FM999,999,999,990'), ',', ' ') || ' сум'`;
const QTY = (expr: string) =>
  `replace(rtrim(rtrim(to_char(abs(${expr}), 'FM999999990.000'), '0'), '.'), '.', ',')`;
const DISH_UNIT = (column: string) =>
  `CASE ${column} WHEN 'PCS' THEN 'шт' WHEN 'PORTION' THEN 'порц.' WHEN 'KG' THEN 'кг' ELSE 'л' END`;
const INGREDIENT_UNIT = (column: string) =>
  `CASE ${column} WHEN 'KG' THEN 'кг' WHEN 'G' THEN 'г' WHEN 'L' THEN 'л' WHEN 'ML' THEN 'мл' ELSE 'шт' END`;
const ACTOR = (u: string) => `COALESCE(${u}.full_name, 'Система')`;
/** Unit code of a dish or an ingredient (as `expense_items.unit` keeps it). */
const STOCK_UNIT = (column: string) =>
  `CASE ${column} WHEN 'KG' THEN 'кг' WHEN 'G' THEN 'г' WHEN 'L' THEN 'л' WHEN 'ML' THEN 'мл' WHEN 'PORTION' THEN 'порц.' ELSE 'шт' END`;

const INSERT = `INSERT INTO audit_events (actor_id, actor_name, action, entity_type, entity_id, summary, created_at)`;

/** Statements that turn the data into log lines, one per kind of event. */
const DERIVED_SQL = [
  // Cancelled orders.
  `${INSERT}
   SELECT o.cancelled_by_id, ${ACTOR('u')}, 'order.cancel', 'order', o.id,
          ${ORDER_NAME('o', 't')} || ' отменён на сумму ' || ${SUM('o.total')} || '. Причина: ' || COALESCE(o.cancel_reason, '—'),
          o.cancelled_at
     FROM orders o
     LEFT JOIN dining_tables t ON t.id = o.table_id
     LEFT JOIN users u ON u.id = o.cancelled_by_id
    WHERE o.status = 'CANCELLED' AND o.cancelled_at IS NOT NULL
      -- A meal written off to «Расходы» is cancelled with its expense (logged below).
      AND NOT EXISTS (SELECT 1 FROM expenses e WHERE e.order_id = o.id)`,
  // Lines cancelled on their own (not together with the whole order).
  `${INSERT}
   SELECT i.cancelled_by_id, ${ACTOR('u')}, 'order.item_cancel', 'order', o.id,
          ${ORDER_NAME('o', 't')} || ': отменено «' || i.name || '» × ' || ${QTY('i.quantity')} || ' на ' || ${SUM('i.total')}
            || '. Причина: ' || COALESCE(i.cancel_reason, '—')
            || CASE WHEN i.stock_returned = false THEN ' (без возврата на склад)' ELSE '' END,
          i.cancelled_at
     FROM order_items i
     JOIN orders o ON o.id = i.order_id
     LEFT JOIN dining_tables t ON t.id = o.table_id
     LEFT JOIN users u ON u.id = i.cancelled_by_id
    WHERE i.status = 'CANCELLED' AND i.cancelled_at IS NOT NULL
      AND NOT (o.status = 'CANCELLED' AND o.cancelled_at = i.cancelled_at)`,
  // Discounts: given while the bill was being settled.
  `${INSERT}
   SELECT COALESCE(o.closed_by_id, o.created_by_id), ${ACTOR('u')}, 'order.discount', 'order', o.id,
          ${ORDER_NAME('o', 't')} || ': скидка '
            || CASE WHEN o.discount_type = 'PERCENT' THEN ${QTY('o.discount_value')} || '%' ELSE ${SUM('o.discount_value')} END
            || ' (−' || ${SUM('o.discount_amount')} || ')',
          CASE WHEN o.closed_at IS NOT NULL
               THEN GREATEST(o.created_at + interval '1 minute', o.closed_at - interval '3 minutes')
               ELSE LEAST(now(), o.created_at + interval '15 minutes') END
     FROM orders o
     LEFT JOIN dining_tables t ON t.id = o.table_id
     LEFT JOIN users u ON u.id = COALESCE(o.closed_by_id, o.created_by_id)
    WHERE o.discount_type IS NOT NULL AND o.discount_amount > 0 AND o.status <> 'MERGED'`,
  // Restored orders.
  `${INSERT}
   SELECT o.reopened_by_id, ${ACTOR('u')}, 'order.reopen', 'order', o.id,
          ${ORDER_NAME('o', 't')} || ' восстановлен. Причина: ' || COALESCE(o.reopen_reason, '—'),
          o.reopened_at
     FROM orders o
     LEFT JOIN dining_tables t ON t.id = o.table_id
     LEFT JOIN users u ON u.id = o.reopened_by_id
    WHERE o.reopened_at IS NOT NULL`,
  // Merged tables.
  `${INSERT}
   SELECT o.closed_by_id, ${ACTOR('u')}, 'order.merge', 'order', m.id,
          ${ORDER_NAME('o', 't')} || ' объединён с заказом #' || m.number,
          o.closed_at
     FROM orders o
     JOIN orders m ON m.id = o.merged_into_id
     LEFT JOIN dining_tables t ON t.id = o.table_id
     LEFT JOIN users u ON u.id = o.closed_by_id
    WHERE o.status = 'MERGED' AND o.closed_at IS NOT NULL`,
  // Shifts.
  `${INSERT}
   SELECT s.opened_by_id, ${ACTOR('u')}, 'shift.open', 'shift', s.id,
          'Смена №' || s.id || ' открыта, в кассе ' || ${SUM('s.opening_cash')},
          s.opened_at
     FROM shifts s LEFT JOIN users u ON u.id = s.opened_by_id`,
  `${INSERT}
   SELECT s.closed_by_id, ${ACTOR('u')}, 'shift.close', 'shift', s.id,
          'Смена №' || s.id || ' закрыта: выручка ' || ${SUM('COALESCE(s.revenue, 0)')} || ', в кассе ' || ${SUM('s.closing_cash')}
            || CASE WHEN s.closing_cash = s.expected_cash THEN ', без расхождения'
                    WHEN s.closing_cash > s.expected_cash THEN ', излишек ' || ${SUM('s.closing_cash - s.expected_cash')}
                    ELSE ', недостача ' || ${SUM('s.expected_cash - s.closing_cash')} END,
          s.closed_at
     FROM shifts s LEFT JOIN users u ON u.id = s.closed_by_id
    WHERE s.status = 'CLOSED' AND s.closed_at IS NOT NULL`,
  // «Расходы» (as ExpensesService words them).
  `${INSERT}
   SELECT e.created_by_id, ${ACTOR('u')}, 'expense.create', 'expense', e.id,
          CASE e.kind
            WHEN 'COMPANY' THEN CASE WHEN e.is_goods
              THEN 'Расход компании товаром на ' || ${SUM('e.amount')} || ' (смена №' || e.shift_id || '): взял(а) '
                   || COALESCE(emp.full_name, '—') || ' — '
                   || COALESCE((SELECT string_agg(g.name || ' × ' || ${QTY('g.quantity')} || ' ' || ${STOCK_UNIT('g.unit')}, ', ' ORDER BY g.id)
                                  FROM expense_items g WHERE g.expense_id = e.id), '')
                   || '. ' || COALESCE(e.comment, '')
              ELSE 'Расход компании ' || ${SUM('e.amount')} || ' (' || m.name || ', смена №' || e.shift_id || '): взял(а) '
                   || COALESCE(emp.full_name, '—') || ', ' || COALESCE(e.comment, '') END
            ELSE CASE e.kind WHEN 'STAFF' THEN 'Расход сотрудника: ' || COALESCE(emp.full_name, '—')
                             ELSE 'Расход шефа' || COALESCE(', ' || emp.full_name, '') END
                 || ' — ' || ${ORDER_NAME('o', 't')} || ' на ' || ${SUM('e.amount')}
                 || CASE WHEN e.kind = 'OWNER' THEN ' (оплачен наличными)' ELSE '' END
                 || ': ' || COALESCE((SELECT string_agg(i.name || ' × ' || ${QTY('i.quantity')}, ', ' ORDER BY i.id)
                                        FROM order_items i
                                       WHERE i.order_id = o.id
                                         AND (i.status = 'ACTIVE' OR i.cancelled_at = e.cancelled_at)), '')
                 || COALESCE('. ' || e.comment, '')
          END,
          e.created_at
     FROM expenses e
     LEFT JOIN users u ON u.id = e.created_by_id
     LEFT JOIN users emp ON emp.id = e.employee_id
     LEFT JOIN payment_methods m ON m.id = e.method_id
     LEFT JOIN orders o ON o.id = e.order_id
     LEFT JOIN dining_tables t ON t.id = o.table_id`,
  `${INSERT}
   SELECT e.cancelled_by_id, ${ACTOR('u')}, 'expense.cancel', 'expense', e.id,
          CASE e.kind WHEN 'COMPANY' THEN 'Расход компании' WHEN 'STAFF' THEN 'Расход сотрудника' ELSE 'Расход шефа' END
            || ' ' || ${SUM('e.amount')} || ' отменён ('
            || CASE WHEN e.kind = 'COMPANY' THEN COALESCE(e.comment, '') ELSE 'заказ #' || o.number END
            || COALESCE(', ' || emp.full_name, '') || '). Причина: ' || COALESCE(e.cancel_reason, '—'),
          e.cancelled_at
     FROM expenses e
     LEFT JOIN users u ON u.id = e.cancelled_by_id
     LEFT JOIN users emp ON emp.id = e.employee_id
     LEFT JOIN orders o ON o.id = e.order_id
    WHERE e.cancelled_at IS NOT NULL`,
  // Cash in / out.
  `${INSERT}
   SELECT c.created_by_id, ${ACTOR('u')}, CASE WHEN c.type = 'IN' THEN 'cash.in' ELSE 'cash.out' END, 'shift', c.shift_id,
          CASE WHEN c.type = 'IN' THEN 'Приход ' ELSE 'Расход ' END || ${SUM('c.amount')} || ' (смена №' || c.shift_id || '): ' || c.comment,
          c.created_at
     FROM cash_operations c LEFT JOIN users u ON u.id = c.created_by_id`,
  // Write-offs.
  `${INSERT}
   SELECT m.created_by_id, ${ACTOR('u')}, 'stock.write_off',
          CASE WHEN m.item_type = 'DISH' THEN 'dish' ELSE 'ingredient' END, COALESCE(m.dish_id, m.ingredient_id),
          'Списание ' || CASE WHEN m.item_type = 'DISH'
              THEN '«' || d.name || '» ' || ${QTY('m.quantity')} || ' ' || ${DISH_UNIT('d.unit')} || ' (' || CASE m.location WHEN 'SALE' THEN 'в продаже' ELSE 'на складе' END || ')'
              ELSE 'ингредиента «' || g.name || '» ' || ${QTY('m.quantity')} || ' ' || ${INGREDIENT_UNIT('g.unit')} END
            || '. Причина: ' || COALESCE(m.comment, '—'),
          m.created_at
     FROM stock_movements m
     LEFT JOIN dishes d ON d.id = m.dish_id
     LEFT JOIN ingredients g ON g.id = m.ingredient_id
     LEFT JOIN users u ON u.id = m.created_by_id
    WHERE m.type = 'WRITE_OFF' AND (d.id IS NOT NULL OR g.id IS NOT NULL)`,
  // Inventory counts.
  `${INSERT}
   SELECT m.created_by_id, ${ACTOR('u')}, 'stock.adjust',
          CASE WHEN m.item_type = 'DISH' THEN 'dish' ELSE 'ingredient' END, COALESCE(m.dish_id, m.ingredient_id),
          CASE WHEN m.item_type = 'DISH'
              THEN 'Остаток «' || d.name || '»: ' || CASE m.location WHEN 'SALE' THEN 'в продаже ' ELSE 'на складе ' END
                   || ${QTY('m.balance_after - m.quantity')} || ' → ' || ${QTY('m.balance_after')} || ' ' || ${DISH_UNIT('d.unit')}
              ELSE 'Остаток ингредиента «' || g.name || '»: ' || ${QTY('m.balance_after - m.quantity')} || ' → '
                   || ${QTY('m.balance_after')} || ' ' || ${INGREDIENT_UNIT('g.unit')} END
            || CASE WHEN m.comment IS NOT NULL AND m.comment <> 'Инвентаризация' THEN '. ' || m.comment ELSE '' END,
          m.created_at
     FROM stock_movements m
     LEFT JOIN dishes d ON d.id = m.dish_id
     LEFT JOIN ingredients g ON g.id = m.ingredient_id
     LEFT JOIN users u ON u.id = m.created_by_id
    WHERE m.type = 'ADJUSTMENT' AND (d.id IS NOT NULL OR g.id IS NOT NULL)`,
];

/**
 * The seed creates everything «now» and dates it back afterwards (and gives
 * orders their daily numbers at the very end), so the lines the services
 * wrote while seeding carry the wrong time and number. Everything the data
 * records is therefore written again from the data itself; the remaining
 * order lines get their final numbers.
 */
export async function rebuildAuditLog(ctx: Context): Promise<number> {
  await ctx.db.query(`DELETE FROM audit_events WHERE action = ANY($1)`, [
    DERIVED_AUDIT_ACTIONS,
  ]);
  for (const sql of DERIVED_SQL) await ctx.db.query(sql);
  await ctx.db.query(
    `UPDATE audit_events e
        SET summary = regexp_replace(e.summary, '^Заказ #[0-9]+', 'Заказ #' || o.number)
       FROM orders o
      WHERE e.entity_type = 'order' AND e.entity_id = o.id
        AND e.summary ~ '^Заказ #[0-9]+' AND NOT (e.action = ANY($1))`,
    [DERIVED_AUDIT_ACTIONS],
  );
  const [row] = await ctx.db.query<{ count: number }[]>(
    `SELECT COUNT(*)::int AS count FROM audit_events`,
  );
  return row.count;
}

/**
 * Setting the restaurant up (staff, roles, settings) is logged while the
 * seed runs; on a fresh database it belongs to the evening before the first
 * day, not to today.
 */
export async function redateSetupEvents(
  ctx: Context,
  startedAt: Date,
  at: Date,
): Promise<void> {
  await ctx.db.query(
    `UPDATE audit_events e
        SET created_at = $2::timestamptz + (n.rn * interval '1 minute')
       FROM (SELECT id, ROW_NUMBER() OVER (ORDER BY id) AS rn
               FROM audit_events
              WHERE created_at >= $1
                AND action IN ('user.create', 'user.update', 'user.password', 'role.create', 'role.update',
                               'settings.update', 'dish.price', 'record.delete')) n
      WHERE n.id = e.id`,
    [startedAt, at],
  );
}

interface PastOrder {
  id: number;
  number: number;
  tableName: string | null;
  waiterId: number | null;
  waiterName: string | null;
  createdAt: Date;
  closedAt: Date;
  closedById: number | null;
  closedByName: string | null;
}

/**
 * Past events the data cannot tell by itself — an order that started at a
 * table and left as takeaway, a moved table, another waiter, an unlocked
 * table, a price change. Written once (marked `demo: history`).
 */
export async function addHistoryEvents(ctx: Context): Promise<boolean> {
  if (
    await exists(
      ctx,
      `SELECT 1 FROM audit_events WHERE details->>'demo' = 'history'`,
    )
  )
    return false;
  const today = todayInTimeZone(ctx.timeZone);
  const past = (type: OrderType, limit: number) =>
    ctx.db.query<PastOrder[]>(
      `SELECT o.id, o.number, t.name AS "tableName", o.waiter_id AS "waiterId", w.full_name AS "waiterName",
              o.created_at AS "createdAt", o.closed_at AS "closedAt",
              o.closed_by_id AS "closedById", c.full_name AS "closedByName"
         FROM orders o
         LEFT JOIN dining_tables t ON t.id = o.table_id
         LEFT JOIN users w ON w.id = o.waiter_id
         LEFT JOIN users c ON c.id = o.closed_by_id
        WHERE o.status = $1 AND o.type = $2 AND o.closed_at IS NOT NULL
          -- Not business_date: a fresh seed fixes it only at the very end.
          AND (o.created_at AT TIME ZONE $5)::date < $3::date
          AND (o.created_at AT TIME ZONE $5)::date >= $3::date - 25
        ORDER BY md5(o.id::text) LIMIT $4`,
      [OrderStatus.Paid, type, today, limit, ctx.timeZone],
    );
  const [admin] = await ctx.db.query<{ id: number; name: string }[]>(
    `SELECT id, full_name AS name FROM users WHERE login = 'fayzullo'`,
  );
  const tableNames = ctx.tables.map((table) => table.name);
  const otherTable = (name: string | null) =>
    random.pick(tableNames.filter((item) => item !== name));
  const rows: {
    actorId: number | null;
    actorName: string;
    action: string;
    entityType: string | null;
    entityId: number | null;
    summary: string;
    at: Date;
  }[] = [];
  const orderName = (order: PastOrder, tableName = order.tableName) =>
    tableName
      ? `Заказ #${order.number} («${tableName}»)`
      : `Заказ #${order.number} (С собой)`;

  for (const order of await past(OrderType.Takeaway, 3)) {
    rows.push({
      actorId: order.closedById,
      actorName: order.closedByName ?? 'Система',
      action: 'order.type',
      entityType: 'order',
      entityId: order.id,
      summary: `${orderName(order, otherTable(null))}: тип «Стол» → «С собой»`,
      at: addMinutes(new Date(order.createdAt), 7),
    });
  }
  const tableOrders = await past(OrderType.Table, 8);
  for (const order of tableOrders.slice(0, 3)) {
    rows.push({
      actorId: order.closedById,
      actorName: order.closedByName ?? 'Система',
      action: 'order.move',
      entityType: 'order',
      entityId: order.id,
      summary: `${orderName(order, otherTable(order.tableName))} перенесён за «${order.tableName ?? '—'}»`,
      at: addMinutes(new Date(order.createdAt), 12),
    });
  }
  for (const order of tableOrders.slice(3, 5)) {
    const before = ctx.waiters.find((staff) => staff.id !== order.waiterId);
    if (!before || !order.waiterName) continue;
    rows.push({
      actorId: order.closedById,
      actorName: order.closedByName ?? 'Система',
      action: 'order.waiter',
      entityType: 'order',
      entityId: order.id,
      summary: `${orderName(order)}: официант ${before.name} → ${order.waiterName}`,
      at: addMinutes(new Date(order.createdAt), 20),
    });
  }
  for (const order of tableOrders.slice(5, 8)) {
    if (!order.waiterName) continue;
    rows.push({
      actorId: order.closedById,
      actorName: order.closedByName ?? 'Система',
      action: 'order.unlock',
      entityType: 'order',
      entityId: order.id,
      summary: `${orderName(order)}: снята блокировка, заказ редактировал(а) ${order.waiterName}`,
      at: addMinutes(new Date(order.closedAt), -4),
    });
  }

  if (admin) {
    const dishes = await ctx.db.query<
      { id: number; name: string; price: number }[]
    >(
      `SELECT id, name, price::float AS price FROM dishes
        WHERE is_active AND price >= 20000 ORDER BY md5(id::text) LIMIT 2`,
    );
    const sum = (value: number) =>
      `${Math.round(value)
        .toLocaleString('ru-RU')
        .replace(/\u00a0/g, ' ')} сум`;
    dishes.forEach((dish, index) => {
      rows.push({
        actorId: admin.id,
        actorName: admin.name,
        action: 'dish.price',
        entityType: 'dish',
        entityId: dish.id,
        summary: `Цена «${dish.name}»: ${sum(dish.price - (index + 1) * 3000)} → ${sum(dish.price)}`,
        at: zonedInstant(addDays(today, -12 + index), 10, 15, ctx.timeZone),
      });
    });
    rows.push({
      actorId: admin.id,
      actorName: admin.name,
      action: 'settings.update',
      entityType: 'settings',
      entityId: null,
      summary: 'Изменены настройки: шапка чека, подвал чека',
      at: zonedInstant(addDays(today, -20), 11, 5, ctx.timeZone),
    });
    const waiter = ctx.waiters[ctx.waiters.length - 1];
    if (waiter) {
      rows.push({
        actorId: admin.id,
        actorName: admin.name,
        action: 'user.password',
        entityType: 'user',
        entityId: waiter.id,
        summary: `Установлен новый пароль сотруднику ${waiter.name}`,
        at: zonedInstant(addDays(today, -9), 9, 40, ctx.timeZone),
      });
    }
    rows.push({
      actorId: admin.id,
      actorName: admin.name,
      action: 'role.update',
      entityType: 'role',
      entityId: null,
      summary: 'Роль «Официант»: добавлены: Просмотр заказа, Печать чека',
      at: zonedInstant(addDays(today, -15), 9, 20, ctx.timeZone),
    });
  }

  for (const row of rows) {
    await ctx.db.query(
      `INSERT INTO audit_events (actor_id, actor_name, action, entity_type, entity_id, summary, details, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, '{"demo":"history"}'::jsonb, $7)`,
      [
        row.actorId,
        row.actorName,
        row.action,
        row.entityType,
        row.entityId,
        row.summary,
        row.at,
      ],
    );
  }
  return rows.length > 0;
}

/**
 * The seed writes stock movements «now» and dates them back afterwards, so
 * the balance a movement remembers belongs to the order it was written in,
 * not to its time: in «История» a later line could show a balance that the
 * earlier ones do not lead to, and the last one could differ from the stock
 * itself. Every balance is therefore counted again in time order, anchored
 * on what is on stock now: balance = stock now − everything that moved after
 * it (per ingredient; per dish and place for goods of the menu). Returns how
 * many lines changed.
 */
export async function rebalanceStockHistory(ctx: Context): Promise<number> {
  const ingredients = await ctx.db.query<{ id: string }[]>(
    `UPDATE stock_movements m SET balance_after = x.balance
       FROM (SELECT m.id,
                    g.quantity - COALESCE(SUM(m.quantity) OVER (
                      PARTITION BY m.ingredient_id ORDER BY m.created_at DESC, m.id DESC
                      ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0) AS balance
               FROM stock_movements m JOIN ingredients g ON g.id = m.ingredient_id) x
      WHERE x.id = m.id AND m.balance_after <> x.balance
    RETURNING m.id`,
  );
  const dishes = await ctx.db.query<{ id: string }[]>(
    `UPDATE stock_movements m SET balance_after = x.balance
       FROM (SELECT m.id,
                    CASE m.location WHEN 'WAREHOUSE' THEN d.warehouse_qty ELSE d.sale_qty END
                    - COALESCE(SUM(m.quantity) OVER (
                      PARTITION BY m.dish_id, m.location ORDER BY m.created_at DESC, m.id DESC
                      ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0) AS balance
               FROM stock_movements m JOIN dishes d ON d.id = m.dish_id
              WHERE m.location IS NOT NULL) x
      WHERE x.id = m.id AND m.balance_after <> x.balance
    RETURNING m.id`,
  );
  return (rowsOf(ingredients) ?? 0) + (rowsOf(dishes) ?? 0);
}

/** `db.query` of an UPDATE … RETURNING resolves to `[rows, count]`. */
const rowsOf = (result: unknown): number | null =>
  Array.isArray(result) && Array.isArray(result[0])
    ? (result[0] as unknown[]).length
    : Array.isArray(result)
      ? result.length
      : null;
