import {
  ExpenseKind,
  StockItemType,
  StockLocation,
} from '../../../common/constants/enums';
import { Random } from './random';
import type { Context, Staff } from './demo.seed';

const random = new Random(20261205);

/** What staff and the boss usually eat: dish names from the demo menu. */
const STAFF_MEALS: [string, number][][] = [
  [
    ['Чойхона оши', 1],
    ['Кўк чой', 1],
    ['Нон', 1],
    ['Свежий салат', 1],
  ],
  [
    ['Мастава', 1],
    ['Нон', 1],
    ['Қора чой', 1],
  ],
  [
    ['Шўрва', 1],
    ['Нон', 1],
    ['Кўк чой', 1],
  ],
  [
    ['Лағмон', 1],
    ['Қора чой', 1],
  ],
  [
    ['Чойхона оши', 1],
    ['Кўк чой', 1],
  ],
];
const OWNER_MEALS: [string, number][][] = [
  [
    ['Қозон кабоб', 1],
    ['Грек салати', 1],
    ['Нон', 2],
    ['Лимонли чой', 1],
  ],
  [
    ['Тўй оши', 2],
    ['Свежий салат', 1],
    ['Кўк чой', 2],
    ['Нон', 2],
  ],
];
const CASH_PURPOSES: [string, number][] = [
  ['Овощи и зелень на базаре', 180000],
  ['Хлеб у поставщика', 120000],
  ['Хозтовары: моющее средство, губки', 85000],
  ['Такси для доставки продуктов', 40000],
  ['Лёд и вода', 60000],
];
const CARD_PURPOSES: [string, number][] = [
  ['Оплата за интернет', 250000],
  ['Газ за месяц', 900000],
  ['Мясо у поставщика', 1200000],
];

function lines(ctx: Context, meal: [string, number][]) {
  return meal
    .map(([name, quantity]) => {
      const dish = ctx.dishes.find((item) => item.name === name);
      return dish ? { dishId: dish.id, quantity } : null;
    })
    .filter(
      (line): line is { dishId: number; quantity: number } => line !== null,
    );
}

/**
 * The expenses of one working day, booked through the real service (stock,
 * orders, the boss's cash sale and its withdrawal — every invariant holds)
 * and then dated `at(minute)` like the rest of the seed. Needs the open shift.
 */
