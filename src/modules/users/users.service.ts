import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { PaySchedule } from '../../common/constants/enums';
import { describePaySchedule, formatSum } from '../../common/constants/labels';
import {
  ALL_PERMISSIONS,
  DEFAULT_WAITER_PERCENT,
  normalizePermissions,
} from '../../common/constants/permissions';
import { AppEvent, type UserAccessRevokedEvent } from '../../common/events';
import { inRussian, t } from '../../common/i18n/t';
import type { AuthUser } from '../../common/types/auth-user';
import { paginated } from '../../common/types/paginated';
import {
  formatDateKey,
  isDateKey,
  todayInTimeZone,
} from '../../common/utils/dates';
import { compare } from '../../common/utils/money';
import { hashPassword, verifyPassword } from '../../common/utils/password';
import { isForeignKeyViolation } from '../../common/utils/pg-errors';
import type { AppConfig } from '../../config/configuration';
import { TransactionService } from '../../database/transaction/transaction.service';
import { AuditAction } from '../audit/audit.actions';
import { AuditService } from '../audit/audit.service';
import { RolesService } from '../roles/roles.service';
import type {
  CreateUserDto,
  UpdateUserDto,
  UserListQueryDto,
  UserOptionsQueryDto,
} from './dto/user.dto';
import type { User } from './entities/user.entity';
import { UsersRepository } from './repo/users.repository';

export interface UserView {
  id: number;
  fullName: string;
  login: string;
  phone: string | null;
  role: { id: number; name: string; permissionsCount: number } | null;
  /** The waiter's share, % of dine-in sales (changed by the superadmin only). */
  waiterPercent: number;
  /** Pay terms (changed by the superadmin only). */
  paySchedule: PaySchedule;
  payPeriodDays: number | null;
  payRate: number;
  paySince: string;
  isActive: boolean;
  lastLoginAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

/** "6" / "6,5" — a percent as people write it. */
const formatPercent = (value: number) => String(value).replace('.', ',');

type PayTerms = Pick<
  User,
  'paySchedule' | 'payPeriodDays' | 'payRate' | 'paySince'
>;

export interface UserOption {
  id: number;
  fullName: string;
  roleName: string | null;
}

@Injectable()
export class UsersService {
  private readonly logger = new Logger(UsersService.name);
  private readonly timeZone: string;

  constructor(
    private readonly users: UsersRepository,
    private readonly roles: RolesService,
    private readonly tx: TransactionService,
    private readonly events: EventEmitter2,
    private readonly audit: AuditService,
    config: ConfigService,
  ) {
    this.timeZone = config.getOrThrow<AppConfig>('app').timezone;
  }

  static toView(user: User): UserView {
    return {
      id: user.id,
      fullName: user.fullName,
      login: user.login,
      phone: user.phone,
      role: user.role
        ? {
            id: user.role.id,
            name: user.role.name,
            // What the role actually grants, implied permissions included.
            permissionsCount: normalizePermissions(user.role.permissions)
              .length,
          }
        : null,
      waiterPercent: user.waiterPercent,
      paySchedule: user.paySchedule,
      payPeriodDays: user.payPeriodDays,
      payRate: user.payRate,
      paySince: user.paySince,
      isActive: user.isActive,
      lastLoginAt: user.lastLoginAt,
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
    };
  }

  async list(query: UserListQueryDto) {
    const [items, total] = await this.users.list({
      page: query.page,
      limit: query.limit,
      search: query.search,
      status: query.status,
      roleId: query.roleId,
      sortBy: query.sortBy,
      sortOrder: query.sortOrder ?? 'ASC',
    });
    const counts = await this.users.countByStatus();
    return {
      ...paginated(
        items.map((user) => ({
          ...UsersService.toView(user),
          createdBy: user.createdBy,
        })),
        total,
        query.page,
        query.limit,
      ),
      counts,
      /** Denominator of the "7/27" badge. */
      permissionsTotal: ALL_PERMISSIONS.length,
    };
  }

  async getById(id: number): Promise<UserView> {
    const user = await this.users.findByIdWithRole(id);
    if (!user || user.isSuperadmin) {
      throw new NotFoundException(t('Сотрудник не найден'));
    }
    return UsersService.toView(user);
  }

  async options(query: UserOptionsQueryDto): Promise<UserOption[]> {
    const users = await this.users.findOptionsWithPermission(query.permission);
    return users.map((user) => ({
      id: user.id,
      fullName: user.fullName,
      roleName: user.role?.name ?? null,
    }));
  }

