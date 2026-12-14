import type {
  BatchCommit,
  BatchPart,
  BatchResult,
  IslandHello,
  IslandPage,
} from '../wire';
import { ISLAND_HEADER, newNonce, seal, sealed } from '../island/island-seal';
import {
  callApi,
  type CallOptions,
  isAlive,
  readJson,
  readLines,
  UpstreamRefused,
  type WorkTarget,
} from './api-call';

/** Another computer of the restaurant, as the desktop program found it. */
export interface Leader {
  deviceNo: number;
  /** Address of its gateway in the restaurant's network. */
  url: string;
}

/** The leading computer, as one that works together with it talks to it. */
export class LeaderClient implements WorkTarget {
  private session: string | null = null;
  private count = 0;

  constructor(
    readonly leader: Leader,
    private readonly deviceNo: number,
    private readonly secret: string,
  ) {}

  private get base(): string {
    return `${this.leader.url}/api`;
  }

  /** Asks that computer's own copy, wherever its screens work. */
  alive(timeoutMs: number): Promise<boolean> {
    return isAlive(`${this.base}/sync/island`, timeoutMs);
  }

  async hello(signal?: AbortSignal): Promise<IslandHello> {
    const nonce = newNonce();
    const response = await callApi(`${this.base}/sync/island/hello`, {
      method: 'POST',
      body: {
        deviceNo: this.deviceNo,
        nonce,
        proof: seal(this.secret, 'hello', this.deviceNo, nonce),
      },
      timeoutMs: 5_000,
      signal,
    });
    const { session, proof, ...hello } = await readJson<
      IslandHello & { session: string; proof: string }
    >(response);
    // Somebody else may answer under that address.
    if (!sealed(proof, this.secret, 'welcome', nonce, session))
      throw new UpstreamRefused(401, 'ISLAND_STRANGER', 'Not our computer');
    this.session = session;
    this.count = 0;
    return hello;
  }

  /** What was done after `after`; waits up to `waitSeconds` for something. */
  log(
    after: string,
    waitSeconds: number,
    signal?: AbortSignal,
  ): Promise<IslandPage> {
    return this.json(`log?after=${after}&wait=${waitSeconds}`, {
      // It is next door: silence means that it was switched off.
      timeoutMs: waitSeconds * 1000 + 8_000,
      signal,
    });
  }

  async putPart(
    batchId: string,
    part: number,
    body: BatchPart,
    signal?: AbortSignal,
  ): Promise<void> {
    await this.request(`batches/${batchId}/parts/${part}`, {
      method: 'PUT',
      body,
      timeoutMs: 60_000,
      signal,
    });
  }

  commit(
    batchId: string,
    body: BatchCommit,
    signal?: AbortSignal,
  ): Promise<BatchResult> {
    return this.json(`batches/${batchId}/commit`, {
      method: 'POST',
      body,
      timeoutMs: 120_000,
      signal,
    });
  }

  /** The lines of the leader's whole copy. */
  clone(signal?: AbortSignal): AsyncGenerator<string> {
    return readLines(
      (stalled) => this.request('clone', { signal: stalled }),
      signal,
    );
  }

  private async json<T>(path: string, options: CallOptions): Promise<T> {
    return readJson<T>(await this.request(path, options));
  }

  private request(path: string, options: CallOptions): Promise<Response> {
    if (!this.session)
      throw new UpstreamRefused(401, 'ISLAND_UNKNOWN', 'No hello yet');
    const url = `/api/sync/island/${path}`;
    const number = ++this.count;
    const proof = seal(
      this.secret,
      'request',
      this.session,
      number,
      options.method ?? 'GET',
      url,
    );
    return callApi(`${this.leader.url}${url}`, {
      ...options,
      headers: { [ISLAND_HEADER]: `${this.session} ${number} ${proof}` },
    });
  }
}
