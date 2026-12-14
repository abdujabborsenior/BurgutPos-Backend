import type { CopyBase } from '../wire';

/**
 * Where this computer stands.
 *
 *  unlinked   the server does not know this computer (or removed it): there is
 *             no copy to work on, everything goes to the server
 *  preparing  the first copy is being taken: everything goes to the server
 *  online     everything goes to the server, the copy follows it
 *  offline    no connection: everything is done here, on the copy
 *  joined     no connection, but another computer of the restaurant is there:
 *             everything is done on its copy, this one follows its log
 *  pushing    the connection is back: what was done here is being sent;
 *             nobody may write anywhere for these seconds
 */
export type Phase =
  'unlinked' | 'preparing' | 'online' | 'offline' | 'joined' | 'pushing';

/** Why there is no copy, or why it does not move. */
export type Trouble =
  /** The computer was removed from the list on the server. */
  | 'removed'
  /** The server does not support copies yet (an older version). */
  | 'server-old'
  /** This program is too old for the server. */
  | 'program-old'
  /** The work of this computer is refused by the server; it is kept here. */
  | 'send-failed'
  /** Something failed here (see the log); it is tried again. */
  | 'failed';

export interface EngineStatus {
  phase: Phase;
  /** Raised at every change: `status?after=N` waits for the next one. */
  version: number;
  deviceNo: number | null;
  /** This computer can work without the server right now. */
  ready: boolean;
  /** Everything written here that the server does not have, sign-ins included. */
  pending: number;
  /** How much of it people did — the number they are shown. */
  actions: number;
  trouble: Trouble | null;
  /** The last moment the copy equalled the server. */
  syncedAt: string | null;
  /** Rows of the new copy so far (`preparing`). */
  copied: number;
  /** This computer's clock minus the server's, ms. */
  clockSkewMs: number;
  /** `joined`: the computer whose copy the work is done on. */
  leader: number | null;
  /** How many computers work on this one's copy. */
  followers: number;
  /** Where the copy equalled the server for the last time: the newest leads. */
  base: CopyBase | null;
  /** The computers of the restaurant recognise each other's calls by it. */
  beaconKey: string | null;
}
