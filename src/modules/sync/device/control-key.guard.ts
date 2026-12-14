import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request } from 'express';
import { holdsControlKey } from '../../../common/control-key';
import type { SyncConfig } from '../../../config/configuration';

/**
 * Only the desktop program steers the copy: it starts this server and gives
 * it the key. On a server that is not a copy these routes do not exist.
 */
@Injectable()
export class ControlKeyGuard implements CanActivate {
  private readonly config: SyncConfig;

  constructor(config: ConfigService) {
    this.config = config.getOrThrow<SyncConfig>('sync');
  }

  canActivate(context: ExecutionContext): boolean {
    const { headers } = context.switchToHttp().getRequest<Request>();
    if (!holdsControlKey(headers, this.config)) throw new NotFoundException();
    return true;
  }
}