export async function addExpenses(
  ctx: Context,
  cashier: Staff,
  at: (minute: number) => Date,
  options: { full?: boolean } = {},
): Promise<number> {
  const { expenses } = ctx.services;
  const created: { id: number; orderId: number | null; when: Date }[] = [];
  const book = async (
    minute: number,
    run: () => Promise<{ id: number; order: { id: number } | null }>,
  ) => {
    try {
      const row = await run();
      created.push({
        id: row.id,
        orderId: row.order?.id ?? null,
        when: at(minute),
      });
    } catch (error) {
      // Not enough cash in the drawer, a dish out of stock… — skipped.
      process.stdout.write(
        `[demo] расход пропущен: ${error instanceof Error ? error.message : String(error)}\n`,
      );
    }
  };
  const cashMethod = ctx.methods.find((method) => method.type === 'CASH');
  const cardMethod = ctx.methods.find((method) => method.type === 'CARD');

  // Расход компании: money for the market in the morning, a bill by card now and then.
  if (cashMethod && (options.full || random.chance(0.8))) {
    const [purpose, amount] = random.pick(CASH_PURPOSES);
    await book(random.int(11 * 60, 13 * 60), () =>
      expenses.createCompany(
        {
          amount,
          methodId: cashMethod.id,
          employeeId: cashier.id,
          comment: purpose,
        },
        cashier.actor,
      ),
    );
  }
  if (cardMethod && (options.full || random.chance(0.25))) {
    const [purpose, amount] = random.pick(CARD_PURPOSES);
    await book(random.int(14 * 60, 16 * 60), () =>
      expenses.createCompany(
        {
          amount,
          methodId: cardMethod.id,
          employeeId: cashier.id,
          comment: purpose,
        },
        cashier.actor,
      ),
    );
  }

  // Расход компании товаром: something taken from the stock now and then.
  let goods = 0;
  if (options.full || random.chance(0.3)) {
    const minute = random.int(13 * 60, 15 * 60);
    if (await addGoodsExpense(ctx, cashier, at(minute))) goods += 1;
  }

  // Расход сотрудника: lunch for two or three of the staff.
  const pool = [...ctx.waiters];
  const eaters: Staff[] = [];
  for (
    let left = options.full ? 3 : random.int(1, 3);
    left > 0 && pool.length;
    left -= 1
  ) {
    eaters.push(pool.splice(random.int(0, pool.length - 1), 1)[0]);
  }
  for (const waiter of eaters) {
    const items = lines(ctx, random.pick(STAFF_MEALS));
    if (!items.length) continue;
    await book(random.int(15 * 60, 16 * 60 + 30), async () => {
      const result = await expenses.createMeal(
        {
          kind: ExpenseKind.Staff,
          employeeId: waiter.id,
          items,
          comment: 'Обед',
        },
        cashier.actor,
      );
      return result.expense;
    });
  }

  // Расход шефа: the owner dines in a few times a week.
  if (options.full || random.chance(0.35)) {
    const [boss] = await ctx.db.query<{ id: number }[]>(
      `SELECT u.id FROM users u JOIN roles r ON r.id = u.role_id
        WHERE r.name = 'Владелец' AND u.is_active ORDER BY u.id LIMIT 1`,
    );
    const items = lines(ctx, random.pick(OWNER_MEALS));
    if (items.length) {
      await book(random.int(19 * 60, 21 * 60), async () => {
        const result = await expenses.createMeal(
          {
            kind: ExpenseKind.Owner,
            employeeId: boss?.id,
            items,
            comment: 'Ужин',
          },
          ctx.owner,
        );
        return result.expense;
      });
    }
  }

  for (const row of created) {
    await ctx.db.query(`UPDATE expenses SET created_at = $2 WHERE id = $1`, [
      row.id,
      row.when,
    ]);
    if (row.orderId === null) continue;
    await ctx.db.query(
      `UPDATE orders SET created_at = $2::timestamptz - interval '2 minutes', updated_at = $2,
              closed_at = CASE WHEN closed_at IS NULL THEN NULL ELSE $2::timestamptz END
        WHERE id = $1`,
      [row.orderId, row.when],
    );
    await ctx.db.query(
      `UPDATE order_items SET created_at = $2::timestamptz - interval '2 minutes' WHERE order_id = $1`,
      [row.orderId, row.when],
    );
    await ctx.db.query(
      `UPDATE payments SET created_at = $2 WHERE order_id = $1`,
      [row.orderId, row.when],
    );
    await ctx.db.query(
      `UPDATE stock_movements SET created_at = $2::timestamptz - interval '2 minutes' WHERE order_id = $1`,
      [row.orderId, row.when],
    );
  }
  return created.length + goods;
}

const MEAL_LABELS = {
  STAFF: 'Расход сотрудника',
  OWNER: 'Расход шефа',
} as const;

const round2 = (value: number) => Math.round(value * 100) / 100;
const round3 = (value: number) => Math.round(value * 1000) / 1000;

/**
 * «Расходы» for the shifts closed before the feature existed (databases
 * seeded earlier — local or on the server). The services need an open
 * shift, so the rows are written directly, keeping every figure that was
 * already settled consistent:
 *  - cash taken out lowers the shift's expected AND counted cash by the same
 *    amount — the difference found at closing stays what it was;
 *  - the boss's cash sale and its withdrawal cancel out in the drawer; the
 *    shift's revenue snapshot grows by the sale;
 *  - a meal takes the ingredients of its recipes like a sale: a SALE
 *    movement at that moment, later balances and the stock move down by it.
 * Idempotent: only shifts without a single expense are filled.
 */
