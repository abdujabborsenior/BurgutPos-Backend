import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { SyncConfig } from '../../../config/configuration';
import { DEVICE_HEADER } from '../sync.constants';
import type {
  BatchCommit,
  BatchPart,
  BatchResult,
  DeviceHello,
  FeedPage,
} from '../wire';
import {
  callApi,
  type CallOptions,
  isAlive,
  readJson,
  readLines,
  UpstreamRefused,
  type WorkTarget,
} from './api-call';

export interface DeviceCredentials {
  deviceNo: number;
  token: string;
}

/** The server, as a linked computer talks to it. */
@Injectable()
export class UpstreamClient implements WorkTarget {
  private readonly base: string;
  private credentials: DeviceCredentials | null = null;
  /** When the server was last heard: a busy line needs no checking. */
  heardAt = 0;

  constructor(config: ConfigService) {
    this.base = `${config.getOrThrow<SyncConfig>('sync').upstreamUrl}/api`;
  }

  use(credentials: DeviceCredentials | null): void {
    this.credentials = credentials;
  }

  /** Is the server there at all? */
  async alive(timeoutMs: number): Promise<boolean> {
    const alive = await isAlive(this.base, timeoutMs);
    if (alive) this.heardAt = Date.now();
    return alive;
  }

  hello(signal?: AbortSignal): Promise<DeviceHello> {
    return this.json('hello', { timeoutMs: 8_000, signal });
  }

  changes(
    epoch: string,
    cursor: string,
    waitSeconds: number,
    signal?: AbortSignal,
  ): Promise<FeedPage> {
    const query = new URLSearchParams({
      epoch,
      cursor,
      wait: String(waitSeconds),
    });
    return this.json(`changes?${query}`, {
      // A page may be large and the line slow.
      timeoutMs: waitSeconds * 1000 + 30_000,
      signal,
    });
  }

  digest(
    signal?: AbortSignal,
  ): Promise<{ cursor: string; since: string; digest: string }> {
    return this.json('digest', { timeoutMs: 60_000, signal });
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
      timeoutMs: 120_000,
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
      timeoutMs: 300_000,
      signal,
    });
  }

  /** The lines of a full copy, as they come. */
  snapshot(signal?: AbortSignal): AsyncGenerator<string> {
    return readLines(
      (stalled) => this.request('snapshot', { signal: stalled }),
      signal,
      () => (this.heardAt = Date.now()),
    );
  }

  private async json<T>(path: string, options: CallOptions): Promise<T> {
    return readJson<T>(await this.request(path, options));
  }

  private async request(path: string, options: CallOptions): Promise<Response> {
    if (!this.credentials) throw new UpstreamRefused(401, 'NOT_LINKED', '');
    const response = await callApi(`${this.base}/sync/feed/${path}`, {
      ...options,
      headers: {
        [DEVICE_HEADER]: String(this.credentials.deviceNo),
        authorization: `Device ${this.credentials.token}`,
      },
    });
    this.heardAt = Date.now();
    return response;
  }
}
