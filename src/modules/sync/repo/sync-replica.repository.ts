import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { deviceIdBase } from '../../../common/utils/device-ids';
import { BaseRepository } from '../../../database/base.repository';
import { digestSql } from '../digest';
import { SyncDevice } from '../entities/sync-device.entity';
import {
  SINGLE_ROW_TABLES,
  SYNC_TABLE_NAMES,
  SYNC_TABLES,
  UNNUMBERED_TABLES,
} from '../sync.constants';
import type {
  BatchOrigin,
  BatchPart,
  CarriedWork,
  FeedChange,
  LocalTransaction,
  Marks,
} from '../wire';

export interface ReplicaState {
  deviceNo: number;
  epoch: string;
  cursor: string;
  snapshotAt: Date;
  syncedAt: Date;
  /**
   * The server has the log up to here. The log is taken back only when the
   * copy catches up with the server, so for a while it holds actions that
   * need not be sent.
   */
  mergedSeq: string;
  /** The restaurant's computers know each other by it. */
  islandSecret: string;
  /** The log of the computer this one works together with, and how far it is here. */
  leaderLog: string | null;
  leaderSeq: string;
}

/** The next piece of the log to send: actions of one computer. */
export interface Work extends BatchOrigin {
  /** The last action in this log. */
  last: string;
  parts: BatchPart[] | null;
  transactions: LocalTransaction[];
  items: string[];
}

/**
 * The copy on a desktop computer: taking it, following the server, and
 * taking back what was written here once the server has it.
 *
 * All writes run with `session_replication_role = replica`: the rows come
 * from the server, where every rule has been checked already, so triggers,
 * foreign keys and — above all — the change log stay out of it. The setting
 * needs the superuser, which the program's own database has.
 */
@Injectable()
export class SyncReplicaRepository extends BaseRepository<SyncDevice> {
  constructor(dataSource: DataSource) {
    super(dataSource, SyncDevice);
  }

  async state(): Promise<ReplicaState | null> {
    const [row] = await this.query<{
      device_no: number;
      epoch: string;
      cursor: string;
      snapshot_at: Date;
      synced_at: Date;
      merged_seq: string;
      island_secret: string;
      leader_log: string | null;
      leader_seq: string;
    }>(`SELECT * FROM sync_replica`);
    return row
      ? {
          deviceNo: row.device_no,
          epoch: row.epoch,
          cursor: row.cursor,
          snapshotAt: row.snapshot_at,
          syncedAt: row.synced_at,
          mergedSeq: row.merged_seq,
          islandSecret: row.island_secret,
          leaderLog: row.leader_log,
          leaderSeq: row.leader_seq,
        }
      : null;
  }

  async schemaVersion(): Promise<string> {
    const [row] = await this.query<{ name: string }>(
      `SELECT name FROM migrations ORDER BY timestamp DESC LIMIT 1`,
    );
    return row?.name ?? '';
  }

  /** Rows coming from the server: no triggers, no log. Until the transaction ends. */
  async quietly(): Promise<void> {
    await this.query(`SET LOCAL session_replication_role = 'replica'`);
  }

  // ───────────────────────────── A new copy ─────────────────────────────

  async clear(): Promise<void> {
    const names = [
      ...SYNC_TABLES.map((table) => table.name),
      'table_drafts',
      'order_counters',
      'sync_log',
      'sync_tx',
      'sync_replica',
    ];
    await this.query(
      `TRUNCATE ${names.map((name) => `"${name}"`).join(', ')} CASCADE`,
    );
  }

  /** Returns how many rows there were. */
  async load(table: string, rows: string): Promise<number> {
    this.assertTable(table);
    const columns = await this.query<{ name: string }>(
      `SELECT attname AS name FROM pg_attribute
        WHERE attrelid = format('public.%I', $1::text)::regclass
          AND attnum > 0 AND NOT attisdropped AND attgenerated = ''
          AND ($2::jsonb -> 0) ? attname
        ORDER BY attnum`,
      [table, rows],
    );
    const list = columns.map((column) => `"${column.name}"`).join(', ');
    const [row] = await this.query<{ n: number }>(
      `WITH added AS (
         INSERT INTO "${table}" (${list})
         SELECT ${list} FROM jsonb_populate_recordset(NULL::"${table}", $1::jsonb)
         RETURNING 1
       ) SELECT COUNT(*)::int AS n FROM added`,
      [rows],
    );
    return row.n;
  }