  async create(dto: CreateUserDto, actor: AuthUser): Promise<UserView> {
    const waiterPercent = dto.waiterPercent ?? DEFAULT_WAITER_PERCENT;
    this.assertCanSetWaiterPercent(
      actor,
      DEFAULT_WAITER_PERCENT,
      waiterPercent,
    );
    const defaults: PayTerms = {
      paySchedule: PaySchedule.Daily,
      payPeriodDays: null,
      payRate: 0,
      paySince: todayInTimeZone(this.timeZone),
    };
    const pay = this.resolvePayTerms(dto, defaults);
    this.assertCanSetPayTerms(actor, defaults, pay);
    const id = await this.tx.run(async () => {
      await this.roles.getById(dto.roleId);
      if (await this.users.loginExists(dto.login)) {
        throw new ConflictException(t('Этот логин уже занят'));
      }
      const user = await this.users.create({
        fullName: dto.fullName,
        login: dto.login,
        passwordHash: await hashPassword(dto.password),
        phone: dto.phone ?? null,
        roleId: dto.roleId,
        waiterPercent,
        ...pay,
        isActive: dto.isActive ?? true,
        isSuperadmin: false,
        createdById: actor.id,
      });
      const role = await this.roles.getById(dto.roleId);
      await this.audit.record(
        actor,
        inRussian(() => ({
          action: AuditAction.UserCreate,
          entityType: 'user',
          entityId: user.id,
          summary: `Добавлен сотрудник ${dto.fullName} (логин ${dto.login}, роль «${role.name}», процент официанта ${formatPercent(waiterPercent)}%, зарплата ${describePaySchedule(pay.paySchedule, pay.payPeriodDays)}${
            pay.payRate > 0 ? `, ставка ${formatSum(pay.payRate)}` : ''
          })`,
        })),
      );
      return user.id;
    });
    return this.getById(id);
  }

  async update(
    id: number,
    dto: UpdateUserDto,
    actor: AuthUser,
  ): Promise<UserView> {
    await this.tx.run(async () => {
      const user = await this.users.findByIdWithRole(id);
      if (!user || user.isSuperadmin) {
        throw new NotFoundException(t('Сотрудник не найден'));
      }
      if (dto.waiterPercent !== undefined) {
        this.assertCanSetWaiterPercent(
          actor,
          user.waiterPercent,
          dto.waiterPercent,
        );
      }
      const pay = this.resolvePayTerms(dto, user);
      this.assertCanSetPayTerms(actor, user, pay);
      if (dto.isActive === false && id === actor.id) {
        throw new BadRequestException(
          t('Нельзя деактивировать собственную учётную запись'),
        );
      }
      if (dto.roleId !== undefined) await this.roles.getById(dto.roleId);
      if (
        dto.login !== undefined &&
        (await this.users.loginExists(dto.login, id))
      ) {
        throw new ConflictException(t('Этот логин уже занят'));
      }

      const patch: Partial<User> = {};
      if (dto.fullName !== undefined) patch.fullName = dto.fullName;
      if (dto.login !== undefined) patch.login = dto.login;
      if (dto.phone !== undefined) patch.phone = dto.phone || null;
      if (dto.roleId !== undefined) patch.roleId = dto.roleId;
      if (dto.isActive !== undefined) patch.isActive = dto.isActive;
      if (dto.waiterPercent !== undefined) {
        patch.waiterPercent = dto.waiterPercent;
      }
      if (this.payTermsChanges(user, pay).length) Object.assign(patch, pay);
      if (dto.password !== undefined) {
        patch.passwordHash = await hashPassword(dto.password);
      }
      if (Object.keys(patch).length) await this.users.update(id, patch);
      await this.auditUpdate(user, dto, pay, actor);

      const credentialsChanged =
        dto.password !== undefined ||
        (dto.login !== undefined && dto.login !== user.login);
      if (credentialsChanged || dto.isActive === false) {
        this.revokeAccessAfterCommit({
          userId: id,
          exceptSessionId: id === actor.id ? actor.sessionId : undefined,
        });
      }
    });
    return this.getById(id);
  }

  /**
   * The waiter's percent is money paid out, so only the superadmin sets it.
   * Anyone else may send it back unchanged (the form always holds it).
   */
  private assertCanSetWaiterPercent(
    actor: AuthUser,
    current: number,
    next: number,
  ): void {
    if (actor.isSuperadmin || compare(current, next) === 0) return;
    throw new ForbiddenException(
      t('Процент официанта может изменить только суперадмин'),
    );
  }

