import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  DEFAULT_ROLES,
  exclusiveIn,
  normalizePermissions,
  permissionCatalog,
} from '../../common/constants/permissions';
import type { AuthUser } from '../../common/types/auth-user';
import { TransactionService } from '../../database/transaction/transaction.service';
import { AuditAction } from '../audit/audit.actions';
import { AuditService } from '../audit/audit.service';
import { SettingsService } from '../settings/settings.service';
import type { CreateRoleDto, UpdateRoleDto } from './dto/role.dto';
import type { Role } from './entities/role.entity';
import { RolesRepository } from './repo/roles.repository';

@Injectable()
export class RolesService {
  constructor(
    private readonly roles: RolesRepository,
    private readonly tx: TransactionService,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
  ) {}

  /** Every role — roles are not archived: one in use is kept, an unused one is deleted. */
  async list() {
    return { items: await this.roles.listWithUsage() };
  }

  /** The role editor's switches; the waiter's commission is part of two texts. */
  async permissionsCatalog() {
    const settings = await this.settings.get();
    return { items: permissionCatalog(settings.waiterCommissionPercent) };
  }

  /**
   * «Управление остатками» and «Только дашборд» are chosen on their own: such
   * a role holds exactly one permission.
   */
  private permissionsFor(input: string[]) {
    const exclusive = exclusiveIn(input);
    if (exclusive.length && input.length > 1) {
      const catalog = permissionCatalog(0);
      const label =
        catalog.find((item) => item.key === exclusive[0])?.label ?? '';
      throw new BadRequestException(
        `«${label}» несовместимо с другими правами — выбирается отдельно`,
      );
    }
    return normalizePermissions(input);
  }

  async getById(id: number): Promise<Role> {
    const role = await this.roles.findById(id);
    if (!role) throw new NotFoundException('Роль не найдена');
    return role;
  }

  async create(dto: CreateRoleDto, actor: AuthUser): Promise<Role> {
    if (await this.roles.nameExists(dto.name)) {
      throw new ConflictException('Роль с таким названием уже существует');
    }
    const permissions = this.permissionsFor(dto.permissions);
    return this.tx.run(async () => {
      const role = await this.roles.create({
        name: dto.name,
        description: dto.description ?? null,
        permissions,
        createdById: actor.id,
      });
      await this.audit.record(actor, {
        action: AuditAction.RoleCreate,
        entityType: 'role',
        entityId: role.id,
        summary: `Создана роль «${role.name}» (прав доступа: ${permissions.length})`,
      });
      return role;
    });
  }

  async update(id: number, dto: UpdateRoleDto, actor: AuthUser): Promise<Role> {
    const before = await this.getById(id);
    if (dto.name && (await this.roles.nameExists(dto.name, id))) {
      throw new ConflictException('Роль с таким названием уже существует');
    }
    const permissions =
      dto.permissions !== undefined
        ? this.permissionsFor(dto.permissions)
        : undefined;
    await this.tx.run(async () => {
      await this.roles.update(id, {
        ...(dto.name !== undefined ? { name: dto.name } : {}),
        ...(dto.description !== undefined
          ? { description: dto.description || null }
          : {}),
        ...(permissions !== undefined ? { permissions } : {}),
      });
      const changes: string[] = [];
      if (dto.name !== undefined && dto.name !== before.name)
        changes.push(`название «${before.name}» → «${dto.name}»`);
      if (permissions !== undefined) {
        const catalog = permissionCatalog(0);
        const label = (key: string) =>
          (catalog.find((item) => item.key === key)?.label ?? key).replace(
            / \(0%\)$/,
            '',
          );
        const added = permissions.filter(
          (key) => !before.permissions.includes(key),
        );
        const removed = before.permissions.filter(
          (key) => !permissions.includes(key as (typeof permissions)[number]),
        );
        if (added.length)
          changes.push(`добавлены: ${added.map(label).join(', ')}`);
        if (removed.length)
          changes.push(`убраны: ${removed.map(label).join(', ')}`);
      }
      if (changes.length) {
        await this.audit.record(actor, {
          action: AuditAction.RoleUpdate,
          entityType: 'role',
          entityId: id,
          summary: `Роль «${dto.name ?? before.name}»: ${changes.join('; ')}`,
        });
      }
    });
    return this.getById(id);
  }

  async delete(id: number, actor: AuthUser): Promise<void> {
    await this.tx.run(async () => {
      const role = await this.getById(id);
      const usersCount = await this.roles.usersCount(id);
      if (usersCount > 0) {
        throw new ConflictException(
          `Роль назначена сотрудникам (${usersCount}). Сначала назначьте им другую роль`,
        );
      }
      await this.roles.delete(id);
      await this.audit.record(actor, {
        action: AuditAction.RoleDelete,
        entityType: 'role',
        entityId: id,
        summary: `Удалена роль «${role.name}»`,
      });
    });
  }

  /** Creates the default roles on a fresh installation. */
  async ensureDefaults(): Promise<void> {
    if ((await this.roles.count()) > 0) return;
    for (const role of DEFAULT_ROLES) {
      // Created by the system itself: there is nobody signed in yet.
      await this.roles.create({ ...role, createdById: null });
    }
  }
}