  /**
   * From now on rows created here get ids of this computer's own block —
   * never one it has given before: the server may know it under another name.
   */
  async startSequences(deviceNo: number): Promise<void> {
    const base = deviceIdBase(deviceNo);
    const next = deviceIdBase(deviceNo + 1);
    for (const { name } of SYNC_TABLES) {
      if (UNNUMBERED_TABLES.has(name) || SINGLE_ROW_TABLES.has(name)) continue;
      await this.query(
        `WITH given AS (
           SELECT MAX(id)::bigint AS id FROM "${name}" WHERE id > $1 AND id < $2
           UNION ALL
           SELECT pg_sequence_last_value(pg_get_serial_sequence('"${name}"', 'id')::regclass)
           UNION ALL
           SELECT split_part(id, ':', 2)::bigint FROM sync_renames WHERE id LIKE '${name}:%'
         )
         SELECT setval(
           pg_get_serial_sequence('"${name}"', 'id'),
           (SELECT COALESCE(MAX(id), $1) FROM given WHERE id > $1 AND id < $2)
         )`,
        [base, next],
      );
    }
  }

  async saveState(state: {
    deviceNo: number;
    epoch: string;
    cursor: string;
    syncedAt: string;
    islandSecret: string;
  }): Promise<void> {
    await this.query(
      `INSERT INTO sync_replica
         (device_no, epoch, cursor, snapshot_at, synced_at, island_secret)
       VALUES ($1, $2, $3, now(), $4, $5)`,
      [
        state.deviceNo,
        state.epoch,
        state.cursor,
        state.syncedAt,
        state.islandSecret,
      ],
    );
  }

  async keepIslandSecret(secret: string): Promise<void> {
    await this.query(
      `UPDATE sync_replica SET island_secret = $1 WHERE island_secret <> $1`,
      [secret],
    );
  }

  // ───────────────────────── Following the server ─────────────────────────

  /** Writes the rows as they are, in the order of the log. */
  async apply(changes: FeedChange[]): Promise<void> {
    for (const change of changes) this.assertTable(change.t);
    // sync_put returns nothing: the count only makes Postgres run it for
    // every element, in order.
    await this.query(
      `SELECT COUNT(sync_put(e.c ->> 't', 'id', e.c ->> 'k', (e.c ->> 'r')::jsonb)::text)
         FROM jsonb_array_elements($1::jsonb) WITH ORDINALITY AS e(c, n)`,
      [JSON.stringify(changes)],
    );
  }

  /** The copy equals the server at this commit, as of now. */
  async touch(cursor: string): Promise<void> {
    await this.query(`UPDATE sync_replica SET cursor = $1, synced_at = now()`, [
      cursor,
    ]);
  }

  digest(since: string): Promise<string> {
    return this.dataSource.transaction(async (manager) => {
      await manager.query(`SET LOCAL TimeZone = 'UTC'`);
      const rows: { digest: string }[] = await manager.query(
        `SELECT (${digestSql()}) AS digest`,
        [since],
      );
      return rows[0].digest;
    });
  }

  // ──────────────────────── This computer's own work ────────────────────────

  /** What was done here and is not on the server yet. */
  async pending(): Promise<number> {
    const [row] = await this.query<{ n: number }>(
      `SELECT COUNT(*)::int AS n FROM sync_tx
        WHERE commit_seq > COALESCE((SELECT merged_seq FROM sync_replica), 0)`,
    );
    return row.n;
  }

