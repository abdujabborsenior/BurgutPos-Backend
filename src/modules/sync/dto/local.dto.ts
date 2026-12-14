import { Type } from 'class-transformer';
import {
  IsInt,
  IsNumberString,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { MAX_DEVICE_NO } from '../../../common/utils/device-ids';

export class LinkDto {
  /** Null together with the token: the computer is not linked. */
  @ValidateIf((dto: LinkDto) => dto.token !== null)
  @IsInt()
  @Min(1)
  @Max(MAX_DEVICE_NO)
  deviceNo: number | null;

  @ValidateIf((dto: LinkDto) => dto.deviceNo !== null)
  @IsString()
  @MinLength(20)
  @MaxLength(200)
  token: string | null;
}

export class LeaderDto {
  /** Null together with the number: this computer works on its own copy. */
  @ValidateIf((dto: LeaderDto) => dto.url !== null)
  @IsInt()
  @Min(1)
  @Max(MAX_DEVICE_NO)
  deviceNo: number | null;

  @ValidateIf((dto: LeaderDto) => dto.deviceNo !== null)
  @Matches(/^http:\/\/[0-9a-f.:[\]]+$/i)
  url: string | null;
}

export class StatusQueryDto {
  /** The version the program knows: the answer waits for a newer one. */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  after?: number;
}

export class ReachedQueryDto {
  @IsNumberString({ no_symbols: true })
  @MaxLength(18)
  seq: string;

  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(5_000)
  wait: number;
}
