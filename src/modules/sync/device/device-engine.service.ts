import { isDeepStrictEqual } from 'node:util';
import {
  type BeforeApplicationShutdown,
  Injectable,
  Logger,
} from '@nestjs/common';
import { beaconKey } from '../island/island-seal';
import { IslandSessions } from '../island/island-sessions';
import type { ReplicaState } from '../repo/sync-replica.repository';
import { SYNC_PROTOCOL } from '../sync.constants';
import type { CopyBase, IslandHello, Marks } from '../wire';
import { UpstreamRefused, UpstreamUnreachable } from './api-call';
import type { EngineStatus, Trouble } from './engine-status';
import { type Leader, LeaderClient } from './leader.client';
import { LocalWrites } from './local-writes';
import { ReplicaService } from './replica.service';
import { type DeviceCredentials, UpstreamClient } from './upstream.client';

/** How long the server may hold the question «what is new?». */
const WAIT_SECONDS = 20;
/** The connection is checked this often while it works … */
const PROBE_EVERY_MS = 4_000;
const PROBE_TIMEOUT_MS = 3_000;
/** … and this often while it does not. */
const RETRY_EVERY_MS = 2_000;
/** After a refusal or a failure of our own (not of the connection). */
const TROUBLE_EVERY_MS = 20_000;
const COMPARE_EVERY_MS = 60 * 60_000;
/** Actions sent while the screens wait; the rest goes while people work on. */
const LAST_ACTIONS = 10;
/** The internet is back: the leader is given so long to bring its work first. */
const LEADER_FIRST_MS = 15_000;
/** A computer that could not be worked with is tried again after this long. */
const LEADER_AGAIN_MS = 5_000;
/** The leader is next door: it answers at once, or it is switched off. */
const LEADER_PROBE_MS = 2_000;

const NOTHING_UNSENT = { pending: 0, actions: 0 } as const;

/**
 * Keeps this computer ready to work without the internet, and decides — alone
 * — which database is the one to work on now (see `Phase`). The desktop
 * program asks for the phase and sends the screens' requests accordingly.
 *
 * The program also tells which other computer of the restaurant to work with
 * while there is no internet (`setLeader`): this one hands its work over,
 * sends the screens there and follows that computer's log — so it can go on
 * alone at any moment, and can bring the server all of it.
 */
@Injectable()
export class DeviceEngine implements BeforeApplicationShutdown {
  private readonly logger = new Logger(DeviceEngine.name);
  private credentials: DeviceCredentials | null = null;
  private running: Promise<void> | null = null;
  private stopping = new AbortController();
  /** Breaks off what is being asked over a connection that is gone. */
  private connection = new AbortController();
  private suspicion: Promise<void> | null = null;
  private readonly listeners = new Set<() => void>();
  private comparedAt = 0;
  /** How far the copy has come. */
  private cursor = -1n;

  private leader: Leader | null = null;
  /** Breaks off the work with the leader. */
  private leaving = new AbortController();
  /** The leader's log is here up to this action. */
  private leaderSeq = -1n;
  /** When the leader was last seen to have gone over to the server. */
  private leaderLeftAt = 0;
  private notWithLeaderBefore = 0;
  /** The server has been greeted and has not answered yet. */
  private greeting = false;

  private current: EngineStatus = {
    phase: 'unlinked',
    version: 1,
    deviceNo: null,
    ready: false,
    pending: 0,
    actions: 0,
    trouble: null,
    syncedAt: null,
    copied: 0,
    clockSkewMs: 0,
    leader: null,
    followers: 0,
    base: null,
    beaconKey: null,
  };

  constructor(
    private readonly replica: ReplicaService,
    private readonly upstream: UpstreamClient,
    private readonly writes: LocalWrites,
    private readonly sessions: IslandSessions,
  ) {
    sessions.onOpened(() => this.set({ followers: sessions.followers }));
  }

  get status(): EngineStatus {
    return this.current;
  }

  // ───────────────────────────── For the program ─────────────────────────────

