import { Injectable } from '@nestjs/common';
import { DataSource, IsNull } from 'typeorm';
import { BaseRepository } from '../../../database/base.repository';
import { ConflictKind, SyncConflict } from '../entities/sync-conflict.entity';

export type NewConflict = Pick<
  SyncConflict,
  'kind' | 'deviceNo' | 'orderId' | 'shiftId' | 'details' | 'happenedAt'
>;

@Injectable()
export class SyncConflictsRepository extends BaseRepository<SyncConflict> {
  constructor(dataSource: DataSource) {
    super(dataSource, SyncConflict);
  }

  async insertMany(rows: NewConflict[]): Promise<void> {
    const fresh: NewConflict[] = [];
    // A day's work comes in several batches: the closed shift is counted
    // again with each, but it is one story — from the first to the last.
    for (const row of rows) if (!(await this.continues(row))) fresh.push(row);
    if (fresh.length)
      await this.repo.save(fresh.map((row) => this.repo.create(row)));
  }

  private async continues(row: NewConflict): Promise<boolean> {
    if (row.kind !== ConflictKind.ShiftRecounted) return false;
    const updated = await this.query(
      `UPDATE sync_conflicts SET details = jsonb_set(details, '{after}', $3::jsonb)
        WHERE kind = $1 AND shift_id = $2 AND resolved_at IS NULL RETURNING id`,
      [row.kind, row.shiftId, JSON.stringify(row.details.after)],
    );
    return updated.length > 0;
  }

  /** Two orders at one table stop being news when they are no longer two. */
  private static readonly CURRENT = `(c.kind <> '${ConflictKind.TableTwoOrders}'
    OR EXISTS (SELECT 1 FROM orders o WHERE o.id = c.order_id AND o.parallel))`;

  countOpen(): Promise<number> {
    return this.repo
      .createQueryBuilder('c')
      .where('c.resolvedAt IS NULL')
      .andWhere(SyncConflictsRepository.CURRENT)
      .getCount();
  }

  list(filter: {
    open: boolean;
    page: number;
    limit: number;
  }): Promise<[SyncConflict[], number]> {
    return this.repo
      .createQueryBuilder('c')
      .leftJoinAndSelect('c.device', 'd')
      .leftJoin('c.resolvedBy', 'u')
      .addSelect(['u.id', 'u.fullName'])
      .where(
        filter.open
          ? `c.resolvedAt IS NULL AND ${SyncConflictsRepository.CURRENT}`
          : 'c.resolvedAt IS NOT NULL',
      )
      .orderBy('c.createdAt', 'DESC')
      .addOrderBy('c.id', 'DESC')
      .skip((filter.page - 1) * filter.limit)
      .take(filter.limit)
      .getManyAndCount();
  }

  async resolve(id: number, userId: number): Promise<boolean> {
    const result = await this.repo.update(
      { id, resolvedAt: IsNull() },
      { resolvedAt: new Date(), resolvedById: userId },
    );
    return (result.affected ?? 0) > 0;
  }
}
