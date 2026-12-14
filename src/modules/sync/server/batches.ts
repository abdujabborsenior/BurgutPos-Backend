import { BadRequestException } from '@nestjs/common';
import type { Request, Response } from 'express';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

/** The body of one part of a batch, checked as far as its shape goes. */
export function partOf(request: Request, part: number): string {
  const body = request.body as { transactions?: unknown } | undefined;
  if (!Array.isArray(body?.transactions) || part < 0 || part >= 10_000)
    throw new BadRequestException('Not a part of a batch');
  return JSON.stringify(body);
}

/** A whole copy as text lines; broken off, it comes without its last line. */
export async function streamLines(
  lines: AsyncGenerator<string>,
  response: Response,
): Promise<void> {
  // A text type: the compression in front of it works on those only.
  response.setHeader('Content-Type', 'text/plain; charset=utf-8');
  response.setHeader('Cache-Control', 'no-store');
  try {
    await pipeline(Readable.from(lines), response);
  } catch {
    // The other side sees a copy without its last line and asks again.
    response.destroy();
  }
}
