import { Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { TransactionService } from '../../../database/transaction/transaction.service';
import { SyncIslandRepository } from '../repo/sync-island.repository';
import {
  type ReplicaState,
  SyncReplicaRepository,
  type Work,
} from '../repo/sync-replica.repository';
import { SYNC_PROTOCOL, SYNC_TABLE_NAMES } from '../sync.constants';
import type {
  BatchPart,
  CloneHeader,
  FeedPage,
  IslandPage,
  LocalTransaction,
  Marks,
  SnapshotHeader,
} from '../wire';
import { UpstreamUnreachable, type WorkTarget } from './api-call';
import type { LeaderClient } from './leader.client';
import { UpstreamClient } from './upstream.client';

/** A part stays below the 1 MB many proxies accept. */
const PART_BYTES = 600_000;
/**
 * Actions in one batch. Small ones, so that the server — where everybody else
 * is working — stands still for a moment and not for a minute.
 */
const BATCH_ACTIONS = 100;
/** Changes applied by one statement. */
const APPLY_CHUNK = 500;

/** The copy on this computer: taking it, following the server, sending work. */
@Injectable()
export class ReplicaService {
  private readonly logger = new Logger(ReplicaService.name);

  constructor(
    private readonly replica: SyncReplicaRepository,
    private readonly island: SyncIslandRepository,
    private readonly upstream: UpstreamClient,
    private readonly tx: TransactionService,
  ) {}

  state(): Promise<ReplicaState | null> {
    return this.replica.state();
  }

  unsent(): Promise<{ pending: number; actions: number }> {
    return this.replica.unsent();
  }

  hasLog(): Promise<boolean> {
    return this.replica.hasLog();
  }

  /**
   * Takes a full copy. One transaction: broken off, it leaves the old copy as
   * it was. Work of this computer must have been sent before.
   */
  async takeCopy(
    { deviceNo, islandSecret }: { deviceNo: number; islandSecret: string },
    options: { signal?: AbortSignal; onRows?: (rows: number) => void } = {},
  ): Promise<void> {
    const started = Date.now();
    let total = 0;
    await this.tx.runAlone(async () => {
      if (await this.replica.pending())
        throw new Error('There is work that was not sent');
      await this.replica.quietly();
      await this.replica.clear();
      let header: SnapshotHeader | null = null;
      const loader = new TableLoader(this.replica, options.onRows);
      for await (const line of this.upstream.snapshot(options.signal)) {
        if (!header) {
          header = JSON.parse(line) as SnapshotHeader;
          if (header.protocol !== SYNC_PROTOCOL)
            throw new Error(`Unknown protocol ${header.protocol}`);
        } else await loader.take(line);
      }
      if (!header) throw new UpstreamUnreachable('The copy broke off');
      total = loader.finish();
      await this.replica.saveState({
        deviceNo,
        epoch: header.epoch,
        cursor: header.cursor,
        syncedAt: new Date().toISOString(),
        islandSecret,
      });
      await this.replica.startSequences(deviceNo);
    });
    this.logger.log(
      `A new copy: ${total} rows in ${Math.round((Date.now() - started) / 100) / 10} s`,
    );
  }

  /** Writes a page of the server's changes into the copy. */
  async apply(page: FeedPage): Promise<void> {
    if (!page.changes.length) {
      await this.replica.touch(page.cursor);
      return;
    }
    await this.tx.runAlone(async () => {
      // The connection went after this page had come, and somebody has begun
      // to work here: the page is asked for again once that work is sent.
      if (await this.replica.hasLog())
        throw new UpstreamUnreachable('There is work done here');
      await this.replica.quietly();
      await this.write([page]);
    });
  }

  schemaVersion(): Promise<string> {
    return this.replica.schemaVersion();
  }

  keepIslandSecret(secret: string): Promise<void> {
    return this.replica.keepIslandSecret(secret);
  }

  /** Where the log goes on after what the other side has already. */
  knownUpTo(marks: Marks, position = '0'): Promise<string> {
    return this.replica.knownUpTo(marks, position);
  }

  /** The server has the log up to `position`: it need not be sent again. */
  confirm(position: string): Promise<void> {
    return this.replica.confirm(position);
  }

  /**
   * Sends the log after `position`, piece by piece, until at most `leave`
   * actions are left. Repeating it is safe: every action is merged once.
   */
  async send(options: {
    to: WorkTarget;
    position: string;
    leave: number;
    signal?: AbortSignal;
    onSent?: (position: string) => Promise<void>;
  }): Promise<string> {
    let { position } = options;
    while ((await this.replica.countAfter(position)) > options.leave) {
      const work = await this.replica.nextWork(position, BATCH_ACTIONS);
      if (!work) break;
      await this.sendPiece(options.to, work, options.signal);
      position = work.last;
      await options.onSent?.(position);
    }
    return position;
  }

  private async sendPiece(
    to: WorkTarget,
    work: Work,
    signal?: AbortSignal,
  ): Promise<void> {
    const { deviceNo, log } = work;
    const parts = work.parts ?? splitParts(work.transactions, work.items);
    const batchId = randomUUID();
    for (const [index, part] of parts.entries())
      await to.putPart(batchId, index, part, signal);
    const result = await to.commit(
      batchId,
      { parts: parts.length, deviceNo, log },
      signal,
    );
    const count = parts.reduce((n, part) => n + part.transactions.length, 0);
    this.logger.log(
      `Sent ${count} actions of computer ${deviceNo}${result.repeated ? ' (they were there)' : ''}, ${result.conflicts} to look at`,
    );
  }

  /**
   * The server has this computer's work: the copy goes back to where it last
   * equalled the server and follows it from there — its own work comes back
   * merged with everybody else's. One transaction, nobody writes meanwhile.
   */
  async catchUp(signal?: AbortSignal): Promise<void> {
    const state = await this.replica.state();
    if (!state) throw new Error('There is no copy');
    const pages: FeedPage[] = [];
    let cursor = state.cursor;
    for (;;) {
      const page = await this.upstream.changes(state.epoch, cursor, 0, signal);
      pages.push(page);
      cursor = page.cursor;
      if (!page.more) break;
    }
    await this.tx.runAlone(async () => {
      if (await this.replica.pending())
        throw new Error('There is work that was not sent');
      await this.replica.quietly();
      await this.replica.undoLocal();
      await this.write(pages);
    });
  }

  // ──────────────────────── together with a leader ────────────────────────

  /** Work of this computer itself that no leader has put into its log yet. */
  hasOwnWork(): Promise<boolean> {
    return this.replica.hasOwnWork();
  }

  /**
   * Makes this copy the leader's: both stand on the same state of the server,
   * so the log here goes — the leader has it up to `handed` — and the
   * leader's comes.
   */
  async adoptLog(
    leader: LeaderClient,
    handed: string,
    signal?: AbortSignal,
  ): Promise<void> {
    const pages: IslandPage[] = [];
    for (let after = '0'; ;) {
      const page = await leader.log(after, 0, signal);
      pages.push(page);
      if (!page.more) break;
      after = page.cursor;
    }
    await this.tx.runAlone(async () => {
      await this.assertHanded(handed);
      await this.replica.quietly();
      await this.replica.undoLocal();
      for (const page of pages) await this.writeLog(page);
    });
  }

  /** Takes the leader's whole copy: it stands on a newer state of the server. */
  async adoptCopy(
    leader: LeaderClient,
    handed: string,
    { deviceNo, islandSecret }: { deviceNo: number; islandSecret: string },
    signal?: AbortSignal,
  ): Promise<void> {
    await this.tx.runAlone(async () => {
      await this.assertHanded(handed);
      await this.replica.quietly();
      await this.replica.clear();
      let header: CloneHeader | null = null;
      const loader = new TableLoader(this.replica);
      for await (const line of leader.clone(signal)) {
        if (!header) {
          header = JSON.parse(line) as CloneHeader;
          if (header.protocol !== SYNC_PROTOCOL)
            throw new Error(`Unknown protocol ${header.protocol}`);
          await this.replica.saveState({
            deviceNo,
            ...header.base,
            islandSecret,
          });
        } else if (line.startsWith('log\t'))
          await this.recordLog(JSON.parse(line.slice(4)) as IslandPage);
        else await loader.take(line);
      }
      if (!header) throw new UpstreamUnreachable('The copy broke off');
      const total = loader.finish();
      await this.island.follow(header.log, header.cursor);
      await this.replica.startSequences(deviceNo);
      this.logger.log(`The copy of another computer: ${total} rows`);
    });
  }

  /** What the leader has done since. */
  async followLog(page: IslandPage): Promise<void> {
    const state = await this.replica.state();
    if (state?.leaderLog !== page.log || state.cursor !== page.base)
      throw new UpstreamUnreachable('The leader has begun anew');
    if (!page.transactions.length) return;
    await this.tx.runAlone(async () => {
      // The leader went after this page had come, and somebody has begun to
      // work here.
      if (await this.replica.hasOwnWork())
        throw new UpstreamUnreachable('There is work done here');
      await this.replica.quietly();
      await this.writeLog(page);
    });
  }

  /** Nothing may be lost that the leader does not have. */
  private async assertHanded(position: string): Promise<void> {
    if (await this.replica.countAfter(position))
      throw new Error('There is work the leader does not have');
  }

  private async writeLog(page: IslandPage): Promise<void> {
    const rows = page.transactions.flatMap(({ changes }) =>
      changes.map(({ t, k, a }) => ({ t, k, r: a })),
    );
    for (let from = 0; from < rows.length; from += APPLY_CHUNK)
      await this.replica.apply(rows.slice(from, from + APPLY_CHUNK));
    await this.recordLog(page);
  }

  private async recordLog(page: IslandPage): Promise<void> {
    await this.island.record(page.transactions);
    await this.island.follow(page.log, page.cursor);
  }

  /**
   * Compares the copy with the server. Null — they were at different commits
   * at that moment, nothing can be said.
   */
  async matches(signal?: AbortSignal): Promise<boolean | null> {
    const theirs = await this.upstream.digest(signal);
    const state = await this.replica.state();
    if (!state || state.cursor !== theirs.cursor) return null;
    return (await this.replica.digest(theirs.since)) === theirs.digest;
  }

  private async write(pages: FeedPage[]): Promise<void> {
    for (const page of pages) {
      const known = page.changes.filter(({ t }) => SYNC_TABLE_NAMES.has(t));
      for (let from = 0; from < known.length; from += APPLY_CHUNK)
        await this.replica.apply(known.slice(from, from + APPLY_CHUNK));
      await this.replica.touch(page.cursor);
    }
  }
}

/** Puts the lines of a copy into the tables and checks that all of them came. */
class TableLoader {
  private readonly loaded: Record<string, number> = {};
  private counts: Record<string, number> | null = null;
  private total = 0;

  constructor(
    private readonly replica: SyncReplicaRepository,
    private readonly onRows?: (rows: number) => void,
  ) {}

  async take(line: string): Promise<void> {
    const tab = line.indexOf('\t');
    const table = line.slice(0, tab);
    const body = line.slice(tab + 1);
    if (table === 'end') {
      this.counts = JSON.parse(body) as Record<string, number>;
      return;
    }
    // A newer server may keep tables this program does not know yet.
    const rows = SYNC_TABLE_NAMES.has(table)
      ? await this.replica.load(table, body)
      : (JSON.parse(body) as unknown[]).length;
    this.loaded[table] = (this.loaded[table] ?? 0) + rows;
    this.total += rows;
    this.onRows?.(this.total);
  }

  /** Returns how many rows there were; throws when some are missing. */
  finish(): number {
    if (!this.counts) throw new UpstreamUnreachable('The copy broke off');
    for (const [table, count] of Object.entries(this.counts))
      if (this.loaded[table] !== count)
        throw new Error(`${table}: ${this.loaded[table]} rows of ${count}`);
    return this.total;
  }
}

/** Whole actions, each part below `PART_BYTES` (one huge action is a part). */
export function splitParts(
  transactions: LocalTransaction[],
  items: string[],
  limit = PART_BYTES,
): BatchPart[] {
  const parts: BatchPart[] = [];
  let current: BatchPart = { transactions: [] };
  let size = 0;
  const add = (bytes: number, put: (part: BatchPart) => void) => {
    if (size > 0 && size + bytes > limit) {
      parts.push(current);
      current = { transactions: [] };
      size = 0;
    }
    put(current);
    size += bytes;
  };
  for (const transaction of transactions)
    add(Buffer.byteLength(JSON.stringify(transaction)), (part) =>
      part.transactions.push(transaction),
    );
  for (const item of items)
    add(Buffer.byteLength(JSON.stringify(item)), (part) =>
      (part.items ??= []).push(item),
    );
  parts.push(current);
  return parts;
}
