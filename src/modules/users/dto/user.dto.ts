import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { PaySchedule } from '../../../common/constants/enums';
import { ALL_PERMISSIONS } from '../../../common/constants/permissions';
import {
  ToBoolean,
  Trim,
} from '../../../common/decorators/transform.decorators';
import {
  ARCHIVE_STATUSES,
  type ArchiveStatus,
  PaginationQueryDto,
} from '../../../common/dto/pagination-query.dto';
import type { UserSortKey } from '../repo/users.repository';
import { tk } from '../../../common/i18n/t';

const LOGIN_RE = /^[A-Za-z0-9._-]+$/;
const PHONE_RE = /^\+?[0-9\s()-]{7,20}$/;
const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** The largest fixed pay for one period. */
export const MAX_PAY_RATE = 1_000_000_000;

/**
 * Pay terms of an employee — superadmin only, like the waiter's percent: the
 * service refuses a change from anyone else (the form may send them back
 * unchanged).
 */
class PayTermsDto {
  @IsOptional()
  @IsEnum(PaySchedule, {
    message: tk('Выберите, как часто выплачивается зарплата'),
  })
  paySchedule?: PaySchedule;

  /** «Раз в N дней»: N. Ignored for the other schedules. */
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @Type(() => Number)
  @IsInt({ message: tk('Период выплаты — целое число дней') })
  @Min(2, { message: tk('Период выплаты — от 2 дней') })
  @Max(90, { message: tk('Период выплаты — не более 90 дней') })
  payPeriodDays?: number | null;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 }, { message: tk('Ставка — число') })
  @Min(0, { message: tk('Ставка не может быть отрицательной') })
  @Max(MAX_PAY_RATE, { message: tk('Слишком большая ставка') })
  payRate?: number;

  /** The first day pay is counted from until the first payout. */
  @IsOptional()
  @Matches(DATE_KEY_RE, {
    message: tk('Дата начала учёта — в формате ГГГГ-ММ-ДД'),
  })
  paySince?: string;
}

export class CreateUserDto extends PayTermsDto {
  @Trim()
  @IsString()
  @IsNotEmpty({ message: tk('Укажите имя сотрудника') })
  @MaxLength(120, { message: tk('Имя — не более 120 символов') })
  fullName: string;

  @Trim()
  @IsString()
  @MinLength(3, { message: tk('Логин — минимум 3 символа') })
  @MaxLength(64, { message: tk('Логин — не более 64 символов') })
  @Matches(LOGIN_RE, {
    message: tk(
      'Логин может содержать только латинские буквы, цифры, точку, дефис и подчёркивание',
    ),
  })
  login: string;

  @IsString()
  @MinLength(6, { message: tk('Пароль — минимум 6 символов') })
  @MaxLength(128, { message: tk('Пароль — не более 128 символов') })
  password: string;

  @IsOptional()
  @Trim()
  @Matches(PHONE_RE, { message: tk('Некорректный номер телефона') })
  phone?: string;

  @Type(() => Number)
  @IsInt({ message: tk('Выберите роль') })
  @Min(1, { message: tk('Выберите роль') })
  roleId: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  /** Superadmin only — the service refuses a change from anyone else. */
  @IsOptional()
  @Type(() => Number)
  @IsNumber(
    { maxDecimalPlaces: 2 },
    { message: tk('Процент официанта — число') },
  )
  @Min(0, { message: tk('Процент официанта не может быть отрицательным') })
  @Max(100, { message: tk('Процент официанта — не более 100') })
  waiterPercent?: number;
}

export class UpdateUserDto extends PayTermsDto {
  @IsOptional()
  @Trim()
  @IsString()
  @IsNotEmpty({ message: tk('Укажите имя сотрудника') })
  @MaxLength(120, { message: tk('Имя — не более 120 символов') })
  fullName?: string;

  @IsOptional()
  @Trim()
  @IsString()
  @MinLength(3, { message: tk('Логин — минимум 3 символа') })
  @MaxLength(64, { message: tk('Логин — не более 64 символов') })
  @Matches(LOGIN_RE, {
    message: tk(
      'Логин может содержать только латинские буквы, цифры, точку, дефис и подчёркивание',
    ),
  })
  login?: string;

  @IsOptional()
  @IsString()
  @MinLength(6, { message: tk('Пароль — минимум 6 символов') })
  @MaxLength(128, { message: tk('Пароль — не более 128 символов') })
  password?: string;

  @IsOptional()
  @Trim()
  @Matches(PHONE_RE, { message: tk('Некорректный номер телефона') })
  phone?: string | null;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: tk('Выберите роль') })
  @Min(1, { message: tk('Выберите роль') })
  roleId?: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  /** Superadmin only — the service refuses a change from anyone else. */
  @IsOptional()
  @Type(() => Number)
  @IsNumber(
    { maxDecimalPlaces: 2 },
    { message: tk('Процент официанта — число') },
  )
  @Min(0, { message: tk('Процент официанта не может быть отрицательным') })
  @Max(100, { message: tk('Процент официанта — не более 100') })
  waiterPercent?: number;
}

export class UserListQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsIn(ARCHIVE_STATUSES)
  status: ArchiveStatus = 'active';

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  roleId?: number;

  @IsOptional()
  @IsIn(['fullName', 'login', 'role', 'createdAt', 'lastLoginAt'])
  sortBy: UserSortKey = 'fullName';
}

export class UserOptionsQueryDto {
  @IsOptional()
  @IsIn(ALL_PERMISSIONS)
  permission?: string;

  @IsOptional()
  @ToBoolean()
  @IsBoolean()
  includeSelf?: boolean;
}
