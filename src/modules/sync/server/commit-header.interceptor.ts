import {
  type CallHandler,
  type ExecutionContext,
  Injectable,
  type NestInterceptor,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { concatMap, type Observable } from 'rxjs';
import { SyncFeedRepository } from '../repo/sync-feed.repository';
import { COMMIT_HEADER, DEVICE_HEADER } from '../sync.constants';

const READS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Tells a linked computer how far the log goes after its action. The program
 * shows the answer to the person once its copy has come that far: whatever
 * the screen has confirmed stays on the computer if the connection breaks the
 * next moment.
 */
@Injectable()
export class CommitHeaderInterceptor implements NestInterceptor {
  constructor(private readonly feed: SyncFeedRepository) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') return next.handle();
    const http = context.switchToHttp();
    const request = http.getRequest<Request>();
    if (READS.has(request.method) || !request.headers[DEVICE_HEADER])
      return next.handle();
    return next.handle().pipe(
      concatMap(async (value: unknown) => {
        const response = http.getResponse<Response>();
        if (!response.headersSent)
          response.setHeader(COMMIT_HEADER, await this.feed.lastCommit());
        return value;
      }),
    );
  }
}