  /**
   * The pay terms after the change: what the form sent over what there was.
   * Only «раз в N дней» keeps its N — the other schedules drop it.
   */
  private resolvePayTerms(dto: Partial<PayTerms>, current: PayTerms): PayTerms {
    const paySchedule = dto.paySchedule ?? current.paySchedule;
    const payPeriodDays =
      paySchedule === PaySchedule.Days
        ? (dto.payPeriodDays ?? current.payPeriodDays)
        : null;
    if (paySchedule === PaySchedule.Days && !payPeriodDays) {
      throw new BadRequestException(
        t('Укажите, раз в сколько дней выплачивается зарплата'),
      );
    }
    const paySince = dto.paySince ?? current.paySince;
    // The DTO checks the shape only: «2026-02-31» passes it.
    if (!isDateKey(paySince)) {
      throw new BadRequestException(t('Некорректная дата начала учёта'));
    }
    return {
      paySchedule,
      payPeriodDays,
      payRate: dto.payRate ?? current.payRate,
      paySince,
    };
  }

  /**
   * «зарплата ежедневно → раз в 20 дн.; ставка 0 сум → 2 000 000 сум» — for
   * the log, so always in Russian.
   */
  private payTermsChanges(before: PayTerms, after: PayTerms): string[] {
    return inRussian(() => {
      const changes: string[] = [];
      const schedule = (terms: PayTerms) =>
        describePaySchedule(terms.paySchedule, terms.payPeriodDays);
      if (schedule(before) !== schedule(after))
        changes.push(`зарплата ${schedule(before)} → ${schedule(after)}`);
      if (compare(before.payRate, after.payRate) !== 0)
        changes.push(
          `ставка ${formatSum(before.payRate)} → ${formatSum(after.payRate)}`,
        );
      if (before.paySince !== after.paySince)
        changes.push(
          `учёт зарплаты с ${formatDateKey(before.paySince)} → ${formatDateKey(after.paySince)}`,
        );
      return changes;
    });
  }

  /** Pay terms are money paid out: the same rule as the waiter's percent. */
  private assertCanSetPayTerms(
    actor: AuthUser,
    before: PayTerms,
    after: PayTerms,
  ): void {
    if (actor.isSuperadmin || !this.payTermsChanges(before, after).length) {
      return;
    }
    throw new ForbiddenException(
      t('Условия оплаты сотрудника может изменить только суперадмин'),
    );
  }

  /** One line per kind of change: the password is a separate event. */
  private async auditUpdate(
    user: User,
    dto: UpdateUserDto,
    pay: PayTerms,
    actor: AuthUser,
  ) {
    const role =
      dto.roleId !== undefined && dto.roleId !== user.roleId
        ? await this.roles.getById(dto.roleId)
        : null;
    // The log is one journal, in Russian whatever the request's language.
    const changes = inRussian(() => {
      const list: string[] = [];
      if (dto.fullName !== undefined && dto.fullName !== user.fullName)
        list.push(`имя «${user.fullName}» → «${dto.fullName}»`);
      if (dto.login !== undefined && dto.login !== user.login)
        list.push(`логин ${user.login} → ${dto.login}`);
      if (dto.phone !== undefined && (dto.phone || null) !== user.phone)
        list.push(`телефон ${dto.phone || '—'}`);
      if (role) list.push(`роль «${user.role?.name ?? '—'}» → «${role.name}»`);
      if (dto.isActive !== undefined && dto.isActive !== user.isActive)
        list.push(dto.isActive ? 'снова активен' : 'деактивирован');
      if (
        dto.waiterPercent !== undefined &&
        compare(dto.waiterPercent, user.waiterPercent) !== 0
      )
        list.push(
          `процент официанта ${formatPercent(user.waiterPercent)}% → ${formatPercent(dto.waiterPercent)}%`,
        );
      list.push(...this.payTermsChanges(user, pay));
      return list;
    });
    if (changes.length) {
      await this.audit.record(
        actor,
        inRussian(() => ({
          action: AuditAction.UserUpdate,
          entityType: 'user',
          entityId: user.id,
          summary: `Сотрудник ${dto.fullName ?? user.fullName}: ${changes.join('; ')}`,
        })),
      );
    }
    if (dto.password !== undefined) {
      await this.audit.record(
        actor,
        inRussian(() => ({
          action: AuditAction.UserPassword,
          entityType: 'user',
          entityId: user.id,
          summary:
            user.id === actor.id
              ? `${user.fullName} сменил(а) свой пароль`
              : `Установлен новый пароль сотруднику ${user.fullName}`,
        })),
      );
    }
  }

