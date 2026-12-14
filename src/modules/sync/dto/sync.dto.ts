import { Type } from 'class-transformer';
import {
  IsNotEmpty,
  IsBoolean,
  IsInt,
  IsNumberString,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import {
  ToBoolean,
  Trim,
} from '../../../common/decorators/transform.decorators';
import { tk } from '../../../common/i18n/t';
import { MAX_DEVICE_NO } from '../../../common/utils/device-ids';

export class RenameDeviceDto {
  @Trim()
  @IsString()
  @IsNotEmpty({ message: tk('Укажите название компьютера') })
  @MaxLength(60, {
    message: tk('Название компьютера — не более 60 символов'),
  })
  name: string;
}

export class RegisterDeviceDto {
  /** What to call it in the list; it can be renamed there. */
  @IsOptional()
  @Trim()
  @IsString()
  @MinLength(1)
  @MaxLength(60)
  name?: string;

  @IsOptional()
  @IsString()
  @Matches(/^[a-z0-9_-]{1,32}$/i)
  platform?: string;

  @IsOptional()
  @IsString()
  @MaxLength(32)
  appVersion?: string;

  /**
   * The number this computer already had. It keeps it — with the copy and the
   * unsent work that go with it — when it was removed from the list or lost
   * its token.
   */
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MAX_DEVICE_NO)
  previousNo?: number;
}

export class ChangesQueryDto {
  @IsUUID()
  epoch: string;

  @IsNumberString({ no_symbols: true })
  @MaxLength(18)
  cursor: string;

  /** Seconds to wait for a change. */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(25)
  wait?: number;
}

export class CommitBatchDto {
  @IsInt()
  @Min(1)
  @Max(10_000)
  parts: number;

  /** Whose actions these are. */
  @IsInt()
  @Min(1)
  @Max(MAX_DEVICE_NO)
  deviceNo: number;

  @IsUUID()
  log: string;
}

export class ConflictListQueryDto {
  @IsOptional()
  @ToBoolean()
  @IsBoolean()
  open?: boolean;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page: number = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit: number = 20;
}
