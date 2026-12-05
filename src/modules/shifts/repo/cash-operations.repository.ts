import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import type { CashOperationType } from '../../../common/constants/enums';
import { likeContains } from '../../../common/utils/strings';
import { BaseRepository } from '../../../database/base.repository';
import { CashOperation } from '../entities/cash-operation.entity';

export interface CashOperationFilter {
  page: number;
  limit: number;
  search?: string;
  type?: CashOperationType;
  userId?: number;
  from?: string;
  /** Exclusive upper bound, local wall-clock time. */
  until?: string;
  timeZone: string;
}

@Injectable()
export class CashOperationsRepository extends BaseRepository<CashOperation> {
  constructor(dataSource: DataSource) {
    super(dataSource, CashOperation);
  }

  create(data: Partial<CashOperation>): Promise<CashOperation> {
    return this.repo.save(this.repo.create(data));
  }

  listByShift(shiftId: number): Promise<CashOperation[]> {
    return this.repo.find({
      where: { shiftId },
      relations: { createdBy: true },
      order: { createdAt: 'DESC' },
    });
  }

  /** Every cash operation of the period (all shifts) and its totals. */
  async list(filter: CashOperationFilter) {
    const qb = this.repo
      .createQueryBuilder('c')
      .leftJoin('c.createdBy', 'u')
      .addSelect(['u.id', 'u.fullName']);
    if (filter.type) qb.andWhere('c.type = :type', { type: filter.type });
    if (filter.userId)
      qb.andWhere('c.createdById = :userId', { userId: filter.userId });
    if (filter.search) {
      qb.andWhere('(c.comment ILIKE :search OR u.fullName ILIKE :search)', {
        search: likeContains(filter.search),
      });
    }
    if (filter.from) {
      qb.andWhere(`c.createdAt >= CAST(:from AS timestamp) AT TIME ZONE :tz`, {
        from: filter.from,
        tz: filter.timeZone,
      });
    }
    if (filter.until) {
      qb.andWhere(`c.createdAt < CAST(:until AS timestamp) AT TIME ZONE :tz`, {
        until: filter.until,
        tz: filter.timeZone,
      });
    }
    const totals = await qb
      .clone()
      .select(`COALESCE(SUM(c.amount) FILTER (WHERE c.type = 'IN'), 0)`, 'in')
      .addSelect(
        `COALESCE(SUM(c.amount) FILTER (WHERE c.type = 'OUT'), 0)`,
        'out',
      )
      .addSelect(`COUNT(*) FILTER (WHERE c.type = 'IN')::int`, 'in_count')
      .addSelect(`COUNT(*) FILTER (WHERE c.type = 'OUT')::int`, 'out_count')
      .getRawOne<{
        in: string;
        out: string;
        in_count: number;
        out_count: number;
      }>();
    const [items, total] = await qb
      .orderBy('c.createdAt', 'DESC')
      .addOrderBy('c.id', 'DESC')
      .skip((filter.page - 1) * filter.limit)
      .take(filter.limit)
      .getManyAndCount();
    return {
      items,
      total,
      totals: {
        in: Number(totals?.in ?? 0),
        out: Number(totals?.out ?? 0),
        inCount: Number(totals?.in_count ?? 0),
        outCount: Number(totals?.out_count ?? 0),
      },
    };
  }
}
