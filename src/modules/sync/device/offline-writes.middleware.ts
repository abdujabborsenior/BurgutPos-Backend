import { HttpStatus, Injectable } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import type { ErrorBody } from '../../../common/filters/all-exceptions.filter';
import { t } from '../../../common/i18n/t';
import { DeviceEngine } from './device-engine.service';
import { LocalWrites } from './local-writes';

const READS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** Neither reads nor writes of the copy: always served by this computer. */
const PASSING = [
  /^\/api\/sync\/(local|island)(\/|$)/,
  /^\/api\/printers\/\d+\/print$/,
];

/**
 * What a till does. Everything else — the menu, prices, people, settings — is
 * kept in one place, on the server: changed on two computers apart from each
 * other, it could not be put together again.
 */
const WORK = [
  /^\/api\/auth\/(login|refresh|logout)$/,
  /^\/api\/(pos|orders|shifts|expenses|stock)(\/|$)/,
  /^\/api\/dishes\/\d+\/availability$/,
];

/**
 * On a desktop computer's copy: lets people write only while there is no
 * connection, and only what can be joined with the others' work afterwards.
 */
@Injectable()
export class OfflineWritesMiddleware {
  constructor(
    private readonly engine: DeviceEngine,
    private readonly writes: LocalWrites,
  ) {}

  readonly use = (
    request: Request,
    response: Response,
    next: NextFunction,
  ): void => {
    const { path } = request;
    if (
      READS.has(request.method) ||
      !path.startsWith('/api/') ||
      PASSING.some((route) => route.test(path))
    ) {
      next();
      return;
    }
    const { phase } = this.engine.status;
    if (phase !== 'offline') {
      // The program sends the request again — to where the work is done now.
      this.refuse(response, {
        statusCode: HttpStatus.SERVICE_UNAVAILABLE,
        code: 'NOT_HERE',
        message: t('Связь восстанавливается. Повторите через несколько секунд'),
      });
      return;
    }
    if (!WORK.some((route) => route.test(path))) {
      this.refuse(response, {
        statusCode: HttpStatus.CONFLICT,
        code: 'OFFLINE_READONLY',
        message: t(
          'Нет интернета. Меню, цены, сотрудников и настройки можно менять, когда связь появится',
        ),
      });
      return;
    }
    response.on('close', this.writes.begin());
    next();
  };

  private refuse(response: Response, body: ErrorBody): void {
    response.status(body.statusCode).json(body);
  }
}
