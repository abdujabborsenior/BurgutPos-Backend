import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import type { QueryDeepPartialEntity } from 'typeorm/query-builder/QueryPartialEntity';
import { likeContains } from '../../../common/utils/strings';
import { BaseRepository } from '../../../database/base.repository';
import { AuditEvent } from '../entities/audit-event.entity';

export interface AuditFilter {
  page: number;
  limit: number;
  search?: string;
  action?: string;
  actorId?: number;
  from?: string;
  /** Exclusive upper bound, local wall-clock time. */
  until?: string;
  timeZone: string;
}

@Injectable()
export class AuditRepository extends BaseRepository<AuditEvent> {
  constructor(dataSource: DataSource) {
    super(dataSource, AuditEvent);
  }

  async insert(row: Partial<AuditEvent>): Promise<void> {
    await this.repo.insert(row as QueryDeepPartialEntity<AuditEvent>);
  }

  async list(filter: AuditFilter): Promise<[AuditEvent[], number]> {
    const qb = this.repo.createQueryBuilder('e');
    if (filter.action)
      qb.andWhere('e.action = :action', { action: filter.action });
    if (filter.actorId)
      qb.andWhere('e.actorId = :actorId', { actorId: filter.actorId });
    if (filter.search) {
      qb.andWhere('(e.summary ILIKE :search OR e.actorName ILIKE :search)', {
        search: likeContains(filter.search),
      });
    }
    if (filter.from) {
      qb.andWhere(`e.createdAt >= CAST(:from AS timestamp) AT TIME ZONE :tz`, {
        from: filter.from,
        tz: filter.timeZone,
      });
    }
    if (filter.until) {
      qb.andWhere(`e.createdAt < CAST(:until AS timestamp) AT TIME ZONE :tz`, {
        until: filter.until,
        tz: filter.timeZone,
      });
    }
    qb.orderBy('e.createdAt', 'DESC')
      .addOrderBy('e.id', 'DESC')
      .skip((filter.page - 1) * filter.limit)
      .take(filter.limit);
    return qb.getManyAndCount();
  }

  /** Everything written about the given records, oldest first. */
  async forEntities(
    refs: { type: string; id: number }[],
  ): Promise<AuditEvent[]> {
    if (!refs.length) return [];
    const qb = this.repo.createQueryBuilder('e');
    refs.forEach((ref, index) =>
      qb.orWhere(
        `(e.entityType = :type${index} AND e.entityId = :id${index})`,
        {
          [`type${index}`]: ref.type,
          [`id${index}`]: ref.id,
        },
      ),
    );
    return qb.orderBy('e.createdAt', 'ASC').addOrderBy('e.id', 'ASC').getMany();
  }

  /** People who appear in the log — the «Сотрудник» filter. */
  async actors(): Promise<{ id: number; fullName: string }[]> {
    const rows = await this.query<{ id: number; full_name: string }>(
      `SELECT DISTINCT ON (e.actor_id) e.actor_id AS id,
              COALESCE(u.full_name, e.actor_name) AS full_name
         FROM audit_events e
         LEFT JOIN users u ON u.id = e.actor_id
        WHERE e.actor_id IS NOT NULL
        ORDER BY e.actor_id`,
    );
    return rows
      .map((row) => ({ id: Number(row.id), fullName: row.full_name }))
      .sort((a, b) => a.fullName.localeCompare(b.fullName, 'ru'));
  }
}