  /**
   * `pending`, and how much of it people did: a sign-in kept on this computer
   * has to reach the server too, but nobody is told about it.
   */
  async unsent(): Promise<{ pending: number; actions: number }> {
    const [row] = await this.query<{ pending: number; actions: number }>(
      `SELECT COUNT(*)::int AS pending,
              COUNT(*) FILTER (WHERE EXISTS (
                SELECT 1 FROM sync_log l
                 WHERE l.tx_id = t.id
                   AND l.tbl NOT IN ('sessions', 'login_events', 'users')
              ))::int AS actions
         FROM sync_tx t
        WHERE commit_seq > COALESCE((SELECT merged_seq FROM sync_replica), 0)`,
    );
    return row;
  }

  async hasLog(): Promise<boolean> {
    const [row] = await this.query<{ any: boolean }>(
      `SELECT EXISTS (SELECT 1 FROM sync_tx) AS any`,
    );
    return row.any;
  }

  /** Work done on this computer itself, or merged here from others. */
  async hasOwnWork(): Promise<boolean> {
    const [row] = await this.query<{ any: boolean }>(
      `SELECT EXISTS (SELECT 1 FROM sync_tx WHERE origin_log IS NULL) AS any`,
    );
    return row.any;
  }

  async countAfter(position: string): Promise<number> {
    const [row] = await this.query<{ n: number }>(
      `SELECT COUNT(*)::int AS n FROM sync_tx WHERE commit_seq > $1`,
      [position],
    );
    return row.n;
  }

  /** Where the log goes on after what the other side (its `marks`) already has. */
  async knownUpTo(marks: Marks, position: string): Promise<string> {
    const [row] = await this.query<{ seq: string }>(
      `WITH marks AS (
         SELECT key::uuid AS log, value::bigint AS seq FROM jsonb_each_text($1::jsonb)
       ), rest AS (
         SELECT x.commit_seq,
                COALESCE(m.seq, 0) >= COALESCE((x.carries ->> 'seq')::bigint, x.origin_seq, x.commit_seq) AS known
           FROM sync_tx x CROSS JOIN sync_state s
           LEFT JOIN marks m ON m.log = COALESCE((x.carries ->> 'log')::uuid, x.origin_log, s.log_id)
          WHERE x.commit_seq > $2
       )
       SELECT COALESCE(MAX(commit_seq), $2::bigint)::text AS seq FROM rest
        WHERE commit_seq < COALESCE((SELECT MIN(commit_seq) FROM rest WHERE NOT known), 9223372036854775807)`,
      [JSON.stringify(marks), position],
    );
    return row.seq;
  }

  /** The server has the log up to `position`. */
  async confirm(position: string): Promise<void> {
    await this.query(
      `UPDATE sync_replica SET merged_seq = GREATEST(merged_seq, $1)`,
      [position],
    );
  }

  /**
   * The next piece after `position`: at most `limit` actions, all of one
   * computer. What was merged here from another one goes as it was done there.
   */
  async nextWork(position: string, limit: number): Promise<Work | null> {
    const [first] = await this.query<{
      seq: string;
      log: string;
      own: string;
      device: number;
      carries: CarriedWork | null;
    }>(
      `SELECT x.commit_seq AS seq, COALESCE(x.origin_log, s.log_id) AS log, s.log_id AS own,
              COALESCE(x.device_no, r.device_no) AS device, x.carries
         FROM sync_tx x CROSS JOIN sync_state s CROSS JOIN sync_replica r
        WHERE x.commit_seq > $1 ORDER BY x.commit_seq LIMIT 1`,
      [position],
    );
    if (!first) return null;
    if (first.carries) {
      const { deviceNo, log, parts } = first.carries;
      return {
        deviceNo,
        log,
        parts,
        last: first.seq,
        transactions: [],
        items: [],
      };
    }
    const [{ last }] = await this.query<{ last: string }>(
      `WITH border AS (
         SELECT COALESCE(MIN(commit_seq), 9223372036854775807) AS seq FROM sync_tx
          WHERE commit_seq > $1 AND (carries IS NOT NULL OR COALESCE(origin_log, $2::uuid) <> $3::uuid)
       )
       SELECT MAX(commit_seq) AS last FROM (
         SELECT commit_seq FROM sync_tx
          WHERE commit_seq > $1 AND commit_seq < (SELECT seq FROM border)
          ORDER BY commit_seq LIMIT $4) page`,
      [position, first.own, first.log, limit],
    );
    return {
      deviceNo: first.device,
      log: first.log,
      last,
      parts: null,
      transactions: await this.transactions(position, last),
      items: await this.linesKnown(position, last),
    };
  }

