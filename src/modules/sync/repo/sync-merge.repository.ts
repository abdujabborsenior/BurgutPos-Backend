import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { BaseRepository } from '../../../database/base.repository';
import { SyncDevice } from '../entities/sync-device.entity';
import { SYNC_TABLE_NAMES } from '../sync.constants';
import type { CarriedWork } from '../wire';

/** A table row as JSON, with the database's own column names. */
/** A row an action made. */
export interface CreatedRow {
  table: string;
  id: string;
}

export type Row = Record<string, unknown>;

/**
 * Rows by table name, for the merge of offline work: it deals with rows as
 * they were logged, not with entities. Sums (numeric(14,2)/(14,3)) have at
 * most 14 digits, so they pass through JavaScript numbers unchanged.
 */
@Injectable()
export class SyncMergeRepository extends BaseRepository<SyncDevice> {
  private readonly columns = new Map<string, Set<string>>();

  constructor(dataSource: DataSource) {
    super(dataSource, SyncDevice);
  }

  // ───────────────────────────── Batches ─────────────────────────────

  async savePart(
    deviceNo: number,
    batchId: string,
    part: number,
    body: string,
  ): Promise<void> {
    await this.query(
      `INSERT INTO sync_batch_parts (device_no, batch_id, part, body) VALUES ($1, $2, $3, $4)
       ON CONFLICT (device_no, batch_id, part) DO UPDATE SET body = excluded.body`,
      [deviceNo, batchId, part, body],
    );
  }

  async parts(deviceNo: number, batchId: string): Promise<string[]> {
    const rows = await this.query<{ body: string }>(
      `SELECT body FROM sync_batch_parts WHERE device_no = $1 AND batch_id = $2 ORDER BY part`,
      [deviceNo, batchId],
    );
    return rows.map((row) => row.body);
  }

  /** The batch is in: its parts (and forgotten ones) are not needed any more. */
  async forgetParts(deviceNo: number): Promise<void> {
    await this.query(`DELETE FROM sync_batch_parts WHERE device_no = $1`, [
      deviceNo,
    ]);
  }

  /**
   * On a computer: what this transaction merges goes to the server as it was
   * done, not as it was merged here.
   */
  async carry(work: CarriedWork): Promise<void> {
    await this.query(
      `UPDATE sync_tx SET carries = $1
        WHERE id = current_setting('sync.tx')::bigint`,
      [JSON.stringify(work)],
    );
  }

  /** The changes of this transaction come from the computer (see the migration). */
  async actAs(deviceNo: number): Promise<void> {
    await this.query(`SELECT set_config('sync.device_no', $1, true)`, [
      String(deviceNo),
    ]);
  }

  async savepoint(): Promise<void> {
    await this.query(`SAVEPOINT sync_step`);
  }

  async release(): Promise<void> {
    await this.query(`RELEASE SAVEPOINT sync_step`);
  }

  async rollback(): Promise<void> {
    await this.query(`ROLLBACK TO SAVEPOINT sync_step`);
    await this.query(`RELEASE SAVEPOINT sync_step`);
  }

  // ─────────────────────────────── Rows ───────────────────────────────

  private async columnsOf(table: string): Promise<Set<string>> {
    let known = this.columns.get(table);
    if (!known) {
      if (!SYNC_TABLE_NAMES.has(table))
        throw new Error(`"${table}" is not a table of the copy`);
      const rows = await this.query<{ name: string }>(
        `SELECT attname AS name FROM pg_attribute
          WHERE attrelid = format('public.%I', $1::text)::regclass
            AND attnum > 0 AND NOT attisdropped AND attgenerated = ''`,
        [table],
      );
      known = new Set(rows.map((row) => row.name));
      this.columns.set(table, known);
    }
    return known;
  }

  /** The row locked until the merge ends; null — there is none. */
  async lock(table: string, id: number | string): Promise<Row | null> {
    await this.columnsOf(table);
    const [row] = await this.query<{ r: Row }>(
      `SELECT to_jsonb(t) AS r FROM "${table}" t WHERE id = $1 FOR UPDATE`,
      [id],
    );
    return row?.r ?? null;
  }

