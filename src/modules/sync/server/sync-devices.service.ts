import { Injectable, NotFoundException } from '@nestjs/common';
import { inRussian, t } from '../../../common/i18n/t';
import type { AuthUser } from '../../../common/types/auth-user';
import { MAX_DEVICE_NO } from '../../../common/utils/device-ids';
import { deviceLetter } from '../../../common/utils/order-number';
import { TransactionService } from '../../../database/transaction/transaction.service';
import { AuditAction } from '../../audit/audit.actions';
import { AuditService } from '../../audit/audit.service';
import { generateSecret, hashSecret } from '../../auth/refresh-token';
import { RealtimeService } from '../../realtime/realtime.service';
import type { RegisterDeviceDto, RenameDeviceDto } from '../dto/sync.dto';
import { SyncDevicesRepository } from '../repo/sync-devices.repository';
import { SyncMarksRepository } from '../repo/sync-marks.repository';

/** «Компьютеры» — the desktop computers that keep a copy of the database. */
@Injectable()
export class SyncDevicesService {
  constructor(
    private readonly devices: SyncDevicesRepository,
    private readonly marks: SyncMarksRepository,
    private readonly audit: AuditService,
    private readonly tx: TransactionService,
    private readonly realtime: RealtimeService,
  ) {}

  async list() {
    const devices = await this.devices.list();
    return devices.map((device) => ({
      no: device.no,
      letter: deviceLetter(device.no),
      name: device.name,
      platform: device.platform,
      appVersion: device.appVersion,
      registeredBy: device.registeredBy
        ? {
            id: device.registeredBy.id,
            fullName: device.registeredBy.fullName,
          }
        : null,
      createdAt: device.createdAt,
      lastSeenAt: device.lastSeenAt,
      lastMergeAt: device.lastMergeAt,
      revokedAt: device.revokedAt,
    }));
  }

  /** The token is shown once, to the computer itself. */
  async register(
    dto: RegisterDeviceDto,
    actor: AuthUser,
  ): Promise<{ deviceNo: number; letter: string; token: string }> {
    const token = generateSecret();
    const name = dto.name ?? t('Компьютер');
    const no = await this.tx.run(async () => {
      const no = await this.devices.register(dto.previousNo ?? null, {
        name,
        tokenHash: hashSecret(token),
        platform: dto.platform ?? null,
        appVersion: dto.appVersion ?? null,
        registeredById: actor.id,
      });
      // Its ids would not fit into the integer columns (see MAX_DEVICE_NO).
      if (no > MAX_DEVICE_NO)
        throw new Error(`No free number for a new computer (${no})`);
      await this.audit.record(
        actor,
        inRussian(() => ({
          action: AuditAction.DeviceAdd,
          summary: t('Компьютер «{name}» ({letter}) подключён', {
            name,
            letter: deviceLetter(no),
          }),
          entityType: 'device',
          entityId: no,
        })),
      );
      return no;
    });
    this.realtime.invalidate(['sync']);
    return { deviceNo: no, letter: deviceLetter(no), token };
  }

  async rename(no: number, { name }: RenameDeviceDto): Promise<void> {
    if (!(await this.devices.find(no)))
      throw new NotFoundException(t('Компьютер не найден'));
    await this.devices.update(no, { name });
    this.realtime.invalidate(['sync']);
  }

  /** The computer can neither read nor send any more; what it sent stays. */
  async revoke(no: number, actor: AuthUser): Promise<void> {
    await this.tx.run(async () => {
      const device = await this.devices.find(no);
      if (!device || !(await this.devices.revoke(no)))
        throw new NotFoundException(t('Компьютер не найден'));
      // The others must not take it for one of theirs any more.
      await this.marks.changeIslandSecret();
      await this.audit.record(
        actor,
        inRussian(() => ({
          action: AuditAction.DeviceRemove,
          summary: t('Компьютер «{name}» ({letter}) отключён', {
            name: device.name,
            letter: deviceLetter(no),
          }),
          entityType: 'device',
          entityId: no,
        })),
      );
    });
    this.realtime.invalidate(['sync']);
  }
}
