import { Injectable } from '@nestjs/common';
import { type Row, SyncMergeRepository } from '../repo/sync-merge.repository';
import type { Step } from './merge-session';

const USERS = 'users';

/** Columns of the working tables that point at the catalogue. */
const REFERENCES: Record<string, Record<string, string>> = {
  orders: {
    table_id: 'dining_tables',
    waiter_id: USERS,
    created_by_id: USERS,
    closed_by_id: USERS,
    cancelled_by_id: USERS,
    reopened_by_id: USERS,
  },
  order_items: {
    dish_id: 'dishes',
    created_by_id: USERS,
    cancelled_by_id: USERS,
  },
  order_prints: { printer_id: 'printers', printed_by_id: USERS },
  payments: { method_id: 'payment_methods', cashier_id: USERS },
  shifts: { opened_by_id: USERS, closed_by_id: USERS },
  cash_operations: { created_by_id: USERS },
  expenses: {
    method_id: 'payment_methods',
    employee_id: USERS,
    created_by_id: USERS,
    cancelled_by_id: USERS,
  },
  expense_items: { dish_id: 'dishes', ingredient_id: 'ingredients' },
  stock_movements: {
    dish_id: 'dishes',
    ingredient_id: 'ingredients',
    created_by_id: USERS,
  },
  stock_receipts: {
    dish_id: 'dishes',
    ingredient_id: 'ingredients',
    created_by_id: USERS,
    archived_by_id: USERS,
  },
  audit_events: { actor_id: USERS },
  login_events: { user_id: USERS },
  sessions: { user_id: USERS },
};

/** What a restored row itself leans on, and must exist first. */
const PARENTS: Record<string, Record<string, string>> = {
  dining_tables: { hall_id: 'halls' },
  dishes: { category_id: 'dish_categories', printer_id: 'printers' },
};
/** Links a restored row can do without. */
const OPTIONAL = ['created_by_id', 'role_id', 'printer_id'];

/**
 * A dish or a table may be deleted on the server while a computer without
 * the internet still sells it. Its orders must not be lost for that, so the
 * deleted record comes back from the change log — switched off, as an
 * archived one, for the history to point at.
 */
@Injectable()
export class CatalogueKeeper {
  constructor(private readonly rows: SyncMergeRepository) {}

  async restoreMissing(steps: Step[]): Promise<void> {
    const wanted = new Map<string, Set<number>>();
    for (const step of steps)
      for (const { table, after } of step.changes)
        for (const [column, target] of Object.entries(
          REFERENCES[table] ?? {},
        )) {
          const id = after?.[column];
          if (typeof id !== 'number') continue;
          const ids = wanted.get(target) ?? new Set<number>();
          wanted.set(target, ids.add(id));
        }
    for (const [table, ids] of wanted)
      for (const id of await this.rows.missing(table, [...ids]))
        await this.restore(table, id);
  }

  private async restore(table: string, id: number): Promise<void> {
    const row = await this.rows.deleted(table, id);
    // Unknown to the log: the action that needs it is reported on its own.
    if (!row) return;
    for (const [column, target] of Object.entries(PARENTS[table] ?? {})) {
      const parent = row[column];
      if (typeof parent !== 'number') continue;
      if ((await this.rows.missing(target, [parent])).length)
        await this.restore(target, parent);
    }
    const restored: Row = { ...row, is_active: false };
    for (const column of OPTIONAL)
      if (column in restored) restored[column] = null;
    if (table === 'printers') restored.is_default = false;
    // Its name may have been given to a new record meanwhile.
    if (table === 'dining_tables')
      // i18n-ignore — stored data, like the name itself
      restored.name = `${String(row.name)} (удалён)`;
    if (table === USERS) restored.login = `${String(row.login)}~${id}`;
    await this.rows.insert(table, restored);
  }
}