  /** A row with this id cannot be here yet: the block is the computer's own. */
  async insert(table: string, row: Row): Promise<void> {
    const known = await this.columnsOf(table);
    const names = Object.keys(row).filter((name) => known.has(name));
    const list = names.map((name) => `"${name}"`).join(', ');
    const inserted = await this.query(
      `INSERT INTO "${table}" (${list})
       SELECT ${list} FROM jsonb_populate_record(NULL::"${table}", $1::jsonb)
       ON CONFLICT (id) DO NOTHING RETURNING id`,
      [JSON.stringify(row)],
    );
    if (!inserted.length)
      throw new Error(`${table} ${String(row.id)} exists already`);
  }

  async patch(table: string, id: number | string, patch: Row): Promise<void> {
    const known = await this.columnsOf(table);
    const names = Object.keys(patch).filter((name) => known.has(name));
    if (!names.length) return;
    await this.query(
      `UPDATE "${table}" t SET ${names.map((name) => `"${name}" = p."${name}"`).join(', ')}
         FROM jsonb_populate_record(NULL::"${table}", $2::jsonb) p WHERE t.id = $1`,
      [id, JSON.stringify(patch)],
    );
  }

  async missing(table: string, ids: number[]): Promise<number[]> {
    await this.columnsOf(table);
    const rows = await this.query<{ id: number }>(
      `SELECT wanted.id FROM unnest($1::int[]) AS wanted(id)
        WHERE NOT EXISTS (SELECT 1 FROM "${table}" t WHERE t.id = wanted.id)`,
      [ids],
    );
    return rows.map((row) => row.id);
  }

  /** The row as it was when somebody deleted it. */
  async deleted(table: string, id: number): Promise<Row | null> {
    const [row] = await this.query<{ old: Row }>(
      `SELECT old FROM sync_log WHERE op = 'D' AND tbl = $1 AND pk = $2 ORDER BY id DESC LIMIT 1`,
      [table, String(id)],
    );
    return row?.old ?? null;
  }

  // ───────────────────────── The same action twice ─────────────────────────

  /**
   * What actions with these keys have already created here, in order — done
   * here, or brought from a computer other than `exceptDevice`.
   */
  async createdBy(
    keys: string[],
    exceptDevice: number,
  ): Promise<Map<string, CreatedRow[]>> {
    const rows = await this.query<{
      key: string;
      tbl: string | null;
      pk: string | null;
    }>(
      `SELECT x.request_key AS key, l.tbl, l.pk
         FROM sync_tx x LEFT JOIN sync_log l ON l.tx_id = x.id AND l.op = 'I'
        WHERE x.request_key = ANY($1) AND x.device_no IS DISTINCT FROM $2
        ORDER BY x.commit_seq, l.id`,
      [keys, exceptDevice],
    );
    const brought = await this.query<{ key: string; created: CreatedRow[] }>(
      `SELECT id AS key, created FROM sync_actions WHERE id = ANY($1) AND device_no <> $2`,
      [keys, exceptDevice],
    );
    const byKey = new Map<string, CreatedRow[]>();
    for (const row of rows) {
      const created = byKey.get(row.key) ?? [];
      if (row.tbl && row.pk) created.push({ table: row.tbl, id: row.pk });
      byKey.set(row.key, created);
    }
    for (const { key, created } of brought)
      if (!byKey.has(key)) byKey.set(key, created);
    return byKey;
  }

  /** The actions of a computer that are here now, by their keys. */
  async remember(
    deviceNo: number,
    actions: { key: string; created: CreatedRow[] }[],
  ): Promise<void> {
    if (!actions.length) return;
    await this.query(
      `INSERT INTO sync_actions (id, device_no, created)
       SELECT a.key, $1, a.created FROM jsonb_to_recordset($2::jsonb) AS a(key text, created jsonb)
       ON CONFLICT (id) DO UPDATE SET created = sync_actions.created || excluded.created
        WHERE sync_actions.device_no = excluded.device_no`,
      [deviceNo, JSON.stringify(actions)],
    );
  }

  // ───────────────────────────── Orders ─────────────────────────────

