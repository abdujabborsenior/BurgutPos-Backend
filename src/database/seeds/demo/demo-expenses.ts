import { ExpenseKind } from '../../../common/constants/enums';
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
  return created.length;
}
