import { Type } from 'class-transformer';
import {
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsEnum,
  IsNotEmpty,
  IsObject,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { OrderType } from '../../../common/constants/enums';
import {
  Trim,
  TrimMultiline,
} from '../../../common/decorators/transform.decorators';
import { tk } from '../../../common/i18n/t';

export class UpdateSettingsDto {
  /**
   * Look of the guest bill / kitchen ticket, by line key. Whatever arrives is
   * normalised against the catalog, so only known lines and offered sizes are
   * ever stored.
   */
  @IsOptional()
  @IsObject({ message: tk('Настройки чека — объект') })
  orderCheck?: Record<string, unknown>;

  @IsOptional()
  @IsObject({ message: tk('Настройки чека — объект') })
  dishCheck?: Record<string, unknown>;

  @IsOptional()
  @Trim()
  @IsString()
  @IsNotEmpty({ message: tk('Укажите название заведения') })
  @MaxLength(120, { message: tk('Название — не более 120 символов') })
  restaurantName?: string;

  @IsOptional()
  @Trim()
  @IsString()
  @MaxLength(255, { message: tk('Адрес — не более 255 символов') })
  address?: string | null;

  @IsOptional()
  @Trim()
  @Matches(/^\+?[0-9\s()-]{7,20}$/, {
    message: tk('Некорректный номер телефона'),
  })
  phone?: string | null;

  @IsOptional()
  @TrimMultiline()
  @IsString()
  @MaxLength(500, { message: tk('Шапка чека — не более 500 символов') })
  receiptHeader?: string | null;

  @IsOptional()
  @TrimMultiline()
  @IsString()
  @MaxLength(500, { message: tk('Подвал чека — не более 500 символов') })
  receiptFooter?: string | null;

  @IsOptional()
  @Type(() => Number)
  @IsNumber(
    { maxDecimalPlaces: 2 },
    { message: tk('Процент обслуживания — число') },
  )
  @Min(0, { message: tk('Процент обслуживания не может быть отрицательным') })
  @Max(100, { message: tk('Процент обслуживания — не более 100') })
  serviceChargePercent?: number;

  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsEnum(OrderType, { each: true, message: tk('Неизвестный тип заказа') })
  serviceChargeOrderTypes?: OrderType[];

  @IsOptional()
  @IsBoolean()
  allowNegativeStock?: boolean;

  @IsOptional()
  @IsBoolean()
  autoPrintKitchenTicket?: boolean;

  @IsOptional()
  @IsBoolean()
  autoPrintReceipt?: boolean;
}
