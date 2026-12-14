import type { IncomingHttpHeaders } from 'node:http';
import { createHash, timingSafeEqual } from 'node:crypto';
import type { SyncConfig } from '../config/configuration';

/** The desktop program signs its own requests to the copy it runs with this. */
export const CONTROL_HEADER = 'x-control-key';

const digest = (value: string) => createHash('sha256').update(value).digest();

/** The request comes from the program that started this server as its copy. */
export function holdsControlKey(
  headers: IncomingHttpHeaders,
  config: SyncConfig,
): boolean {
  const key = headers[CONTROL_HEADER];
  return (
    config.role === 'device' &&
    typeof key === 'string' &&
    timingSafeEqual(digest(key), digest(config.controlKey))
  );
}
