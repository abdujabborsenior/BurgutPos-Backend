import {
  type CanActivate,
  createParamDecorator,
  type ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';
import { hashesEqual, hashSecret } from '../../auth/refresh-token';
import type { SyncDevice } from '../entities/sync-device.entity';
import { SyncDevicesRepository } from '../repo/sync-devices.repository';
import { DEVICE_HEADER } from '../sync.constants';

type DeviceRequest = Request & { device?: SyncDevice };

/**
 * A linked computer, known by its number and token. Its own answer code
 * (`DEVICE_UNKNOWN`) tells the program that it was removed from the list, as
 * opposed to a server that is merely unwell.
 */
@Injectable()
export class DeviceGuard implements CanActivate {
  constructor(private readonly devices: SyncDevicesRepository) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<DeviceRequest>();
    const no = Number(request.headers[DEVICE_HEADER]);
    const [scheme, token] = (request.headers.authorization ?? '').split(' ');
    const device =
      Number.isInteger(no) && no > 0 && no < 2 ** 31
        ? await this.devices.findLive(no)
        : null;
    if (
      !device ||
      scheme !== 'Device' ||
      !token ||
      !hashesEqual(hashSecret(token), device.tokenHash)
    )
      throw new UnauthorizedException({
        message: 'Unknown device',
        code: 'DEVICE_UNKNOWN',
      });
    request.device = device;
    return true;
  }
}

export const CurrentDevice = createParamDecorator(
  (_data: unknown, context: ExecutionContext): SyncDevice =>
    context.switchToHttp().getRequest<Required<DeviceRequest>>().device,
);
