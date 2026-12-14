import { Injectable } from '@nestjs/common';

/**
 * Requests that are writing into the copy right now. Before the work is sent
 * they have to finish, or their rows would be left behind.
 */
@Injectable()
export class LocalWrites {
  private running = 0;
  private waiting: (() => void)[] = [];

  begin(): () => void {
    this.running += 1;
    let ended = false;
    return () => {
      if (ended) return;
      ended = true;
      this.running -= 1;
      if (this.running === 0)
        for (const resolve of this.waiting.splice(0)) resolve();
    };
  }

  finished(): Promise<void> {
    if (this.running === 0) return Promise.resolve();
    return new Promise((resolve) => this.waiting.push(resolve));
  }
}
