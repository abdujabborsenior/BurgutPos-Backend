/**
 * The language the server and the desktop computers speak. Raised only when
 * an old program can no longer understand the server: additive changes (a new
 * column, a new field) keep the number, because both sides ignore what they
 * do not know.
 */
export const SYNC_PROTOCOL = 1;

/**
 * Every table the copies hold. Left out on purpose: `order_counters` (each
 * computer counts its own orders) and `table_drafts` (a live screen's
 * heartbeat).
 *
 * `recent` — append-only journals nobody needs years of offline: a new copy
 * takes the last days only.
 */
export interface SyncTable {
  name: string;
  recent?: true;
  /** Kept out of the log by the triggers, and out of a copy. */
  local?: readonly string[];
}

export const SYNC_TABLES: readonly SyncTable[] = [
  { name: 'roles' },
  { name: 'users' },
  { name: 'app_settings' },
  { name: 'payment_methods' },
  { name: 'printers' },
  { name: 'halls' },
  { name: 'dining_tables' },
  { name: 'dish_categories' },
  { name: 'ingredients' },
  { name: 'dishes' },
  { name: 'dish_ingredients' },
  { name: 'sessions' },
  { name: 'shifts' },
  { name: 'cash_operations' },
  { name: 'orders', local: ['locked_by_id', 'locked_at'] },
  { name: 'order_items' },
  { name: 'payments' },
  { name: 'order_prints', recent: true },
  { name: 'stock_receipts' },
  { name: 'stock_movements', recent: true },
  { name: 'expenses' },
  { name: 'expense_items' },
  { name: 'login_events', recent: true },
  { name: 'audit_events', recent: true },
  { name: 'sync_marks' },
  { name: 'sync_renames' },
  { name: 'sync_actions' },
];

export const SYNC_TABLE_NAMES: ReadonlySet<string> = new Set(
  SYNC_TABLES.map((table) => table.name),
);

/** Tables whose key is not a number: no id block, no sequence. */
export const UNNUMBERED_TABLES: ReadonlySet<string> = new Set([
  'sessions',
  'sync_marks',
  'sync_renames',
  'sync_actions',
]);
/** Tables whose only row has a fixed id. */
export const SINGLE_ROW_TABLES: ReadonlySet<string> = new Set(['app_settings']);

/** How much of the `recent` journals a new copy takes. */
export const RECENT_DAYS = 60;

/** How long the server keeps its change log for computers that are away. */
export const LOG_DAYS = 21;

/**
 * How long a row made on a computer is remembered under its first id, and an
 * action under its key. Longer than any work without the internet that still
 * can be merged.
 */
export const RENAME_DAYS = 60;

/** Request headers. */
export const REQUEST_KEY_HEADER = 'x-request-key';
export const DEVICE_HEADER = 'x-sync-device';
/** Response header: everything up to this number is what the caller has seen. */
export const COMMIT_HEADER = 'x-sync-seq';
