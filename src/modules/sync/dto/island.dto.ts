import { Type } from 'class-transformer';
import {
  IsInt,
  IsNumberString,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { MAX_DEVICE_NO } from '../../../common/utils/device-ids';

export class IslandHelloDto {
  @IsInt()
  @Min(1)
  @Max(MAX_DEVICE_NO)
  deviceNo: number;

  @IsString()
  @MaxLength(64)
  nonce: string;

  @IsString()
  @MaxLength(64)
  proof: string;
}

export class IslandLogQueryDto {
  @IsNumberString({ no_symbols: true })
  @MaxLength(18)
  after: string;

  /** Seconds to wait for something to happen. */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(25)
  wait?: number;
}
