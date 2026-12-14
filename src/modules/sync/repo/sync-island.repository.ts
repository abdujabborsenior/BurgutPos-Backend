import { Injectable } from '@nestjs/common';
import { DataSource, type QueryRunner } from 'typeorm';
import { BaseRepository } from '../../../database/base.repository';
import { SyncDevice } from '../entities/sync-device.entity';
import type {
  CarriedWork,
  IslandPage,
  IslandTransaction,
  LocalChange,
} from '../wire';
import { atOneInstant, dumpTables, type TableRows } from './dump-tables';

/** Actions in one answer. */
const PAGE = 200;

type Ask = <T>(sql: string, parameters: unknown[]) => Promise<T[]>;

/**
 * The log of a computer as another one follows it: every action with the rows
 * before and after, and whose it was. The copy of the follower then is
 * «the server as it was, plus the same log», exactly like the leader's.
 */
@Injectable()
export class SyncIslandRepository extends BaseRepository<SyncDevice> {
  constructor(dataSource: DataSource) {
    super(dataSource, SyncDevice);
  }

  // ───────────────────────────── the leader ─────────────────────────────

  page(after: string): Promise<IslandPage> {
    return this.read((sql, parameters) => this.query(sql, parameters), after);
  }

  /** The whole copy at one instant: the tables, then the log above the server's state. */
  clone(): AsyncGenerator<
    | { kind: 'start'; cursor: string }
    | ({ kind: 'rows' } & TableRows)
    | { kind: 'log'; page: IslandPage }
  > {
    const read = this.read;
    return atOneInstant(
      this.dataSource.createQueryRunner(),
      async function* (runner: QueryRunner) {
        const ask: Ask = (sql, parameters) => runner.query(sql, parameters);
        const [{ cursor }] = await ask<{ cursor: string }>(
          `SELECT COALESCE(MAX(commit_seq), 0) AS cursor FROM sync_tx`,
          [],
        );
        yield { kind: 'start' as const, cursor };
        for await (const part of dumpTables(runner))
          yield { kind: 'rows' as const, ...part };
        for (let after = '0'; ;) {
          const page = await read(ask, after);
          if (page.transactions.length) yield { kind: 'log' as const, page };
          if (!page.more) return;
          after = page.cursor;
        }
      },
    );
  }

  private readonly read = async (
    ask: Ask,
    after: string,
  ): Promise<IslandPage> => {
    const [{ own, base }] = await ask<{ own: string; base: string }>(
      `SELECT s.log_id AS own, r.cursor AS base FROM sync_state s CROSS JOIN sync_replica r`,
      [],
    );
    const actions = await ask<{
      tx: string;
      position: string;
      seq: string;
      log: string;
      device: number;
      key: string | null;
      at: Date;
      carries: CarriedWork | null;
    }>(
      `SELECT x.id AS tx, x.commit_seq AS position, COALESCE(x.origin_seq, x.commit_seq) AS seq,
              COALESCE(x.origin_log, $3::uuid) AS log,
              COALESCE(x.device_no, r.device_no) AS device,
              x.request_key AS key, x.created_at AS at, x.carries
         FROM sync_tx x CROSS JOIN sync_replica r
        WHERE x.commit_seq > $1
        ORDER BY x.commit_seq LIMIT $2`,
      [after, PAGE, own],
    );
    const changes = await ask<LocalChange & { tx: string }>(
      `SELECT tx_id AS tx, tbl AS t, pk AS k, old::text AS b, new::text AS a
         FROM sync_log WHERE tx_id = ANY($1::bigint[]) ORDER BY id`,
      [actions.map(({ tx }) => tx)],
    );
    const byAction = new Map<string, LocalChange[]>();
    for (const { tx, ...change } of changes)
      byAction.set(tx, [...(byAction.get(tx) ?? []), change]);
    return {
      log: own,
      base,
      cursor: actions.at(-1)?.position ?? after,
      more: actions.length === PAGE,
      transactions: actions.map((action) => ({
        position: action.position,
        seq: action.seq,
        log: action.log,
        deviceNo: action.device,
        key: action.key,
        at: action.at.toISOString(),
        carries: action.carries,
        changes: byAction.get(action.tx) ?? [],
      })),
    };
  };

  // ──────────────────────────── the followers ────────────────────────────

  /**
   * Puts the leader's actions into this computer's log (their rows are
   * written by `SyncReplicaRepository.apply`). Runs without triggers.
   */
  async record(transactions: IslandTransaction[]): Promise<void> {
    for (const action of transactions)
      await this.query(
        `WITH action AS (
           INSERT INTO sync_tx
             (id, commit_seq, request_key, device_no, created_at, origin_log, origin_seq, carries)
           VALUES (nextval('sync_tx_id_seq'), nextval('sync_commit_seq'), $1, $2, $3, $4, $5, $6)
           RETURNING id
         )
         INSERT INTO sync_log (tx_id, tbl, op, pk, old, new)
         SELECT action.id, c ->> 't',
                CASE WHEN c ->> 'b' IS NULL THEN 'I' WHEN c ->> 'a' IS NULL THEN 'D' ELSE 'U' END,
                c ->> 'k', (c ->> 'b')::jsonb, (c ->> 'a')::jsonb
           FROM action, jsonb_array_elements($7::jsonb) WITH ORDINALITY AS e(c, n)
          ORDER BY n`,
        [
          action.key,
          action.deviceNo,
          action.at,
          action.log,
          action.seq,
          action.carries && JSON.stringify(action.carries),
          JSON.stringify(action.changes),
        ],
      );
  }

  /** This copy holds the leader's log up to `cursor`. */
  async follow(leaderLog: string, cursor: string): Promise<void> {
    await this.query(
      `UPDATE sync_replica SET leader_log = $1, leader_seq = $2`,
      [leaderLog, cursor],
    );
  }
}
