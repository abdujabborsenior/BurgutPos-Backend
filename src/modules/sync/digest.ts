import { SYNC_TABLES, type SyncTable } from './sync.constants';

/** `to_jsonb(t)` as the change log writes it: without the table's local columns. */
export const rowJson = (table: SyncTable): string =>
  table.local?.length
    ? `(to_jsonb(t) - '{${table.local.join(',')}}'::text[])`
    : 'to_jsonb(t)';

/** Compared whole: small, and everything else leans on them. */
const WHOLE = [
  'roles',
  'users',
  'app_settings',
  'payment_methods',
  'printers',
  'halls',
  'dining_tables',
  'dish_categories',
  'ingredients',
  'dishes',
  'dish_ingredients',
  'shifts',
];
/** Compared for the last days: what changes every minute. */
const RECENT = ['orders', 'order_items', 'payments', 'expenses'];

/**
 * A sum over the rows both sides must hold alike; `$1` is the first moment of
 * the compared days. The server and the computer run the same statement (in
 * UTC, so times read the same); different answers at the same commit mean the
 * copy is wrong and has to be taken again.
 */
export function digestSql(): string {
  const part = (name: string, recent: boolean): string => {
    const table = SYNC_TABLES.find((item) => item.name === name);
    if (!table) throw new Error(`Unknown table ${name}`);
    // updated_at may be moved by a change the log leaves out on purpose.
    return `SELECT '${name}' AS t, COUNT(*)::text || ':' || COALESCE(SUM(
              ('x' || substr(md5((${rowJson(table)} - 'updated_at')::text), 1, 12))::bit(48)::bigint
            ), 0)::text AS s FROM "${name}" t${recent ? ' WHERE created_at >= $1::timestamptz' : ''}`;
  };
  const parts = [
    ...WHOLE.map((name) => part(name, false)),
    ...RECENT.map((name) => part(name, true)),
  ];
  return `SELECT string_agg(t || '=' || s, ';' ORDER BY t) FROM (${parts.join(' UNION ALL ')}) parts`;
}