  activeItems(orderId: number): Promise<Row[]> {
    return this.rows(
      `SELECT to_jsonb(i) AS r FROM order_items i WHERE order_id = $1 AND status = 'ACTIVE' ORDER BY id`,
      [orderId],
    );
  }

  async moveItems(ids: number[], orderId: number): Promise<void> {
    await this.query(
      `UPDATE order_items SET order_id = $2 WHERE id = ANY($1::int[])`,
      [ids, orderId],
    );
  }

  /** Another open order at the table (the one the board shows first). */
  async openOrderAt(
    tableId: number,
    exceptId: number,
  ): Promise<{ id: number; number: number } | null> {
    const [row] = await this.query<{ id: number; number: number }>(
      `SELECT id, number FROM orders
        WHERE table_id = $1 AND status = 'OPEN' AND id <> $2 ORDER BY parallel, id LIMIT 1`,
      [tableId, exceptId],
    );
    return row ?? null;
  }

  /** The order made for dishes that came after this one was closed: the open one, or the last. */
  async lateOrderOf(orderId: number): Promise<Row | null> {
    const [row] = await this.rows(
      `SELECT to_jsonb(o) AS r FROM orders o WHERE late_of_id = $1
        ORDER BY status = 'OPEN' DESC, created_at DESC LIMIT 1`,
      [orderId],
    );
    return row ?? null;
  }

  async tableName(tableId: number): Promise<string> {
    const [row] = await this.query<{ name: string }>(
      `SELECT name FROM dining_tables WHERE id = $1`,
      [tableId],
    );
    return row?.name ?? '';
  }

  async userName(userId: number): Promise<string> {
    const [row] = await this.query<{ name: string }>(
      `SELECT full_name AS name FROM users WHERE id = $1`,
      [userId],
    );
    return row?.name ?? '';
  }

  async methodName(methodId: number): Promise<string> {
    const [row] = await this.query<{ name: string }>(
      `SELECT name FROM payment_methods WHERE id = $1`,
      [methodId],
    );
    return row?.name ?? '';
  }

  // ─────────────────────────── Shifts, salary ───────────────────────────

  async openShift(): Promise<Row | null> {
    const [row] = await this.rows(
      `SELECT to_jsonb(s) AS r FROM shifts s WHERE status = 'OPEN' FOR UPDATE`,
      [],
    );
    return row ?? null;
  }

  /** Another live payout to the employee that shares days with this one. */
  async overlappingSalary(
    employeeId: number,
    from: string,
    to: string,
    exceptId: number,
  ): Promise<Row | null> {
    const [row] = await this.rows(
      `SELECT to_jsonb(e) AS r FROM expenses e
        WHERE kind::text = 'SALARY' AND cancelled_at IS NULL AND employee_id = $1
          AND id <> $4 AND period_from <= $3::date AND period_to >= $2::date
        LIMIT 1`,
      [employeeId, from, to, exceptId],
    );
    return row ?? null;
  }

  // ───────────────────────────── Stock ─────────────────────────────

  /**
   * Writes a movement made on the computer and moves the balance by it — by
   * the difference, never to the computer's own balance: the same goods may
   * have been sold here meanwhile.
   */
  async addMovement(row: Row): Promise<void> {
    await this.insert('stock_movements', row);
    const isDish = row.item_type === 'DISH';
    const column = isDish
      ? row.location === 'WAREHOUSE'
        ? 'warehouse_qty'
        : 'sale_qty'
      : 'quantity';
    await this.query(
      `WITH moved AS (
         UPDATE "${isDish ? 'dishes' : 'ingredients'}" SET "${column}" = "${column}" + $2::numeric
          WHERE id = $1 RETURNING "${column}" AS balance
       )
       UPDATE stock_movements SET balance_after = moved.balance FROM moved WHERE stock_movements.id = $3`,
      [isDish ? row.dish_id : row.ingredient_id, row.quantity, row.id],
    );
  }

  private async rows(sql: string, parameters: unknown[]): Promise<Row[]> {
    const rows = await this.query<{ r: Row }>(sql, parameters);
    return rows.map((row) => row.r);
  }
}
