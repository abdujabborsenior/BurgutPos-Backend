import type { NewConflict } from '../repo/sync-conflicts.repository';
import type { CreatedRow, Row } from '../repo/sync-merge.repository';
import type { Rename } from '../repo/sync-marks.repository';
import type { BatchPart, LocalTransaction } from '../wire';

/** One row changed by one action: as it was before it and as it is after. */
export interface RowChange {
  table: string;
  id: string;
  before: Row | null;
  after: Row | null;
}

/** One action of a person on the computer. */
export interface Step {
  key: string | null;
  at: Date;
  changes: RowChange[];
}

/**
 * An action may write one row several times (an order is inserted, then gets
 * its totals): what counts is the row before the first write and after the
 * last one.
 */
export function toStep(transaction: LocalTransaction): Step {
  const byRow = new Map<string, RowChange>();
  for (const change of transaction.changes) {
    const key = `${change.t}:${change.k}`;
    const after = change.a === null ? null : (JSON.parse(change.a) as Row);
    const seen = byRow.get(key);
    if (seen) seen.after = after;
    else
      byRow.set(key, {
        table: change.t,
        id: change.k,
        before: change.b === null ? null : (JSON.parse(change.b) as Row),
        after,
      });
  }
  return {
    key: transaction.key,
    at: new Date(transaction.at),
    changes: [...byRow.values()].filter(
      (change) => change.before !== null || change.after !== null,
    ),
  };
}

/** Columns whose value the action changed. */
export function changedColumns(change: RowChange): string[] {
  const before = change.before ?? {};
  const after = change.after ?? {};
  return Object.keys(after).filter(
    (name) => JSON.stringify(after[name]) !== JSON.stringify(before[name]),
  );
}

const SIGN_IN = new Set(['users', 'sessions', 'login_events']);

/** Everything a merge remembers from one action to the next. */
export class MergeSession {
  readonly steps: Step[];
  /** Lines of the touched orders as the computer ended up with them. */
  readonly knownItems = new Map<number, Row>();

  /** Rows that live here under another id than on the computer. */
  private renames: Map<string, string>;
  /** What this merge added to `renames`. */
  private added = new Set<string>();
  /** Open orders whose totals have to be counted again. */
  recalculate = new Set<number>();
  /** Orders the computer closed: their lines are checked against the paid sum. */
  settled = new Map<number, { subtotal: number; at: Date }>();
  /** Closed shifts that got something new. */
  recount = new Set<number>();
  conflicts: NewConflict[] = [];

  constructor(
    readonly deviceNo: number,
    parts: BatchPart[],
    renames: Rename[] = [],
  ) {
    this.renames = new Map(renames.map(({ id, target }) => [id, target]));
    this.steps = parts.flatMap((part) => part.transactions.map(toStep));
    for (const part of parts)
      for (const raw of part.items ?? []) {
        const item = JSON.parse(raw) as Row;
        this.knownItems.set(Number(item.id), item);
      }
  }

  /** The id a row of the computer has here. */
  id(table: string, id: number | string): string {
    return this.renames.get(`${table}:${id}`) ?? String(id);
  }

  num(table: string, id: unknown): number {
    return Number(this.id(table, id as number));
  }

  rename(table: string, from: number | string, to: number | string): void {
    this.renames.set(`${table}:${from}`, String(to));
    this.added.add(`${table}:${from}`);
  }

  /** For the computer's next actions, done before it has seen this merge. */
  newRenames(): Rename[] {
    return [...this.added].map((id) => ({
      id,
      target: this.renames.get(id) as string,
    }));
  }

  /**
   * The named actions with the rows they made, under their ids here. People
   * signing in are left out: nobody does that twice by mistake.
   */
  keyed(steps: Step[]): { key: string; created: CreatedRow[] }[] {
    const byKey = new Map<string, CreatedRow[]>();
    for (const { key, changes } of steps) {
      if (!key || changes.every(({ table }) => SIGN_IN.has(table))) continue;
      const created = changes
        .filter(({ before }) => before === null)
        .map(({ table, id }) => ({ table, id: this.id(table, id) }));
      byKey.set(key, [...(byKey.get(key) ?? []), ...created]);
    }
    return [...byKey].map(([key, created]) => ({ key, created }));
  }

  isKnownItem(serverId: number): boolean {
    if (this.knownItems.has(serverId)) return true;
    for (const id of this.knownItems.keys())
      if (this.num('order_items', id) === serverId) return true;
    return false;
  }

  report(
    kind: NewConflict['kind'],
    at: Date,
    details: Record<string, unknown>,
    refs: { orderId?: number; shiftId?: number } = {},
  ): void {
    this.conflicts.push({
      kind,
      deviceNo: this.deviceNo,
      orderId: refs.orderId ?? null,
      shiftId: refs.shiftId ?? null,
      details,
      happenedAt: at,
    });
  }

  /** The state to come back to when an action cannot be written. */
  mark(): () => void {
    const renames = new Map(this.renames);
    const added = new Set(this.added);
    const recalculate = new Set(this.recalculate);
    const settled = new Map(this.settled);
    const recount = new Set(this.recount);
    const conflicts = [...this.conflicts];
    return () => {
      this.renames = renames;
      this.added = added;
      this.recalculate = recalculate;
      this.settled = settled;
      this.recount = recount;
      this.conflicts = conflicts;
    };
  }
}
