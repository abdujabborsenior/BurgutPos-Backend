import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AppConfig } from '../../config/configuration';
import type { AuthUser } from '../../common/types/auth-user';
import { paginated } from '../../common/types/paginated';
import { optionalDateRange } from '../../common/utils/date-range';
import {
  AUDIT_ACTION_LABELS,
  AUDIT_ACTIONS,
  type AuditAction,
} from './audit.actions';
import type { AuditListQueryDto } from './dto/audit.dto';
import { AuditRepository } from './repo/audit.repository';

export interface AuditEntry {
  action: AuditAction;
  summary: string;
  entityType?: string;
  entityId?: number;
  details?: Record<string, unknown>;
}

/**
 * Журнал событий. `record()` writes inside the caller's transaction, so a
 * line exists exactly when the action it describes was committed.
 */
@Injectable()
export class AuditService {
  private readonly timeZone: string;

  constructor(
    private readonly events: AuditRepository,
    config: ConfigService,
  ) {
    this.timeZone = config.getOrThrow<AppConfig>('app').timezone;
  }

  async record(actor: AuthUser | null, entry: AuditEntry): Promise<void> {
    await this.events.insert({
      actorId: actor?.id ?? null,
      actorName: actor?.fullName ?? 'Система', // i18n-ignore — stored in the log
      action: entry.action,
      entityType: entry.entityType ?? null,
      entityId: entry.entityId ?? null,
      summary: entry.summary.slice(0, 1000),
      details: entry.details ?? null,
    });
  }

  async list(query: AuditListQueryDto) {
    const range = optionalDateRange(query);
    const [items, total] = await this.events.list({
      page: query.page,
      limit: query.limit,
      search: query.search,
      action: query.action,
      actorId: query.actorId,
      from: range.from,
      until: range.until,
      timeZone: this.timeZone,
    });
    return paginated(
      items.map((event) => ({
        id: event.id,
        createdAt: event.createdAt,
        action: event.action,
        actionLabel:
          AUDIT_ACTION_LABELS[event.action as AuditAction] ?? event.action,
        actor:
          event.actorId !== null
            ? { id: event.actorId, fullName: event.actorName }
            : null,
        actorName: event.actorName,
        entityType: event.entityType,
        entityId: event.entityId,
        summary: event.summary,
      })),
      total,
      query.page,
      query.limit,
    );
  }

  /** Everything written about the given records — a record's own history. */
  forEntities(refs: { type: string; id: number }[]) {
    return this.events.forEntities(refs);
  }

  /** What the filters offer: every kind of event and everyone in the log. */
  async filters() {
    return {
      actions: AUDIT_ACTIONS.map((key) => ({
        value: key,
        label: AUDIT_ACTION_LABELS[key],
      })),
      actors: await this.events.actors(),
    };
  }
}
