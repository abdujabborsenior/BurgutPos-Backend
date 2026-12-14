/**
 * What travels between a desktop computer and the server.
 *
 * Rows travel as the TEXT Postgres produced for them (`to_jsonb(row)::text`),
 * inside ordinary JSON: money and ids are never re-read by JavaScript on the
 * way from one database to the other.
 */

/** One changed row in the server's log, in commit order. */
export interface FeedChange {
  t: string;
  /** Primary key. */
  k: string;
  /** The row after the change; null — it was deleted. */
  r: string | null;
}

export interface FeedPage {
  epoch: string;
  /** The copy is at this commit after applying `changes`. */
  cursor: string;
  changes: FeedChange[];
  /** There is more right now: ask again without waiting. */
  more: boolean;
  serverTime: string;
}

/** One changed row of a computer's own log: before and after. */
export interface LocalChange {
  t: string;
  k: string;
  b: string | null;
  a: string | null;
}

/** One transaction — one action of a person. */
export interface LocalTransaction {
  /** Its number in the log of the computer it was done on. */
  seq: string;
  /** The action's key (`X-Request-Key`), if it had one. */
  key: string | null;
  at: string;
  changes: LocalChange[];
}

export interface BatchPart {
  transactions: LocalTransaction[];
  /**
   * Lines of the touched orders exactly as this computer knows them, so the
   * server can tell which lines were added elsewhere.
   */
  items?: string[];
}

/** Whose actions a batch is made of — not always the computer that brings it. */
export interface BatchOrigin {
  deviceNo: number;
  /** The log the actions are numbered in. */
  log: string;
}

export interface BatchCommit extends BatchOrigin {
  parts: number;
}

/** The work of one computer merged on another: kept as it was, for the server. */
export interface CarriedWork extends BatchOrigin {
  /** The last action in it. */
  seq: string;
  parts: BatchPart[];
}

export interface BatchResult {
  status: 'merged';
  /** Everything in it was here already: brought by an earlier request or by another computer. */
  repeated: boolean;
  conflicts: number;
}

/** How far each computer's log has been merged: log → number of the action. */
export type Marks = Record<string, string>;

export interface DeviceHello {
  protocol: number;
  /** The newest migration of the server. */
  schema: string;
  deviceNo: number;
  epoch: string;
  serverTime: string;
  marks: Marks;
  /** What the computers of the restaurant know each other by. */
  islandSecret: string;
}

/** Where a copy equalled the server for the last time. */
export interface CopyBase {
  epoch: string;
  cursor: string;
  /** By the clock of the computer that holds the copy. */
  syncedAt: string;
}

/**
 * Computers without the internet that see each other work on one copy — the
 * leader's. The others follow its log, so that each of them can go on when
 * the leader is switched off, and can bring the server everything it holds.
 */
export interface IslandHello {
  protocol: number;
  schema: string;
  deviceNo: number;
  /** The leader's log. */
  log: string;
  base: CopyBase;
  marks: Marks;
}

/** One action in the leader's log. */
export interface IslandTransaction extends LocalTransaction {
  /** Its number in the leader's log (`seq` — in the log it was first written to). */
  position: string;
  deviceNo: number;
  log: string;
  carries: CarriedWork | null;
}

export interface IslandPage {
  log: string;
  /** The server's commit under that log: the follower has to stand on the same. */
  base: string;
  /** The last action of this page in the leader's log. */
  cursor: string;
  transactions: IslandTransaction[];
  more: boolean;
}

/** First line of a leader's whole copy; then tables as in a snapshot, then `log\t[transactions…]`, then `end`. */
export interface CloneHeader {
  protocol: number;
  base: CopyBase;
  log: string;
  cursor: string;
}

/** First line of a snapshot; then `table\t[rows…]` lines; then `end\t{counts}`. */
export interface SnapshotHeader {
  protocol: number;
  epoch: string;
  cursor: string;
  serverTime: string;
}
