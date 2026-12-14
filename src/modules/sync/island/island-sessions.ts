import { Injectable } from '@nestjs/common';
import { newNonce, seal, sealed } from './island-seal';

interface IslandSession {
  deviceNo: number;
  /** Requests are numbered: an overheard one cannot be sent again. */
  last: number;
  seenAt: number;
}

/** A follower asks every few seconds; one that has not for so long is gone … */
const FOLLOWS_MS = 15_000;
/** … but may come back to its session: writing a large copy takes it a while. */
const SILENCE_MS = 60_000;

/** The computers that work on this one's copy now. */
@Injectable()
export class IslandSessions {
  private readonly sessions = new Map<string, IslandSession>();
  private opened: () => void = () => undefined;

  /** How many computers follow this one. */
  get followers(): number {
    const now = Date.now();
    const following = new Set<number>();
    for (const [id, { deviceNo, seenAt }] of this.sessions) {
      if (now - seenAt > SILENCE_MS) this.sessions.delete(id);
      else if (now - seenAt < FOLLOWS_MS) following.add(deviceNo);
    }
    return following.size;
  }

  /** `listener` is called when a computer has been let in. */
  onOpened(listener: () => void): void {
    this.opened = listener;
  }

  clear(): void {
    this.sessions.clear();
  }

  /** Lets a computer in that has proved it knows the secret, and proves the same to it. */
  open(
    secret: string,
    { deviceNo, nonce, proof }: HelloWords,
  ): { session: string; proof: string } | null {
    if (!sealed(proof, secret, 'hello', deviceNo, nonce)) return null;
    const session = newNonce();
    this.sessions.set(session, { deviceNo, last: 0, seenAt: Date.now() });
    this.opened();
    return { session, proof: seal(secret, 'welcome', nonce, session) };
  }

  /** Whose request this is; null — nobody's we know. */
  check(
    secret: string,
    header: unknown,
    method: string,
    url: string,
  ): number | null {
    if (typeof header !== 'string') return null;
    const [id, count, proof] = header.split(' ');
    const session = this.sessions.get(id);
    const number = Number(count);
    if (!session || !proof || !Number.isSafeInteger(number)) return null;
    if (number <= session.last) return null;
    if (!sealed(proof, secret, 'request', id, number, method, url)) return null;
    session.last = number;
    session.seenAt = Date.now();
    return session.deviceNo;
  }
}

export interface HelloWords {
  deviceNo: number;
  nonce: string;
  proof: string;
}