export async function backfillExpenseHistory(ctx: Context): Promise<boolean> {
  const shifts = await ctx.db.query<
    {
      id: number;
      openedAt: Date;
      closedAt: Date;
      cashierId: number;
      expected: string;
      counted: string;
    }[]
  >(
    `SELECT s.id, s.opened_at AS "openedAt", s.closed_at AS "closedAt",
            s.opened_by_id AS "cashierId", s.expected_cash AS expected, s.closing_cash AS counted
       FROM shifts s
      WHERE s.status = 'CLOSED' AND s.closed_at IS NOT NULL
        AND s.expected_cash IS NOT NULL AND s.closing_cash IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM expenses e WHERE e.shift_id = s.id)
      ORDER BY s.id`,
  );
  if (!shifts.length || !ctx.waiters.length) return false;

  const cashMethod = ctx.methods.find((method) => method.type === 'CASH');
  const cardMethod = ctx.methods.find((method) => method.type === 'CARD');
  const [boss] = await ctx.db.query<{ id: number; name: string }[]>(
    `SELECT u.id, u.full_name AS name FROM users u JOIN roles r ON r.id = u.role_id
      WHERE r.name = 'Владелец' AND u.is_active ORDER BY u.id LIMIT 1`,
  );
  const names = new Set(
    [...STAFF_MEALS, ...OWNER_MEALS].flat().map(([name]) => name),
  );
  const ids = ctx.dishes
    .filter((dish) => names.has(dish.name))
    .map((dish) => dish.id);
  const dishes = await ctx.services.dishes.findForOrdering(ids);
  const costs = await ctx.services.dishes.unitCosts(dishes.values());
  const recipe = await ctx.db.query<
    { dish_id: number; ingredient_id: number; quantity: string }[]
  >(
    `SELECT dish_id, ingredient_id, quantity FROM dish_ingredients WHERE dish_id = ANY($1::int[])`,
    [ids],
  );
  const byName = new Map([...dishes.values()].map((dish) => [dish.name, dish]));

  for (const shift of shifts) {
    const start = new Date(shift.openedAt).getTime();
    const span = new Date(shift.closedAt).getTime() - start;
    // A moment of the shift: 0 — its opening, 1 — its closing.
    const at = (from: number, to: number) =>
      new Date(start + span * (from + random.next() * (to - from)));
    let expected = Number(shift.expected);
    let counted = Number(shift.counted);

    await ctx.db.transaction(async (db) => {
      const expense = (row: {
        kind: string;
        amount: number;
        methodId: number | null;
        employeeId: number | null;
        orderId: number | null;
        comment: string | null;
        when: Date;
      }) =>
        db.query(
          `INSERT INTO expenses (kind, shift_id, amount, method_id, employee_id, order_id, comment, created_by_id, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [
            row.kind,
            shift.id,
            row.amount,
            row.methodId,
            row.employeeId,
            row.orderId,
            row.comment,
            shift.cashierId,
            row.when,
          ],
        );

      // Расход компании: the market money in cash, sometimes a bill by card.
      if (cashMethod && random.chance(0.8)) {
        const [purpose, amount] = random.pick(CASH_PURPOSES);
        if (expected >= amount && counted >= amount) {
          const takers = [
            shift.cashierId,
            ...ctx.cashiers.map((staff) => staff.id),
          ];
          await expense({
            kind: 'COMPANY',
            amount,
            methodId: cashMethod.id,
            employeeId: random.pick(takers),
            orderId: null,
            comment: purpose,
            when: at(0.1, 0.35),
          });
          expected = round2(expected - amount);
          counted = round2(counted - amount);
        }
      }
      if (cardMethod && random.chance(0.25)) {
        const [purpose, amount] = random.pick(CARD_PURPOSES);
        await expense({
          kind: 'COMPANY',
          amount,
          methodId: cardMethod.id,
          employeeId: shift.cashierId,
          orderId: null,
          comment: purpose,
          when: at(0.3, 0.6),
        });
      }

      const meal = async (
        kind: 'STAFF' | 'OWNER',
        employee: { id: number; name: string } | null,
        picked: [string, number][],
        comment: string,
        when: Date,
      ) => {
        const lines = picked
          .map(([name, quantity]) => ({ dish: byName.get(name), quantity }))
          .filter(
            (
              line,
            ): line is {
              dish: NonNullable<typeof line.dish>;
              quantity: number;
            } => Boolean(line.dish && !line.dish.trackStock),
          );
        if (!lines.length) return;
        const total = round2(
          lines.reduce((sum, line) => sum + line.dish.price * line.quantity, 0),
        );
        const opened = new Date(when.getTime() - 3 * 60_000);
        const [order] = await db.query<{ id: number }[]>(
          `INSERT INTO orders (business_date, number, type, status, created_by_id, shift_id, comment,
                               subtotal, total, paid_amount, received_amount, closed_by_id, closed_at,
                               created_at, updated_at)
           VALUES (($1::timestamptz AT TIME ZONE $2)::date,
                   (SELECT COALESCE(MAX(number), 0) + 1 FROM orders
                     WHERE business_date = ($1::timestamptz AT TIME ZONE $2)::date),
                   'HALL', $3, $4, $5, $6, $7, $7, $8, $8, $4, $9, $1, $9)
           RETURNING id`,
          [
            opened,
            ctx.timeZone,
            kind === 'STAFF' ? 'EXPENSE' : 'PAID',
            shift.cashierId,
            shift.id,
            `${MEAL_LABELS[kind]}${employee ? `: ${employee.name}` : ''}. ${comment}`,
            total,
            kind === 'STAFF' ? 0 : total,
            when,
          ],
        );
        for (const { dish, quantity } of lines) {
          await db.query(
            `INSERT INTO order_items (order_id, dish_id, name, category_id, category_name, printer_id, printer_name,
                                      unit, price, cost_price, quantity, total, status, created_by_id, created_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 'ACTIVE', $13, $14)`,
            [
              order.id,
              dish.id,
              dish.name,
              dish.categoryId,
              dish.category.name,
              dish.printerId,
              dish.printer?.name ?? null,
              dish.unit,
              dish.price,
              costs.get(dish.id) ?? dish.costPrice,
              quantity,
              round2(dish.price * quantity),
              shift.cashierId,
              opened,
            ],
          );
        }
        // The ingredients of the recipes, as a sale takes them.
        const needs = new Map<number, number>();
        for (const line of recipe) {
          const ordered = lines.find((item) => item.dish.id === line.dish_id);
          if (!ordered) continue;
          needs.set(
            line.ingredient_id,
            (needs.get(line.ingredient_id) ?? 0) +
              Number(line.quantity) * ordered.quantity,
          );
        }
        for (const [ingredientId, raw] of [...needs.entries()].sort(
          ([a], [b]) => a - b,
        )) {
          const quantity = round3(raw);
          if (quantity <= 0) continue;
          const [before] = await db.query<{ balance: string }[]>(
            `SELECT balance_after AS balance FROM stock_movements
              WHERE ingredient_id = $1 AND created_at <= $2 ORDER BY created_at DESC, id DESC LIMIT 1`,
            [ingredientId, opened],
          );
          await db.query(
            `UPDATE stock_movements SET balance_after = balance_after - $3
              WHERE ingredient_id = $1 AND created_at > $2`,
            [ingredientId, opened, quantity],
          );
          await db.query(
            `INSERT INTO stock_movements (item_type, ingredient_id, type, quantity, balance_after, order_id, created_by_id, created_at)
             VALUES ('INGREDIENT', $1, 'SALE', $2, $3, $4, $5, $6)`,
            [
              ingredientId,
              -quantity,
              round3(Number(before?.balance ?? 0) - quantity),
              order.id,
              shift.cashierId,
              opened,
            ],
          );
          await db.query(
            `UPDATE ingredients SET quantity = quantity - $2 WHERE id = $1`,
            [ingredientId, quantity],
          );
        }
        if (kind === 'OWNER' && cashMethod) {
          // Booked as a cash sale, the same cash taken out: the drawer is unchanged.
          await db.query(
            `INSERT INTO payments (order_id, method_id, amount, is_reversal, shift_id, cashier_id, created_at)
             VALUES ($1, $2, $3, false, $4, $5, $6)`,
            [order.id, cashMethod.id, total, shift.id, shift.cashierId, when],
          );
          await db.query(
            `UPDATE shifts SET revenue = revenue + $2 WHERE id = $1`,
            [shift.id, total],
          );
        }
        await expense({
          kind,
          amount: total,
          methodId: kind === 'OWNER' ? (cashMethod?.id ?? null) : null,
          employeeId: employee?.id ?? null,
          orderId: order.id,
          comment,
          when,
        });
      };

      // Расход сотрудника: lunch for one to three of the staff.
      const pool = [...ctx.waiters];
      for (let left = random.int(1, 3); left > 0 && pool.length; left -= 1) {
        const waiter = pool.splice(random.int(0, pool.length - 1), 1)[0];
        await meal(
          'STAFF',
          { id: waiter.id, name: waiter.name },
          random.pick(STAFF_MEALS),
          'Обед',
          at(0.4, 0.55),
        );
      }
      // Расход шефа: the owner dines in a few times a week.
      if (cashMethod && random.chance(0.35)) {
        await meal(
          'OWNER',
          boss ?? null,
          random.pick(OWNER_MEALS),
          'Ужин',
          at(0.7, 0.85),
        );
      }

      await db.query(
        `UPDATE shifts SET expected_cash = $2, closing_cash = $3 WHERE id = $1`,
        [shift.id, expected, counted],
      );
    });
  }
  return true;
}

/** What is taken from the stock as «Расход компании» товаром, and what for. */
const GOODS_TAKES: { purpose: string; items: [string, number][] }[] = [
  {
    purpose: 'Банкет на выезде',
    items: [
      ['Мол гўшти', 3],
      ['Гуруч (лазер)', 5],
      ['Пахта ёғи', 1],
    ],
  },
  {
    purpose: 'Угощение гостям компании',
    items: [
      ['Қўй гўшти', 2],
      ['Пиёз', 2],
    ],
  },
  {
    purpose: 'Передано во второй филиал',
    items: [
      ['Шакар', 2],
      ['Ун', 5],
    ],
  },
  {
    purpose: 'Дегустация нового блюда',
    items: [
      ['Мол гўшти', 1],
      ['Сабзи', 2],
      ['Тухум', 10],
    ],
  },
];
const GOODS_DRINKS = ['Coca-Cola 1.5л', 'Bliss 1л', 'Borjomi SHISHALI 0.5L'];

/**
 * «Расход компании» товаром booked through the service (stock taken at
 * cost) and dated `when`; today and the days the seed simulates.
 */
export async function addGoodsExpense(
  ctx: Context,
  cashier: Staff,
  when: Date,
): Promise<boolean> {
  const take = random.pick(GOODS_TAKES);
  const [ingredients, drinks] = await Promise.all([
    ctx.db.query<{ id: number; name: string }[]>(
      `SELECT id, name FROM ingredients WHERE is_active AND name = ANY($1::text[])`,
      [take.items.map(([name]) => name)],
    ),
    ctx.db.query<{ id: number; name: string }[]>(
      `SELECT id, name FROM dishes
        WHERE is_active AND track_stock AND sale_qty >= 6 AND name = ANY($1::text[])`,
      [GOODS_DRINKS],
    ),
  ]);
  const items = take.items
    .map(([name, quantity]) => {
      const ingredient = ingredients.find((row) => row.name === name);
      return ingredient
        ? {
            itemType: StockItemType.Ingredient,
            itemId: ingredient.id,
            quantity,
          }
        : null;
    })
    .filter((line) => line !== null);
  if (drinks.length && random.chance(0.6)) {
    items.push({
      itemType: StockItemType.Dish,
      itemId: random.pick(drinks).id,
      location: StockLocation.Sale,
      quantity: random.int(2, 6),
    } as (typeof items)[number]);
  }
  if (!items.length) return false;
  try {
    const expense = await ctx.services.expenses.createCompanyGoods(
      { employeeId: cashier.id, comment: take.purpose, items },
      cashier.actor,
    );
    await ctx.db.query(`UPDATE expenses SET created_at = $2 WHERE id = $1`, [
      expense.id,
      when,
    ]);
    await ctx.db.query(
      `UPDATE stock_movements SET created_at = $2 WHERE comment LIKE $1`,
      [`Расход компании №${expense.id}:%`, when],
    );
    return true;
  } catch (error) {
    process.stdout.write(
      `[demo] расход товаром пропущен: ${error instanceof Error ? error.message : String(error)}\n`,
    );
    return false;
  }
}

/**
 * Goods taken in the past, once for a database that had expenses before
 * goods existed: an ingredient-only take on about a third of the closed
 * shifts, written like the meals of `backfillExpenseHistory` — a movement
 * at that moment, later balances and the stock moved down by it. The drawer
 * is not touched.
 */
export async function backfillGoodsHistory(ctx: Context): Promise<boolean> {
  const [{ found }] = await ctx.db.query<{ found: boolean }[]>(
    `SELECT EXISTS (SELECT 1 FROM expenses e JOIN shifts s ON s.id = e.shift_id
                     WHERE e.is_goods AND s.status = 'CLOSED') AS found`,
  );
  if (found) return false;
  const shifts = await ctx.db.query<
    {
      id: number;
      openedAt: Date;
      closedAt: Date;
      cashierId: number;
      cashierName: string;
    }[]
  >(
    `SELECT s.id, s.opened_at AS "openedAt", s.closed_at AS "closedAt",
            s.opened_by_id AS "cashierId", u.full_name AS "cashierName"
       FROM shifts s JOIN users u ON u.id = s.opened_by_id
      WHERE s.status = 'CLOSED' AND s.closed_at IS NOT NULL ORDER BY s.id`,
  );
  const ingredients = await ctx.db.query<
    { id: number; name: string; unit: string; cost: string }[]
  >(
    `SELECT id, name, unit::text AS unit, cost_price AS cost FROM ingredients
      WHERE is_active AND name = ANY($1::text[])`,
    [
      [
        ...new Set(
          GOODS_TAKES.flatMap((take) => take.items.map(([name]) => name)),
        ),
      ],
    ],
  );
  let added = false;
  for (const shift of shifts) {
    if (!random.chance(0.3)) continue;
    const take = random.pick(GOODS_TAKES);
    const lines = take.items
      .map(([name, quantity]) => ({
        ingredient: ingredients.find((row) => row.name === name),
        quantity,
      }))
      .filter(
        (
          line,
        ): line is {
          ingredient: (typeof ingredients)[number];
          quantity: number;
        } => line.ingredient !== undefined,
      );
    if (!lines.length) continue;
    const start = new Date(shift.openedAt).getTime();
    const span = new Date(shift.closedAt).getTime() - start;
    const when = new Date(start + span * (0.2 + random.next() * 0.3));
    await ctx.db.transaction(async (db) => {
      const total = round2(
        lines.reduce(
          (sum, line) => sum + Number(line.ingredient.cost) * line.quantity,
          0,
        ),
      );
      const [expense] = await db.query<{ id: number }[]>(
        `INSERT INTO expenses (kind, shift_id, amount, is_goods, method_id, employee_id, order_id, comment, created_by_id, created_at)
         VALUES ('COMPANY', $1, $2, true, NULL, $3, NULL, $4, $3, $5) RETURNING id`,
        [shift.id, total, shift.cashierId, take.purpose, when],
      );
      for (const { ingredient, quantity } of lines) {
        await db.query(
          `INSERT INTO expense_items (expense_id, item_type, ingredient_id, name, unit, quantity, unit_cost, total)
           VALUES ($1, 'INGREDIENT', $2, $3, $4, $5, $6, $7)`,
          [
            expense.id,
            ingredient.id,
            ingredient.name,
            ingredient.unit,
            quantity,
            ingredient.cost,
            round2(Number(ingredient.cost) * quantity),
          ],
        );
        const [before] = await db.query<{ balance: string }[]>(
          `SELECT balance_after AS balance FROM stock_movements
            WHERE ingredient_id = $1 AND created_at <= $2 ORDER BY created_at DESC, id DESC LIMIT 1`,
          [ingredient.id, when],
        );
        await db.query(
          `UPDATE stock_movements SET balance_after = balance_after - $3
            WHERE ingredient_id = $1 AND created_at > $2`,
          [ingredient.id, when, quantity],
        );
        await db.query(
          `INSERT INTO stock_movements (item_type, ingredient_id, type, quantity, balance_after, created_by_id, comment, created_at)
           VALUES ('INGREDIENT', $1, 'EXPENSE', $2, $3, $4, $5, $6)`,
          [
            ingredient.id,
            -quantity,
            round3(Number(before?.balance ?? 0) - quantity),
            shift.cashierId,
            `Расход компании №${expense.id}: ${shift.cashierName} — ${take.purpose}`,
            when,
          ],
        );
        await db.query(
          `UPDATE ingredients SET quantity = quantity - $2 WHERE id = $1`,
          [ingredient.id, quantity],
        );
      }
    });
    added = true;
  }
  return added;
}
