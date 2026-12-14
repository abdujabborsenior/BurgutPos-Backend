import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { BaseRepository } from '../../../database/base.repository';
import { SyncDevice } from '../entities/sync-device.entity';
import { RENAME_DAYS } from '../sync.constants';
import type { BatchOrigin, Marks } from '../wire';

/** A row made on a computer that lives here under another id. */
export interface Rename {
  /** `table:id on the computer`. */
  id: string;
  target: string;
}

/** Whose work is here, and how far. */
@Injectable()
export class SyncMarksRepository extends BaseRepository<SyncDevice> {
  constructor(dataSource: DataSource) {
    super(dataSource, SyncDevice);
  }

  /** The name of this database's own log, and what its computers know each other by. */
  async identity(): Promise<{ logId: string; islandSecret: string }> {
    const [row] = await this.query<{ log_id: string; island_secret: string }>(
      `SELECT log_id, island_secret FROM sync_state`,
    );
    return { logId: row.log_id, islandSecret: row.island_secret };
  }

  /** A computer was removed: it must not be let in under the old secret. */
  async changeIslandSecret(): Promise<void> {
    await this.query(
      `UPDATE sync_state SET island_secret = gen_random_uuid()::text || gen_random_uuid()::text`,
    );
  }

  /**
   * How far every log is here. On the server — what has been merged; a
   * computer also holds its own log, and the others' that came over the
   * restaurant's network.
   */
  async all(): Promise<Marks> {
    const rows = await this.query<{ log: string; seq: string }>(
      `SELECT log, MAX(seq)::text AS seq FROM (
         SELECT id AS log, seq FROM sync_marks
         UNION ALL
         SELECT log_id, (SELECT COALESCE(MAX(commit_seq), 0) FROM sync_tx) FROM sync_state
         UNION ALL
         SELECT origin_log, MAX(origin_seq) FROM sync_tx
          WHERE origin_log IS NOT NULL GROUP BY origin_log
         UNION ALL
         SELECT (carries ->> 'log')::uuid, MAX((carries ->> 'seq')::bigint) FROM sync_tx
          WHERE carries IS NOT NULL GROUP BY 1
       ) held GROUP BY log`,
    );
    return Object.fromEntries(rows.map(({ log, seq }) => [log, seq]));
  }

  async advance({ log, deviceNo }: BatchOrigin, seq: string): Promise<void> {
    await this.query(
      `INSERT INTO sync_marks (id, device_no, seq) VALUES ($1, $2, $3)
       ON CONFLICT (id) DO UPDATE
         SET seq = GREATEST(sync_marks.seq, excluded.seq), updated_at = now()`,
      [log, deviceNo, seq],
    );
  }

  renames(): Promise<Rename[]> {
    return this.query<Rename>(
      `SELECT id, target FROM sync_renames
        WHERE created_at > now() - make_interval(days => $1)`,
      [RENAME_DAYS],
    );
  }

  async saveRenames(renames: Rename[]): Promise<void> {
    if (!renames.length) return;
    await this.query(
      `INSERT INTO sync_renames (id, target)
       SELECT r.id, r.target FROM jsonb_to_recordset($1::jsonb) AS r(id text, target text)
       ON CONFLICT (id) DO UPDATE SET target = excluded.target, created_at = now()`,
      [JSON.stringify(renames)],
    );
  }

  async forgetOldRenames(): Promise<void> {
    for (const table of ['sync_renames', 'sync_actions'])
      await this.query(
        `DELETE FROM ${table} WHERE created_at <= now() - make_interval(days => $1)`,
        [RENAME_DAYS],
      );
  }
}
