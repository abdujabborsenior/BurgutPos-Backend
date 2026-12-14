import {
  type BeforeApplicationShutdown,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { TransactionService } from '../../../database/transaction/transaction.service';
import { DeviceEngine } from '../device/device-engine.service';
import { SyncIslandRepository } from '../repo/sync-island.repository';
import { SyncMarksRepository } from '../repo/sync-marks.repository';
import { SyncReplicaRepository } from '../repo/sync-replica.repository';
import { SYNC_PROTOCOL } from '../sync.constants';
import type { CloneHeader, CopyBase, IslandHello, IslandPage } from '../wire';
import { assertLeading } from './island.guard';
import { type HelloWords, IslandSessions } from './island-sessions';

/** The leader's side of computers working together without the server. */
@Injectable()
export class IslandService implements BeforeApplicationShutdown {
  private readonly waiting = new Set<() => void>();
  private closing = false;

  constructor(
    private readonly engine: DeviceEngine,
    private readonly replica: SyncReplicaRepository,
    private readonly island: SyncIslandRepository,
    private readonly marks: SyncMarksRepository,
    private readonly sessions: IslandSessions,
    private readonly tx: TransactionService,
  ) {}

  beforeApplicationShutdown(): void {
    this.closing = true;
    for (const wake of [...this.waiting]) wake();
  }

  async hello(
    words: HelloWords,
  ): Promise<IslandHello & { session: string; proof: string }> {
    assertLeading(this.engine);
    const state = await this.replica.state();
    const welcome = state && this.sessions.open(state.islandSecret, words);
    if (!state || !welcome)
      throw new UnauthorizedException({
        message: 'Unknown computer',
        code: 'ISLAND_UNKNOWN',
      });
    const { logId } = await this.marks.identity();
    return {
      ...welcome,
      protocol: SYNC_PROTOCOL,
      schema: await this.replica.schemaVersion(),
      deviceNo: state.deviceNo,
      log: logId,
      base: baseOf(state),
      marks: await this.marks.all(),
    };
  }

  /** What was done here after `after`; waits for something up to `waitMs`. */
  async log(
    after: string,
    waitMs: number,
    cancelled: () => boolean,
  ): Promise<IslandPage> {
    const until = Date.now() + waitMs;
    for (;;) {
      const page = await this.island.page(after);
      if (page.transactions.length || Date.now() >= until || cancelled())
        return page;
      await this.nextChange(until - Date.now());
      // Switched off, or the work goes to the server now: the others go on
      // by themselves, or go there too.
      if (this.closing) throw new ServiceUnavailableException();
      assertLeading(this.engine);
    }
  }

  async *clone(): AsyncGenerator<string> {
    const { logId } = await this.marks.identity();
    const counts: Record<string, number> = {};
    for await (const part of this.island.clone()) {
      if (part.kind === 'start') {
        const state = await this.replica.state();
        if (!state) throw new Error('There is no copy');
        const header: CloneHeader = {
          protocol: SYNC_PROTOCOL,
          base: baseOf(state),
          log: logId,
          cursor: part.cursor,
        };
        yield `${JSON.stringify(header)}\n`;
      } else if (part.kind === 'log') {
        yield `log\t${JSON.stringify(part.page)}\n`;
      } else {
        counts[part.table] = (counts[part.table] ?? 0) + part.count;
        yield `${part.table}\t${part.rows}\n`;
      }
    }
    // The copy moved to another state of the server meanwhile: its header
    // may not fit. Without the last line it is not taken.
    assertLeading(this.engine);
    yield `end\t${JSON.stringify(counts)}\n`;
  }

  /** Resolves at the next commit here, at a change of the state, or after `ms`. */
  private nextChange(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        this.waiting.delete(done);
        offCommit();
        offStatus();
        resolve();
      };
      const offCommit = this.tx.onCommit(done);
      const offStatus = this.engine.onChange(done);
      this.waiting.add(done);
      const timer = setTimeout(done, Math.max(ms, 0));
    });
  }
}

const baseOf = (state: {
  epoch: string;
  cursor: string;
  syncedAt: Date;
}): CopyBase => ({
  epoch: state.epoch,
  cursor: state.cursor,
  syncedAt: state.syncedAt.toISOString(),
});