  /** The program gives the computer's number and token (null — it has none). */
  async link(credentials: DeviceCredentials | null): Promise<void> {
    const same =
      credentials?.deviceNo === this.credentials?.deviceNo &&
      credentials?.token === this.credentials?.token;
    if (same && this.running) return;
    await this.stop();
    this.credentials = credentials;
    this.upstream.use(credentials);

    const state = await this.replica.state();
    const ready = state !== null && state.deviceNo === credentials?.deviceNo;
    const unsent = state ? await this.replica.unsent() : NOTHING_UNSENT;
    this.set({
      // Without credentials it still says which computer this one was: linked
      // again under the same number, it can send what it has kept.
      deviceNo: credentials?.deviceNo ?? state?.deviceNo ?? null,
      ready,
      ...unsent,
      // With unsent work the copy is ahead of the server: people go on here
      // until it is sent.
      phase: !credentials
        ? 'unlinked'
        : ready && unsent.pending
          ? 'offline'
          : 'preparing',
      trouble: null,
      syncedAt: ready ? state.syncedAt.toISOString() : null,
      ...factsOf(state),
    });
    if (credentials)
      this.running = this.run(credentials).finally(() => (this.running = null));
  }

  /** Resolves with the status once it is newer than `after`, or after `ms`. */
  async statusAfter(after: number, ms: number): Promise<EngineStatus> {
    if (this.current.version <= after) await this.change(ms);
    return this.current;
  }

  /**
   * A request of a screen did not reach the server. Checks the connection at
   * once; resolves when it is decided where to work.
   */
  async suspect(): Promise<EngineStatus> {
    if (this.current.phase === 'joined') return this.suspectLeader();
    if (!this.mayLose) return this.current;
    this.suspicion ??= this.upstream
      .alive(PROBE_TIMEOUT_MS)
      .then((alive) => {
        if (!alive) this.lose();
      })
      .finally(() => (this.suspicion = null));
    await this.suspicion;
    return this.current;
  }

  /** Waits until the copy has everything up to `cursor`. */
  async reached(cursor: string, ms: number): Promise<boolean> {
    const target = BigInt(cursor);
    const until = Date.now() + ms;
    for (;;) {
      const { phase } = this.current;
      const held = phase === 'joined' ? this.leaderSeq : this.cursor;
      if (held >= target) return true;
      const left = until - Date.now();
      if ((phase !== 'online' && phase !== 'joined') || left <= 0) return false;
      await this.change(left);
    }
  }

  /**
   * The computer to work together with while there is no internet; null —
   * this one works on its own copy, and others may work with it.
   */
  setLeader(leader: Leader | null): void {
    if (
      leader?.deviceNo === this.leader?.deviceNo &&
      leader?.url === this.leader?.url
    )
      return;
    this.leader = leader;
    this.notWithLeaderBefore = 0;
    this.leave('Another computer leads');
    // Nobody has to wait for a server that does not answer.
    if (leader && this.greeting && this.current.phase === 'offline')
      this.connection.abort(new UpstreamUnreachable('There is a leader'));
  }

  /** Calls `listener` at every change of the status; returns the way out. */
  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async beforeApplicationShutdown(): Promise<void> {
    await this.stop();
    for (const listener of [...this.listeners]) listener();
  }

  // ──────────────────────────────── The loop ────────────────────────────────

  private async run(credentials: DeviceCredentials): Promise<void> {
    const { signal } = this.stopping;
    while (!signal.aborted) {
      this.connection = new AbortController();
      const broken = AbortSignal.any([signal, this.connection.signal]);
      const probe = setInterval(() => void this.probe(), PROBE_EVERY_MS);
      let pause: number;
      try {
        await this.connect(credentials, broken);
        await this.follow(credentials, broken);
        pause = 0;
      } catch (error) {
        if (signal.aborted) return;
        pause = await this.failed(error);
      } finally {
        clearInterval(probe);
      }
      do {
        if (await this.workTogether(credentials)) pause = 0;
        // The server has just been tried: straight to a computer found meanwhile.
      } while (await this.foundLeaderWithin(pause));
    }
  }

  private async foundLeaderWithin(ms: number): Promise<boolean> {
    const before = this.leader;
    await this.sleep(ms);
    return (
      !this.stopping.signal.aborted &&
      this.leader !== null &&
      this.leader !== before &&
      this.current.phase === 'offline'
    );
  }

