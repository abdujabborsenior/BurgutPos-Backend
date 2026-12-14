import {
  type BeforeApplicationShutdown,
  ConflictException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron } from '@nestjs/schedule';
import type { SyncConfig } from '../../../config/configuration';
import { TransactionService } from '../../../database/transaction/transaction.service';
import { SyncFeedRepository } from '../repo/sync-feed.repository';
import { SyncMarksRepository } from '../repo/sync-marks.repository';
import { LOG_DAYS, SYNC_PROTOCOL } from '../sync.constants';
import type { DeviceHello, FeedPage, SnapshotHeader } from '../wire';

/** Transactions in one answer. */
const PAGE = 400;
/** A waiting computer looks again this often (a commit of this process wakes it at once). */
const POLL_MS = 400;

/** The server's side of keeping the copies up to date. */
@Injectable()
export class SyncFeedService implements BeforeApplicationShutdown {
  private readonly logger = new Logger(SyncFeedService.name);
  private readonly waiting = new Set<() => void>();
  private closing = false;

  constructor(
    private readonly feed: SyncFeedRepository,
    private readonly marks: SyncMarksRepository,
    private readonly tx: TransactionService,
    private readonly config: ConfigService,
  ) {}

  /** A restart does not wait for the questions that wait for news. */
  beforeApplicationShutdown(): void {
    this.closing = true;
    for (const wake of [...this.waiting]) wake();
  }

  async hello(deviceNo: number): Promise<DeviceHello> {
    return {
      protocol: SYNC_PROTOCOL,
      schema: await this.feed.schemaVersion(),
      deviceNo,
      epoch: (await this.feed.state()).epoch,
      serverTime: new Date().toISOString(),
      marks: await this.marks.all(),
      islandSecret: (await this.marks.identity()).islandSecret,
    };
  }

  lastCommit(): Promise<string> {
    return this.feed.lastCommit();
  }

  /**
   * What changed after `cursor`. Nothing yet — the answer waits up to
   * `waitMs` for the next change, so a copy is behind by one network trip.
   */
  async changes(
    epoch: string,
    cursor: string,
    waitMs: number,
    cancelled: () => boolean,
  ): Promise<FeedPage> {
    const until = Date.now() + waitMs;
    for (;;) {
      const state = await this.feed.state();
      const last = await this.feed.lastCommit();
      if (
        state.epoch !== epoch ||
        BigInt(cursor) < BigInt(state.prunedSeq) ||
        // The server came back from an older backup.
        BigInt(cursor) > BigInt(last)
      )
        throw new ConflictException({
          message: 'A new copy is needed',
          code: 'SNAPSHOT_REQUIRED',
        });
      const page = await this.feed.after(cursor, PAGE);
      if (
        page.changes.length ||
        page.more ||
        Date.now() >= until ||
        cancelled()
      )
        return { epoch, ...page, serverTime: new Date().toISOString() };
      cursor = page.cursor;
      await this.nextCommit(Math.min(POLL_MS, until - Date.now()));
      // The database may be gone already: nothing more is asked of it.
      if (this.closing)
        return { epoch, ...page, serverTime: new Date().toISOString() };
    }
  }

  /** Resolves at the next commit of this process, or after `ms`. */
  private nextCommit(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        this.waiting.delete(done);
        off();
        resolve();
      };
      const off = this.tx.onCommit(done);
      this.waiting.add(done);
      const timer = setTimeout(done, Math.max(ms, 0));
    });
  }

  /** A full copy as text lines (see `SnapshotHeader`). */
  async *snapshot(): AsyncGenerator<string> {
    const counts: Record<string, number> = {};
    for await (const part of this.feed.snapshot()) {
      if (part.kind === 'start') {
        const header: SnapshotHeader = {
          protocol: SYNC_PROTOCOL,
          epoch: part.epoch,
          cursor: part.cursor,
          serverTime: new Date().toISOString(),
        };
        yield `${JSON.stringify(header)}\n`;
      } else {
        counts[part.table] = (counts[part.table] ?? 0) + part.count;
        yield `${part.table}\t${part.rows}\n`;
      }
    }
    yield `end\t${JSON.stringify(counts)}\n`;
  }

  digest() {
    return this.feed.digest();
  }

  @Cron('0 45 4 * * *', { name: 'sync-log-cleanup' })
  async prune(): Promise<void> {
    // On a computer's copy the log is its own unsent work.
    if (this.config.getOrThrow<SyncConfig>('sync').role === 'device') return;
    const removed = await this.feed.prune(LOG_DAYS);
    if (removed) this.logger.log(`Forgot ${removed} old changes`);
    await this.marks.forgetOldRenames();
  }
}
