import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { holdsControlKey } from '../../../common/control-key';
import { IS_PUBLIC_KEY } from '../../../common/decorators/public.decorator';
import { t } from '../../../common/i18n/t';
import type { AuthUser } from '../../../common/types/auth-user';
import type { SyncConfig } from '../../../config/configuration';
import { AuthService } from '../auth.service';

export function extractBearerToken(header: unknown): string | null {
  if (typeof header !== 'string') return null;
  const [scheme, token] = header.split(' ');
  return scheme?.toLowerCase() === 'bearer' && token ? token : null;
}

/**
 * Set by the desktop program, together with its key: the person signed in on
 * the server, and the program has asked the server who that is.
 */
const VOUCHED_USER_HEADER = 'x-vouched-user';

/** Global guard: every route requires a valid access token unless @Public(). */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  private readonly sync: SyncConfig;

  constructor(
    private readonly reflector: Reflector,
    private readonly auth: AuthService,
    config: ConfigService,
  ) {
    this.sync = config.getOrThrow<SyncConfig>('sync');
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return true;
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const request = context
      .switchToHttp()
      .getRequest<Request & { user?: AuthUser }>();
    const vouched = Number(request.headers[VOUCHED_USER_HEADER]);
    if (vouched && holdsControlKey(request.headers, this.sync)) {
      request.user = await this.auth.vouched(vouched);
      return true;
    }
    const token = extractBearerToken(request.headers.authorization);
    if (!token) throw new UnauthorizedException(t('Требуется авторизация'));
    request.user = await this.auth.authenticate(token);
    return true;
  }
}