  /** From «the server may be there» to a copy that equals it. */
  private async connect(
    { deviceNo }: DeviceCredentials,
    signal: AbortSignal,
  ): Promise<void> {
    // With another computer at hand nobody waits long for a silent server.
    if (this.leader && !(await this.upstream.alive(PROBE_TIMEOUT_MS)))
      throw new UpstreamUnreachable('The server does not answer');
    const asked = Date.now();
    this.greeting = true;
    const hello = await this.upstream
      .hello(signal)
      .finally(() => (this.greeting = false));
    if (hello.protocol !== SYNC_PROTOCOL)
      throw new UpstreamRefused(
        409,
        hello.protocol > SYNC_PROTOCOL ? 'PROGRAM_OLD' : 'SERVER_OLD',
        `Protocol ${hello.protocol}`,
      );
    this.set({
      clockSkewMs: Math.round(
        (asked + Date.now()) / 2 - Date.parse(hello.serverTime),
      ),
    });

    const state = await this.replica.state();
    if (state && (await this.replica.hasLog())) {
      if (state.deviceNo !== deviceNo)
        throw new Error(
          `The copy holds unsent work of computer ${state.deviceNo}, this one is ${deviceNo}`,
        );
      await this.sendWork(state, hello.marks, signal);
      // Another epoch: there is nothing to follow, a new copy is taken below.
      if (state.epoch === hello.epoch)
        await this.replica.catchUp(signal).catch((error: unknown) => {
          this.mendable(error);
        });
    }
    if (
      !state ||
      state.deviceNo !== deviceNo ||
      state.epoch !== hello.epoch ||
      (await this.replica.hasLog())
    )
      await this.takeCopy(
        { deviceNo, islandSecret: hello.islandSecret },
        signal,
      );
    else await this.replica.keepIslandSecret(hello.islandSecret);
    this.comparedAt = 0;
    await this.caughtUp(signal);
  }

  /**
   * Sends what was done here — and what came from the others, unless the
   * server has it already. People go on working on the copy while the most of
   * it goes; only for the last few actions the screens wait.
   */
  private async sendWork(
    state: ReplicaState,
    marks: Marks,
    signal: AbortSignal,
  ): Promise<void> {
    const onSent = async (position: string) => {
      await this.replica.confirm(position);
      this.set(await this.replica.unsent());
    };
    let position = await this.replica.knownUpTo(marks, state.mergedSeq);
    await onSent(position);
    const { upstream: to } = this;
    if (this.current.phase === 'offline') {
      const leave = LAST_ACTIONS;
      position = await this.replica.send({
        to,
        position,
        leave,
        onSent,
        signal,
      });
      this.set({ phase: 'pushing' });
      await this.writes.finished();
    }
    await this.replica.send({ to, position, leave: 0, onSent, signal });
  }

  /** Follows the server until the connection breaks. */
  private async follow(
    { deviceNo }: DeviceCredentials,
    signal: AbortSignal,
  ): Promise<void> {
    for (;;) {
      const state = await this.replica.state();
      if (!state) throw new Error('The copy has disappeared');
      try {
        const page = await this.upstream.changes(
          state.epoch,
          state.cursor,
          WAIT_SECONDS,
          signal,
        );
        await this.replica.apply(page);
        if (page.more) continue;
        if (Date.now() - this.comparedAt > COMPARE_EVERY_MS) {
          const { islandSecret } = await this.upstream.hello(signal);
          await this.replica.keepIslandSecret(islandSecret);
          const same = await this.replica.matches(signal);
          if (same === false) {
            this.logger.error('The copy differs from the server');
            await this.takeCopy({ deviceNo, islandSecret }, signal);
          }
          if (same !== null) this.comparedAt = Date.now();
        }
      } catch (error) {
        this.mendable(error);
        await this.takeCopy(
          { deviceNo, islandSecret: state.islandSecret },
          signal,
        );
      }
      await this.caughtUp(signal);
    }
  }