  /** The actions of the log after `from` up to `to`, in the order they were done. */
  private async transactions(
    from: string,
    to: string,
  ): Promise<LocalTransaction[]> {
    const rows = await this.query<{
      tx: string;
      seq: string;
      key: string | null;
      at: Date;
      t: string;
      k: string;
      b: string | null;
      a: string | null;
    }>(
      `SELECT x.id AS tx, COALESCE(x.origin_seq, x.commit_seq) AS seq,
              x.request_key AS key, x.created_at AS at,
              l.tbl AS t, l.pk AS k, l.old::text AS b, l.new::text AS a
         FROM sync_tx x JOIN sync_log l ON l.tx_id = x.id
        WHERE x.commit_seq > $1 AND x.commit_seq <= $2
        ORDER BY x.commit_seq, l.id`,
      [from, to],
    );
    const transactions: LocalTransaction[] = [];
    let current = '';
    for (const { tx, seq, key, at, ...change } of rows) {
      if (tx !== current) {
        current = tx;
        transactions.push({ seq, key, at: at.toISOString(), changes: [] });
      }
      transactions[transactions.length - 1].changes.push(change);
    }
    return transactions;
  }

  /**
   * The lines of every order touched between `from` and `to`, as this
   * computer had them at `to` (people may have gone on since).
   */
  private async linesKnown(from: string, to: string): Promise<string[]> {
    const rows = await this.query<{ r: string }>(
      `WITH log AS (
         SELECT l.id, l.tbl, l.pk, l.old, l.new,
                x.commit_seq <= $2 AS within, x.commit_seq > $1 AS fresh
           FROM sync_tx x JOIN sync_log l ON l.tx_id = x.id
          WHERE l.tbl IN ('orders', 'order_items')
       ), touched AS (
         SELECT DISTINCT pk::int AS id FROM log WHERE tbl = 'orders' AND within AND fresh
       ), written AS (
         SELECT DISTINCT ON (pk) pk, new AS r FROM log
          WHERE tbl = 'order_items' AND within ORDER BY pk, id DESC
       ), later AS (
         SELECT DISTINCT ON (pk) pk, old AS r FROM log
          WHERE tbl = 'order_items' AND NOT within
            AND pk NOT IN (SELECT pk FROM written) ORDER BY pk, id
       ), known AS (
         SELECT r FROM written
         UNION ALL SELECT r FROM later
         UNION ALL
         SELECT to_jsonb(i) FROM order_items i
          WHERE i.order_id IN (SELECT id FROM touched)
            AND i.id::text NOT IN (SELECT pk FROM written UNION ALL SELECT pk FROM later)
       )
       SELECT r::text AS r FROM known
        WHERE r IS NOT NULL AND (r ->> 'order_id')::int IN (SELECT id FROM touched)`,
      [from, to],
    );
    return rows.map((row) => row.r);
  }

  /** Takes back everything since the copy last equalled the server; returns how many rows. */
  async undoLocal(): Promise<number> {
    const [row] = await this.query<{ undone: number }>(
      `SELECT sync_undo_local() AS undone`,
    );
    await this.query(
      `UPDATE sync_replica SET merged_seq = 0, leader_log = NULL, leader_seq = 0`,
    );
    return row.undone;
  }

  private assertTable(name: string): void {
    if (!SYNC_TABLE_NAMES.has(name))
      throw new Error(`"${name}" is not a table of the copy`);
  }
}
