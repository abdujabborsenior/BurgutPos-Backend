import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * How the computers of one restaurant trust each other without the server:
 * all of them have its island secret, nobody else has. It never travels over
 * the restaurant's network — only proofs made with it do.
 */
export const ISLAND_HEADER = 'x-island';

type Purpose = 'beacon' | 'hello' | 'welcome' | 'request';

const keyFor = (secret: string, purpose: Purpose): Buffer =>
  createHmac('sha256', secret).update(`burgutpos:${purpose}`).digest();

/** The desktop program signs its calls in the network («I am here») with this. */
export const beaconKey = (secret: string): string =>
  keyFor(secret, 'beacon').toString('base64url');

export const newNonce = (): string => randomBytes(18).toString('base64url');

/** Proves that whoever says `words` knows the secret. */
export const seal = (
  secret: string,
  purpose: Purpose,
  ...words: (string | number)[]
): string =>
  createHmac('sha256', keyFor(secret, purpose))
    .update(words.join('\n'))
    .digest('base64url');

export function sealed(
  proof: string,
  secret: string,
  purpose: Purpose,
  ...words: (string | number)[]
): boolean {
  const expected = Buffer.from(seal(secret, purpose, ...words));
  const given = Buffer.from(proof);
  return expected.length === given.length && timingSafeEqual(expected, given);
}