  async delete(id: number, actor: AuthUser): Promise<void> {
    if (id === actor.id) {
      throw new BadRequestException(
        t('Нельзя удалить собственную учётную запись'),
      );
    }
    const user = await this.users.findByIdWithRole(id);
    if (!user || user.isSuperadmin) {
      throw new NotFoundException(t('Сотрудник не найден'));
    }
    try {
      await this.tx.run(async () => {
        await this.users.delete(id);
        await this.audit.record(
          actor,
          inRussian(() => ({
            action: AuditAction.UserDelete,
            entityType: 'user',
            summary: `Сотрудник ${user.fullName} (логин ${user.login}) удалён навсегда`,
          })),
        );
      });
    } catch (error) {
      if (isForeignKeyViolation(error)) {
        throw new ConflictException(
          t(
            'Сотрудник связан с заказами или операциями. Деактивируйте его вместо удаления',
          ),
        );
      }
      throw error;
    }
    this.revokeAccessAfterCommit({ userId: id });
  }

  // ───────────────────────── Authentication helpers ─────────────────────────

  findForLogin(login: string): Promise<User | null> {
    return this.users.findWithSecretByLogin(login);
  }

  findIdentity(id: number): Promise<User | null> {
    return this.users.findByIdWithRole(id);
  }

  markLoggedIn(id: number): Promise<void> {
    return this.users.touchLastLogin(id);
  }

  setPasswordHash(id: number, passwordHash: string): Promise<void> {
    return this.users.update(id, { passwordHash });
  }

  static toAuthUser(user: User, sessionId: string): AuthUser {
    return {
      id: user.id,
      fullName: user.fullName,
      login: user.login,
      isSuperadmin: user.isSuperadmin,
      roleId: user.roleId,
      roleName: user.isSuperadmin ? t('Суперадмин') : (user.role?.name ?? null),
      permissions: user.isSuperadmin
        ? ALL_PERMISSIONS
        : normalizePermissions(user.role?.permissions ?? []),
      sessionId,
    };
  }

  /** True when the user holds the permission through their role (no superadmin bypass). */
  async isActiveWithPermission(
    userId: number,
    permission: string,
  ): Promise<boolean> {
    const user = await this.users.findByIdWithRole(userId);
    if (!user || !user.isActive || user.isSuperadmin) return false;
    return normalizePermissions(user.role?.permissions ?? []).includes(
      permission as AuthUser['permissions'][number],
    );
  }

  /**
   * The name of an employee who can be named in a record (an active account,
   * not the system superadmin) — null when there is no such employee.
   */
  async getActiveEmployeeName(userId: number): Promise<string | null> {
    const user = await this.users.findByIdWithRole(userId);
    if (!user || !user.isActive || user.isSuperadmin) return null;
    return user.fullName;
  }

  /**
   * The share an order's waiter earns, snapshotted when the order is paid.
   * No waiter — nobody earns it.
   */
  async getWaiterPercent(userId: number | null): Promise<number> {
    if (userId === null) return 0;
    const user = await this.users.findByIdWithRole(userId);
    return user?.waiterPercent ?? 0;
  }

  async getFullName(userId: number): Promise<string | null> {
    const user = await this.users.findByIdWithRole(userId);
    return user?.fullName ?? null;
  }

  /**
   * Keeps the superadmin account in sync with .env on every boot:
   * login, display name and password always match the environment.
   */
  async syncSuperadmin(config: {
    login: string;
    password: string;
    fullName: string;
  }): Promise<void> {
    await this.tx.run(async () => {
      const existing = await this.users.findSuperadminWithSecret();
      if (!existing) {
        if (await this.users.loginExists(config.login)) {
          throw new Error(
            `SUPERADMIN_LOGIN "${config.login}" is already used by a regular user`,
          );
        }
        await this.users.create({
          fullName: config.fullName,
          login: config.login,
          passwordHash: await hashPassword(config.password),
          isSuperadmin: true,
          isActive: true,
          roleId: null,
        });
        this.logger.log(`Superadmin "${config.login}" created`);
        return;
      }

      const patch: Partial<User> = {};
      if (existing.login !== config.login) {
        if (await this.users.loginExists(config.login, existing.id)) {
          throw new Error(
            `SUPERADMIN_LOGIN "${config.login}" is already used by a regular user`,
          );
        }
        patch.login = config.login;
      }
      if (existing.fullName !== config.fullName)
        patch.fullName = config.fullName;
      if (!existing.isActive) patch.isActive = true;
      if (!(await verifyPassword(config.password, existing.passwordHash))) {
        patch.passwordHash = await hashPassword(config.password);
      }
      if (!Object.keys(patch).length) return;

      await this.users.update(existing.id, patch);
      if (patch.passwordHash || patch.login) {
        this.revokeAccessAfterCommit({ userId: existing.id });
      }
      this.logger.log('Superadmin credentials synchronised with environment');
    });
  }

  private revokeAccessAfterCommit(event: UserAccessRevokedEvent): void {
    this.tx.afterCommit(() => {
      this.events.emit(AppEvent.UserAccessRevoked, event);
    });
  }
}