  /**
   * The copy cannot go on from where it is — the server has forgotten that
   * far back, or a change would not go in: a new copy mends both. Anything
   * else (the connection, a refusal) is thrown on.
   */
  private mendable(error: unknown): void {
    if (error instanceof UpstreamRefused && error.code === 'SNAPSHOT_REQUIRED')
      return;
    if (
      error instanceof UpstreamRefused ||
      error instanceof UpstreamUnreachable
    )
      throw error;
    this.logger.error('The copy is broken: taking a new one', error as Error);
  }

  private async takeCopy(
    { deviceNo, islandSecret }: { deviceNo: number; islandSecret: string },
    signal: AbortSignal,
  ): Promise<void> {
    // With an old copy at hand the screens are online already, and can fall
    // back on it until the new one is complete.
    this.set(
      this.current.ready
        ? { phase: 'online', ...NOTHING_UNSENT }
        : { phase: 'preparing', copied: 0 },
    );
    let shown = 0;
    await this.replica.takeCopy(
      { deviceNo, islandSecret },
      {
        signal,
        onRows: (copied) => {
          if (copied - shown < 500) return;
          shown = copied;
          this.set({ copied });
        },
      },
    );
  }

  private async caughtUp(signal: AbortSignal): Promise<void> {
    const state = await this.replica.state();
    const cursor = BigInt(state?.cursor ?? -1);
    // The connection may have gone while the last changes were written: people
    // are working on the copy already.
    signal.throwIfAborted();
    this.cursor = cursor;
    this.set({
      phase: 'online',
      ready: true,
      ...NOTHING_UNSENT,
      trouble: null,
      syncedAt: new Date().toISOString(),
      ...factsOf(state),
    });
  }

  // ─────────────────────── with the other computers ───────────────────────

  /**
   * No server: works on the copy of the computer that leads, for as long as
   * that is possible. True — the server should be tried at once.
   */
  private async workTogether({
    deviceNo,
  }: DeviceCredentials): Promise<boolean> {
    for (;;) {
      const { phase } = this.current;
      if (phase !== 'offline' && phase !== 'joined') return false;
      const { leader } = this;
      if (!leader || Date.now() < this.notWithLeaderBefore) {
        await this.workAlone();
        return false;
      }
      const signal = AbortSignal.any([
        this.stopping.signal,
        this.leaving.signal,
      ]);
      try {
        await this.join(leader, deviceNo, signal);
        return true;
      } catch (error) {
        if (this.stopping.signal.aborted) return false;
        // The leader itself works with another computer now: straight there,
        // the screens need not come back to this copy in between.
        if (this.leader && this.leader !== leader) {
          if (this.phaseNow === 'pushing') await this.workAlone();
          continue;
        }
        if (hasLeft(error)) {
          // It went over to the server: so shall we, and until then the
          // screens work through it.
          if (this.phaseNow === 'joined' && !this.leaderLeftAt)
            this.leaderLeftAt = Date.now();
          if (Date.now() - this.leaderLeftAt < LEADER_FIRST_MS) return false;
        }
        this.logger.warn(
          `Computer ${leader.deviceNo} cannot be worked with: ${(error as Error).message}`,
        );
        if (this.leader === leader)
          this.notWithLeaderBefore = Date.now() + LEADER_AGAIN_MS;
        await this.workAlone();
        return false;
      }
    }
  }

  /** The phase after something was waited for (the compiler believes it cannot change). */
  private get phaseNow(): EngineStatus['phase'] {
    return this.current.phase;
  }

  private async workAlone(): Promise<void> {
    this.leaderLeftAt = 0;
    const state = await this.replica.state();
    const unsent = await this.replica.unsent();
    this.set({ phase: 'offline', ...unsent, ...factsOf(state) });
  }

