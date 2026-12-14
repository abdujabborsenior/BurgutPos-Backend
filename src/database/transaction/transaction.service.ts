import { Injectable, Logger } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { currentRequestKey } from '../../common/request-context';
import { GATE_LOCK, LOCK_NAMESPACE } from './gate';
import {
  type AfterCommitHook,
  transactionStorage,
} from './transaction.context';

@Injectable()
export class TransactionService {
  private readonly logger = new Logger(TransactionService.name);
  private readonly commitListeners = new Set<() => void>();

  constructor(private readonly dataSource: DataSource) {}

  /**
   * Executes `work` inside a database transaction. A nested call joins the
   * already running transaction, so services can compose each other freely.
   */
  run<T>(work: () => Promise<T>): Promise<T> {
    return this.open(work, 'shared');
  }

  /**
   * The same, with nobody else writing: waits for the transactions under way
   * and holds back new ones. Only for what touches everything at once —
   * merging a computer's offline work, taking a copy back to the server's
   * state. Must not be called inside another transaction.
   */
  runAlone<T>(work: () => Promise<T>): Promise<T> {
    if (this.inTransaction)
      throw new Error('runAlone() cannot join a running transaction');
    return this.open(work, 'exclusive');
  }

  private async open<T>(
    work: () => Promise<T>,
    gate: 'shared' | 'exclusive',
  ): Promise<T> {
    if (transactionStorage.getStore()) return work();

    const hooks: AfterCommitHook[] = [];
    const result = await this.dataSource.transaction(
      'READ COMMITTED',
      async (manager) => {
        // The gate is the first lock of every transaction (see GATE_LOCK);
        // the key marks the changes with the action that made them.
        await manager.query(
          `SELECT pg_advisory_xact_lock${gate === 'shared' ? '_shared' : ''}($1, $2),
                  set_config('sync.request_key', $3, true)`,
          [LOCK_NAMESPACE, GATE_LOCK, currentRequestKey()],
        );
        return transactionStorage.run(
          { manager, afterCommitHooks: hooks },
          work,
        );
      },
    );
    for (const hook of hooks) await this.safeRun(hook);
    for (const listener of this.commitListeners) listener();
    return result;
  }

  /** True when called inside an active transaction. */
  get inTransaction(): boolean {
    return transactionStorage.getStore() !== undefined;
  }

  /** Calls `listener` after every commit of this process; returns the way out. */
  onCommit(listener: () => void): () => void {
    this.commitListeners.add(listener);
    return () => this.commitListeners.delete(listener);
  }

  /**
   * Defers a side effect (realtime push, file cleanup, …) until the current
   * transaction commits. Outside a transaction it runs immediately.
   * Hooks are dropped when the transaction rolls back.
   */
  afterCommit(hook: AfterCommitHook): void {
    const context = transactionStorage.getStore();
    if (context) context.afterCommitHooks.push(hook);
    else void this.safeRun(hook);
  }

  private async safeRun(hook: AfterCommitHook): Promise<void> {
    try {
      await hook();
    } catch (error) {
      this.logger.error('After-commit hook failed', error as Error);
    }
  }
}
