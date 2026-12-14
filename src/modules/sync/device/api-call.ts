import type { BatchCommit, BatchPart, BatchResult } from '../wire';

/** No answer, or one that did not come from the program itself. */
export class UpstreamUnreachable extends Error {}

/** The other side answered, and the answer is no. */
export class UpstreamRefused extends Error {
  constructor(
    readonly status: number,
    readonly code: string | null,
    message: string,
  ) {
    super(message);
  }
}

/** Takes work done without the internet: the server, or the leading computer. */
export interface WorkTarget {
  putPart(
    batchId: string,
    part: number,
    body: BatchPart,
    signal?: AbortSignal,
  ): Promise<void>;
  commit(
    batchId: string,
    commit: BatchCommit,
    signal?: AbortSignal,
  ): Promise<BatchResult>;
}

export interface CallOptions {
  method?: string;
  headers?: Record<string, string>;
  body?: unknown;
  timeoutMs?: number;
  signal?: AbortSignal;
}

/** What a proxy in front of the server says when the server is not there. */
const GATEWAY_ERRORS = new Set([502, 503, 504, 520, 521, 522, 523, 524]);

/** A request to another BurgutPOS; everything but a good answer is thrown. */
export async function callApi(
  url: string,
  { method = 'GET', headers, body, timeoutMs, signal }: CallOptions,
): Promise<Response> {
  const signals = [
    ...(signal ? [signal] : []),
    ...(timeoutMs ? [AbortSignal.timeout(timeoutMs)] : []),
  ];
  let response: Response;
  try {
    response = await fetch(url, {
      method,
      redirect: 'manual',
      signal: AbortSignal.any(signals),
      headers: {
        ...headers,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  } catch (error) {
    throw understood(error);
  }
  if (response.ok) return response;

  const text = await response.text().catch(() => '');
  let code: string | null = null;
  let message = `HTTP ${response.status}`;
  let ours = false;
  try {
    const refusal = JSON.parse(text) as { code?: string; message?: string };
    code = refusal.code ?? null;
    message = refusal.message ?? message;
    ours = true;
  } catch {
    // Not our JSON: a proxy's page, or a captive portal's redirect.
  }
  // Our own «not here» has a name; a proxy's has none.
  if (GATEWAY_ERRORS.has(response.status) && !code)
    throw new UpstreamUnreachable(`HTTP ${response.status}`);
  if (!ours && response.status < 500 && response.status !== 413)
    throw new UpstreamUnreachable(message);
  throw new UpstreamRefused(response.status, code, message);
}

export async function readJson<T>(response: Response): Promise<T> {
  try {
    return (await response.json()) as T;
  } catch (error) {
    throw understood(error);
  }
}

/** The lines of a long answer, as they come; given up when it stalls. */
export async function* readLines(
  open: (signal: AbortSignal) => Promise<Response>,
  signal?: AbortSignal,
  onChunk?: () => void,
): AsyncGenerator<string> {
  const idle = new AbortController();
  const stalled = () =>
    idle.abort(new UpstreamUnreachable('The copy stopped coming'));
  let timer = setTimeout(stalled, 60_000);
  try {
    const response = await open(
      signal ? AbortSignal.any([signal, idle.signal]) : idle.signal,
    );
    if (!response.body) throw new UpstreamUnreachable('No body');
    const decoder = new TextDecoder();
    let rest = '';
    for await (const chunk of response.body) {
      clearTimeout(timer);
      timer = setTimeout(stalled, 30_000);
      onChunk?.();
      const pieces = (rest + decoder.decode(chunk, { stream: true })).split(
        '\n',
      );
      rest = pieces.pop() ?? '';
      for (const line of pieces) yield line;
    }
  } catch (error) {
    throw understood(error);
  } finally {
    clearTimeout(timer);
    // Left early (an error while writing the copy): close the connection.
    idle.abort();
  }
}

/** Is a BurgutPOS there at all? */
export async function isAlive(
  base: string,
  timeoutMs: number,
): Promise<boolean> {
  try {
    const response = await fetch(`${base}/health`, {
      signal: AbortSignal.timeout(timeoutMs),
      redirect: 'manual',
      cache: 'no-store',
    });
    // A café's or a provider's login page answers everything with 200.
    const body = (await response.json()) as { status?: unknown };
    return response.ok && body.status === 'ok';
  } catch {
    return false;
  }
}

function understood(error: unknown): Error {
  if (error instanceof UpstreamRefused || error instanceof UpstreamUnreachable)
    return error;
  const cause = (error as { cause?: { code?: string } }).cause?.code;
  return new UpstreamUnreachable(
    cause ?? (error instanceof Error ? error.message : String(error)),
  );
}
