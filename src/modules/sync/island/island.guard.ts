import {
  type CanActivate,
  ConflictException,
  createParamDecorator,
  type ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';
import { DeviceEngine } from '../device/device-engine.service';
import { SyncReplicaRepository } from '../repo/sync-replica.repository';
import { ISLAND_HEADER } from './island-seal';
import { IslandSessions } from './island-sessions';

type PeerRequest = Request & { peerNo?: number };

/** This computer works alone, so others may work with it. */
export function assertLeading(engine: DeviceEngine): void {
  if (engine.status.phase !== 'offline')
    throw new ConflictException({
      message: 'This computer does not lead',
      code: 'NOT_LEADER',
    });
}

/** Another computer of the restaurant, known by the island secret. */
@Injectable()
export class IslandGuard implements CanActivate {
  constructor(
    private readonly engine: DeviceEngine,
    private readonly replica: SyncReplicaRepository,
    private readonly sessions: IslandSessions,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    assertLeading(this.engine);
    const request = context.switchToHttp().getRequest<PeerRequest>();
    const secret = (await this.replica.state())?.islandSecret;
    const peerNo =
      secret &&
      this.sessions.check(
        secret,
        request.headers[ISLAND_HEADER],
        request.method,
        request.originalUrl,
      );
    if (!peerNo)
      throw new UnauthorizedException({
        message: 'Unknown computer',
        code: 'ISLAND_UNKNOWN',
      });
    request.peerNo = peerNo;
    return true;
  }
}

export const PeerNo = createParamDecorator(
  (_data: unknown, context: ExecutionContext): number =>
    context.switchToHttp().getRequest<Required<PeerRequest>>().peerNo,
);