  private async join(
    leader: Leader,
    deviceNo: number,
    signal: AbortSignal,
  ): Promise<void> {
    const state = await this.replica.state();
    if (!state) throw new Error('There is no copy');
    const client = new LeaderClient(leader, deviceNo, state.islandSecret);
    const hello = await client.hello(signal);
    await this.assertFits(hello, state);

    // Everything done here goes to the leader first.
    let position = await this.replica.knownUpTo(hello.marks);
    if (this.current.phase === 'offline') {
      const leave = LAST_ACTIONS;
      position = await this.replica.send({
        to: client,
        position,
        leave,
        signal,
      });
      this.set({ phase: 'pushing', leader: leader.deviceNo });
      await this.writes.finished();
    }
    position = await this.replica.send({
      to: client,
      position,
      leave: 0,
      signal,
    });
    this.leaderLeftAt = 0;
    this.leaderSeq = -1n;
    this.set({ phase: 'joined', leader: leader.deviceNo });

    const sameBase = standsOn(hello.base, state);
    if (!sameBase)
      await this.replica.adoptCopy(client, position, state, signal);
    else if (state.leaderLog !== hello.log || (await this.replica.hasOwnWork()))
      await this.replica.adoptLog(client, position, signal);
    await this.followLeader(client, signal);
  }

  /** Throws when nothing good would come of working with that computer. */
  private async assertFits(
    { protocol, schema, base }: IslandHello,
    state: ReplicaState,
  ): Promise<void> {
    if (
      protocol !== SYNC_PROTOCOL ||
      schema !== (await this.replica.schemaVersion())
    )
      throw new Error('it has another version of the program');
    // Its people would lose sight of what this copy has seen last.
    const older =
      base.epoch === state.epoch
        ? BigInt(base.cursor) < BigInt(state.cursor)
        : Date.parse(base.syncedAt) < state.syncedAt.getTime();
    if (older) throw new Error('its copy is older');
  }

  /**
   * Keeps this copy equal to the leader's. Returns when the server is there
   * and it is our turn to go to it; throws when the leader is gone.
   */
  private async followLeader(
    client: LeaderClient,
    signal: AbortSignal,
  ): Promise<void> {
    let serverAt = 0;
    const probe = setInterval(() => {
      if (serverAt) return;
      void this.upstream.alive(PROBE_TIMEOUT_MS).then((alive) => {
        if (alive) serverAt ||= Date.now();
      });
    }, PROBE_EVERY_MS);
    try {
      for (;;) {
        const state = await this.replica.state();
        if (!state) throw new Error('The copy has disappeared');
        const held = BigInt(state.leaderSeq);
        if (held !== this.leaderSeq) {
          this.leaderSeq = held;
          this.set({ ...(await this.replica.unsent()), ...factsOf(state) });
          this.tell();
        }
        // The leader notices the server by itself and brings everything: we
        // go after it — or before it, when it does not see the server.
        if (serverAt && Date.now() - serverAt > LEADER_FIRST_MS) return;
        const wait = serverAt ? 2 : PROBE_EVERY_MS / 1000;
        await this.replica.followLog(
          await client.log(state.leaderSeq, wait, signal),
        );
      }
    } finally {
      clearInterval(probe);
    }
  }

  /** A request of a screen did not reach the leader. */
  private async suspectLeader(): Promise<EngineStatus> {
    const { leader } = this;
    if (leader) {
      const client = new LeaderClient(leader, 0, '');
      if (await client.alive(LEADER_PROBE_MS)) return this.current;
    }
    if (this.current.phase === 'joined' && this.leader === leader) {
      this.notWithLeaderBefore = Date.now() + LEADER_AGAIN_MS;
      this.set({ phase: 'offline' });
      this.leave('The leader does not answer');
    }
    return this.current;
  }

  private leave(why: string): void {
    this.leaving.abort(new UpstreamUnreachable(why));
    this.leaving = new AbortController();
  }

  // ────────────────────────────── The connection ──────────────────────────────

  private get mayLose(): boolean {
    const { phase, ready } = this.current;
    return (
      ready &&
      (phase === 'online' || phase === 'preparing' || phase === 'pushing')
    );
  }

  /**
   * A cable pulled out says nothing: the question to the server simply stays
   * unanswered. So the connection is tried every few seconds beside it.
   */
  private async probe(): Promise<void> {
    if (this.suspicion || !this.mayLose) return;
    if (Date.now() - this.upstream.heardAt < PROBE_EVERY_MS / 2) return;
    // One lost packet is not a broken connection: asked twice.
    if (!(await this.upstream.alive(PROBE_TIMEOUT_MS))) await this.suspect();
  }

