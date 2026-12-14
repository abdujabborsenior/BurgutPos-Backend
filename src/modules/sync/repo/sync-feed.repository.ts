import { Injectable } from '@nestjs/common';
import { DataSource, type QueryRunner } from 'typeorm';
import { BaseRepository } from '../../../database/base.repository';
import { SyncDevice } from '../entities/sync-device.entity';
import { digestSql } from '../digest';
import type { FeedChange } from '../wire';
import { atOneInstant, dumpTables, type TableRows } from './dump-tables';

/** The server's change log and full copies of the tables. */
@Injectable()
export class SyncFeedRepository extends BaseRepository<SyncDevice> {
  constructor(dataSource: DataSource) {
    super(dataSource, SyncDevice);
  }

  async state(): Promise<{ epoch: string; prunedSeq: string }> {
    const [row] = await this.query<{ epoch: string; pruned_seq: string }>(
      `SELECT epoch, pruned_seq FROM sync_state`,
    );
    return { epoch: row.epoch, prunedSeq: row.pruned_seq };
  }

  async schemaVersion(): Promise<string> {
    const [row] = await this.query<{ name: string }>(
      `SELECT name FROM migrations ORDER BY timestamp DESC LIMIT 1`,
    );
    return row?.name ?? '';
  }

  /** The newest commit in the log. Everything up to it is visible. */
  async lastCommit(): Promise<string> {
    const [row] = await this.query<{ last: string }>(
      `SELECT COALESCE(MAX(commit_seq), 0) AS last FROM sync_tx`,
    );
    return row.last;
  }

  /** Whole transactions after `cursor`, oldest first, at most `limit` of them. */
  async after(
    cursor: string,
    limit: number,
  ): Promise<{ cursor: string; changes: FeedChange[]; more: boolean }> {
    const [bound] = await this.query<{ last: string | null; n: number }>(
      `SELECT MAX(commit_seq) AS last, COUNT(*)::int AS n
         FROM (SELECT commit_seq FROM sync_tx
                WHERE commit_seq > $1 ORDER BY commit_seq LIMIT $2) page`,
      [cursor, limit],
    );
    if (bound.last === null) return { cursor, changes: [], more: false };
    const changes = await this.query<FeedChange>(
      `SELECT l.tbl AS t, l.pk AS k, l.new::text AS r
         FROM sync_tx x JOIN sync_log l ON l.tx_id = x.id
        WHERE x.commit_seq > $1 AND x.commit_seq <= $2
        ORDER BY x.commit_seq, l.id`,
      [cursor, bound.last],
    );
    return { cursor: bound.last, changes, more: bound.n === limit };
  }

  /**
   * Every table at one instant, as lines `table\t[row, row, …]`. The commit
   * numbers appear strictly in order, so the newest one this transaction sees
   * is exactly where the copy stands.
   */
  snapshot(): AsyncGenerator<
    | { kind: 'start'; epoch: string; cursor: string }
    | ({ kind: 'rows' } & TableRows)
  > {
    return atOneInstant(this.dataSource.createQueryRunner(), start);
    async function* start(runner: QueryRunner) {
      const [at] = (await runner.query(
        `SELECT (SELECT epoch FROM sync_state) AS epoch,
                (SELECT COALESCE(MAX(commit_seq), 0) FROM sync_tx) AS cursor`,
      )) as { epoch: string; cursor: string }[];
      yield { kind: 'start' as const, ...at };
      for await (const part of dumpTables(runner))
        yield { kind: 'rows' as const, ...part };
    }
  }

  /**
   * A short sum over what both sides must hold alike (see digest.ts), with the
   * commit it stands for: one statement, one instant.
   */
  async digest(): Promise<{ cursor: string; since: string; digest: string }> {
    const since = new Date(Date.now() - 3 * 86_400_000).toISOString();
    return this.dataSource.transaction(async (manager) => {
      await manager.query(`SET LOCAL TimeZone = 'UTC'`);
      const rows: { cursor: string; digest: string }[] = await manager.query(
        `SELECT (SELECT COALESCE(MAX(commit_seq), 0) FROM sync_tx)::text AS cursor,
                (${digestSql()}) AS digest`,
        [since],
      );
      return { since, ...rows[0] };
    });
  }

  /** Forgets log entries older than `days`; remembers how far. */
  async prune(days: number): Promise<number> {
    const [row] = await this.query<{ removed: number }>(
      `WITH gone AS (
         DELETE FROM sync_tx
          WHERE commit_seq IS NOT NULL AND created_at < now() - make_interval(days => $1)
         RETURNING commit_seq
       ), mark AS (
         UPDATE sync_state
            SET pruned_seq = GREATEST(pruned_seq, (SELECT COALESCE(MAX(commit_seq), 0) FROM gone))
       )
       SELECT COUNT(*)::int AS removed FROM gone`,
      [days],
    );
    return row?.removed ?? 0;
  }
}
