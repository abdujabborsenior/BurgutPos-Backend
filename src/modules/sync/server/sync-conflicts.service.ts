import { Injectable, NotFoundException } from '@nestjs/common';
import { t } from '../../../common/i18n/t';
import type { AuthUser } from '../../../common/types/auth-user';
import { paginated } from '../../../common/types/paginated';
import { deviceLetter } from '../../../common/utils/order-number';
import { RealtimeService } from '../../realtime/realtime.service';
import type { ConflictListQueryDto } from '../dto/sync.dto';
import { SyncConflictsRepository } from '../repo/sync-conflicts.repository';
import { describeConflict } from './conflict-texts';

/** What two computers did differently, for a person to look at. */
@Injectable()
export class SyncConflictsService {
  constructor(
    private readonly conflicts: SyncConflictsRepository,
    private readonly realtime: RealtimeService,
  ) {}

  async list(query: ConflictListQueryDto) {
    const open = query.open ?? true;
    const [items, total] = await this.conflicts.list({
      open,
      page: query.page,
      limit: query.limit,
    });
    return paginated(
      items.map((conflict) => ({
        id: conflict.id,
        kind: conflict.kind,
        ...describeConflict(conflict),
        orderId: conflict.orderId,
        shiftId: conflict.shiftId,
        device: conflict.device
          ? {
              no: conflict.device.no,
              letter: deviceLetter(conflict.device.no),
              name: conflict.device.name,
            }
          : null,
        happenedAt: conflict.happenedAt,
        createdAt: conflict.createdAt,
        resolvedAt: conflict.resolvedAt,
        resolvedBy: conflict.resolvedBy
          ? {
              id: conflict.resolvedBy.id,
              fullName: conflict.resolvedBy.fullName,
            }
          : null,
      })),
      total,
      query.page,
      query.limit,
    );
  }

  async countOpen(): Promise<{ open: number }> {
    return { open: await this.conflicts.countOpen() };
  }

  /** «Проверено»: a person has dealt with it. */
  async resolve(id: number, actor: AuthUser): Promise<void> {
    if (!(await this.conflicts.resolve(id, actor.id)))
      throw new NotFoundException(t('Запись не найдена'));
    this.realtime.invalidate(['sync']);
  }
}