  /** The server cannot be reached: from this moment the work is done here. */
  private lose(): void {
    if (!this.mayLose) return;
    // While sending, the loop itself goes back to the copy (see `failed`).
    if (this.current.phase !== 'pushing') this.set({ phase: 'offline' });
    this.connection.abort(new UpstreamUnreachable('The connection is gone'));
  }

  /** What the loop does about an error; returns how long to wait. */
  private async failed(error: unknown): Promise<number> {
    const { ready, phase } = this.current;
    this.set({ followers: this.sessions.followers });
    const unsent = await this.replica.unsent().catch(() => NOTHING_UNSENT);

    if (error instanceof UpstreamUnreachable) {
      // One broken answer is not a broken connection: a proxy was restarted,
      // a router dropped one line of many.
      if (
        phase === 'online' &&
        !this.connection.signal.aborted &&
        (await this.upstream.alive(PROBE_TIMEOUT_MS))
      )
        return 500;
      if (phase === 'pushing')
        this.logger.warn(`Broken off while sending: ${error.message}`);
      // «joined» stays: whether the leader is there is found out next.
      const away = phase === 'joined' ? phase : 'offline';
      this.set({ phase: ready ? away : 'preparing', ...unsent });
      return RETRY_EVERY_MS;
    }

    let trouble: Trouble = unsent.pending ? 'send-failed' : 'failed';
    if (error instanceof UpstreamRefused) {
      this.logger.error(`The server refused: ${error.status} ${error.message}`);
      if (error.status === 401) trouble = 'removed';
      else if (error.code === 'PROGRAM_OLD') trouble = 'program-old';
      else if (error.status === 404 || error.code === 'SERVER_OLD')
        trouble = 'server-old';
    } else {
      this.logger.error('The copy could not be kept up', error as Error);
    }
    // The server is there, so the work goes on there. What was done here is
    // kept and tried again; nothing new is written on the copy until then.
    this.set({
      phase: trouble === 'removed' || !ready ? 'unlinked' : 'online',
      ...unsent,
      trouble,
    });
    return TROUBLE_EVERY_MS;
  }

  // ───────────────────────────────── Waiting ─────────────────────────────────

  private set(patch: Partial<EngineStatus>): void {
    const before = this.current;
    const next = { ...before, ...patch };
    if (next.phase !== 'joined' && next.phase !== 'pushing') next.leader = null;
    if (next.phase !== 'offline') next.followers = 0;
    if (isDeepStrictEqual(before, next)) return;
    this.current = { ...next, version: before.version + 1 };
    if (before.phase !== next.phase) {
      this.logger.log(`${before.phase} → ${next.phase}`);
      // Who worked on this copy asks again where the work is done now.
      if (before.phase === 'offline') this.sessions.clear();
    }
    this.tell();
  }

  private tell(): void {
    for (const listener of [...this.listeners]) listener();
  }

  private change(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        this.listeners.delete(done);
        resolve();
      };
      const timer = setTimeout(done, Math.max(ms, 0));
      this.listeners.add(done);
    });
  }

  private sleep(ms: number): Promise<void> {
    const signal = AbortSignal.any([this.stopping.signal, this.leaving.signal]);
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        signal.removeEventListener('abort', done);
        resolve();
      };
      const timer = setTimeout(done, ms);
      if (signal.aborted) done();
      else signal.addEventListener('abort', done, { once: true });
    });
  }

  private async stop(): Promise<void> {
    this.stopping.abort(new UpstreamUnreachable('Stopped'));
    await this.running;
    this.stopping = new AbortController();
  }
}

const factsOf = (
  state: ReplicaState | null,
): Pick<EngineStatus, 'base' | 'beaconKey'> => ({
  base: state && {
    epoch: state.epoch,
    cursor: state.cursor,
    syncedAt: state.syncedAt.toISOString(),
  },
  beaconKey: state && beaconKey(state.islandSecret),
});

const standsOn = (base: CopyBase, state: ReplicaState): boolean =>
  base.epoch === state.epoch && base.cursor === state.cursor;

/** The leader is there, but it does not lead now, or has begun anew. */
const hasLeft = (error: unknown): boolean =>
  error instanceof UpstreamRefused &&
  (error.code === 'NOT_LEADER' || error.code === 'ISLAND_UNKNOWN');
