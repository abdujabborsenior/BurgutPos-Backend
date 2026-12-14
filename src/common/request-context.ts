import { AsyncLocalStorage } from 'node:async_hooks';
import type { NextFunction, Request, Response } from 'express';

/**
 * The action a person took, as the web client names it (`X-Request-Key`, one
 * per click, the same on a repeat). It is written next to the changes the
 * request makes (`sync_tx.request_key`).
 *
 * Why: the connection may break after the server did the work and before the
 * answer came. The desktop program then does the same action on its own copy.
 * When the two meet again, the same key says it was one action, not two.
 */
const storage = new AsyncLocalStorage<string>();

const KEY = /^[A-Za-z0-9-]{8,64}$/;

export const currentRequestKey = (): string => storage.getStore() ?? '';

export function requestKeyMiddleware(
  request: Request,
  _response: Response,
  next: NextFunction,
): void {
  const header = request.headers['x-request-key'];
  if (typeof header === 'string' && KEY.test(header)) storage.run(header, next);
  else next();
}

/** Runs `work` as the given action (tests). */
export const withRequestKey = <T>(key: string, work: () => T): T =>
  storage.run(key, work);
