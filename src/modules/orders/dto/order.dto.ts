import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import {
  DiscountType,
  OrderStatus,
  OrderType,
} from '../../../common/constants/enums';
import {
  ToBoolean,
  Trim,
} from '../../../common/decorators/transform.decorators';
import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto';
import { tk } from '../../../common/i18n/t';
import {
  DATE_OR_DATE_TIME,
  DATE_OR_DATE_TIME_MESSAGE,
} from '../../../common/utils/date-range';
import { MAX_PRICE } from '../../menu/dto/dish.dto';
import type { OrderSortKey } from '../repo/orders.repository';

const PHONE_RE = /^\+?[0-9\s()-]{7,20}$/;
const MAX_LINE_QTY = 10_000;

export class OrderLineDto {
  @Type(() => Number)
  @IsInt({ message: tk('Некорректное блюдо') })
  @Min(1, { message: tk('Некорректное блюдо') })
  dishId: number;

  @Type(() => Number)
  @IsNumber(
    { maxDecimalPlaces: 3 },
    { message: tk('Количество — число (до 3 знаков после запятой)') },
  )
  @Min(0.001, { message: tk('Количество должно быть больше нуля') })
  @Max(MAX_LINE_QTY, { message: tk('Слишком большое количество') })
  quantity: number;

  @IsOptional()
  @Trim()
  @IsString()
  @MaxLength(255, {
    message: tk('Комментарий к блюду — не более 255 символов'),
  })
  comment?: string;

  /** «С собой»: no service charge on this line, the kitchen packs it. */
  @IsOptional()
  @IsBoolean()
  takeaway?: boolean;
}

class OrderLinesDto {
  @IsArray()
  @ArrayMinSize(1, { message: tk('Добавьте хотя бы одно блюдо') })
  @ArrayMaxSize(200, { message: tk('Слишком много позиций за один раз') })
  @ValidateNested({ each: true })
  @Type(() => OrderLineDto)
  items: OrderLineDto[];
}

export class CreateOrderDto extends OrderLinesDto {
  @IsEnum(OrderType, { message: tk('Некорректный тип заказа') })
  type: OrderType;

  @ValidateIf((dto: CreateOrderDto) => dto.type === OrderType.Table)
  @Type(() => Number)
  @IsInt({ message: tk('Выберите стол') })
  @Min(1, { message: tk('Выберите стол') })
  tableId?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: tk('Некорректный официант') })
  @Min(1, { message: tk('Некорректный официант') })
  waiterId?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: tk('Количество гостей — целое число') })
  @Min(1, { message: tk('Гостей должно быть не меньше 1') })
  @Max(500, { message: tk('Слишком много гостей') })
  guests?: number;

  @IsOptional()
  @Trim()
  @IsString()
  @MaxLength(120, { message: tk('Имя клиента — не более 120 символов') })
  customerName?: string;

  @ValidateIf(
    (dto: CreateOrderDto) =>
      dto.type === OrderType.Delivery || dto.customerPhone !== undefined,
  )
  @Trim()
  @Matches(PHONE_RE, { message: tk('Укажите корректный телефон клиента') })
  customerPhone?: string;

  @ValidateIf((dto: CreateOrderDto) => dto.type === OrderType.Delivery)
  @Trim()
  @IsString()
  @MinLength(3, { message: tk('Укажите адрес доставки') })
  @MaxLength(500, { message: tk('Адрес — не более 500 символов') })
  deliveryAddress?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber(
    { maxDecimalPlaces: 2 },
    { message: tk('Стоимость доставки — число') },
  )
  @Min(0, { message: tk('Стоимость доставки не может быть отрицательной') })
  @Max(MAX_PRICE)
  deliveryFee?: number;

  @IsOptional()
  @Trim()
  @IsString()
  @MaxLength(500, { message: tk('Комментарий — не более 500 символов') })
  comment?: string;
}

export class AddItemsDto extends OrderLinesDto {}

export class UpdateOrderDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: tk('Количество гостей — целое число') })
  @Min(1, { message: tk('Гостей должно быть не меньше 1') })
  @Max(500, { message: tk('Слишком много гостей') })
  guests?: number | null;

  @IsOptional()
  @Trim()
  @IsString()
  @MaxLength(120, { message: tk('Имя клиента — не более 120 символов') })
  customerName?: string | null;

  @IsOptional()
  @Trim()
  @Matches(PHONE_RE, { message: tk('Укажите корректный телефон клиента') })
  customerPhone?: string | null;

  @IsOptional()
  @Trim()
  @IsString()
  @MaxLength(500, { message: tk('Адрес — не более 500 символов') })
  deliveryAddress?: string | null;

  @IsOptional()
  @Type(() => Number)
  @IsNumber(
    { maxDecimalPlaces: 2 },
    { message: tk('Стоимость доставки — число') },
  )
  @Min(0, { message: tk('Стоимость доставки не может быть отрицательной') })
  @Max(MAX_PRICE)
  deliveryFee?: number;

  @IsOptional()
  @Trim()
  @IsString()
  @MaxLength(500, { message: tk('Комментарий — не более 500 символов') })
  comment?: string | null;
}

export class CancelItemDto {
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 3 }, { message: tk('Количество — число') })
  @Min(0.001, { message: tk('Количество должно быть больше нуля') })
  @Max(MAX_LINE_QTY)
  quantity: number;

  @Trim()
  @IsString()
  @MinLength(3, { message: tk('Укажите причину отмены (минимум 3 символа)') })
  @MaxLength(500, { message: tk('Причина — не более 500 символов') })
  reason: string;

  @IsOptional()
  @IsBoolean()
  returnToStock?: boolean;
}

export class CancelOrderDto {
  @Trim()
  @IsString()
  @MinLength(3, { message: tk('Укажите причину отмены (минимум 3 символа)') })
  @MaxLength(500, { message: tk('Причина — не более 500 символов') })
  reason: string;

  @IsOptional()
  @IsBoolean()
  returnToStock?: boolean;
}

export class ReopenOrderDto {
  @Trim()
  @IsString()
  @MinLength(3, { message: tk('Укажите причину возврата (минимум 3 символа)') })
  @MaxLength(500, { message: tk('Причина — не более 500 символов') })
  reason: string;
}

/**
 * «Сменить тип заказа»: стол ⇄ с собой / доставка / зал. A table is required
 * for TABLE, a phone and an address for DELIVERY (taken from the order when
 * it already has them).
 */
export class ChangeOrderTypeDto {
  @IsEnum(OrderType, { message: tk('Некорректный тип заказа') })
  type: OrderType;

  @ValidateIf((dto: ChangeOrderTypeDto) => dto.type === OrderType.Table)
  @Type(() => Number)
  @IsInt({ message: tk('Выберите стол') })
  @Min(1, { message: tk('Выберите стол') })
  tableId?: number;

  @IsOptional()
  @Trim()
  @IsString()
  @MaxLength(120, { message: tk('Имя клиента — не более 120 символов') })
  customerName?: string;

  @IsOptional()
  @Trim()
  @Matches(PHONE_RE, { message: tk('Укажите корректный телефон клиента') })
  customerPhone?: string;

  @IsOptional()
  @Trim()
  @IsString()
  @MinLength(3, { message: tk('Укажите адрес доставки') })
  @MaxLength(500, { message: tk('Адрес — не более 500 символов') })
  deliveryAddress?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber(
    { maxDecimalPlaces: 2 },
    { message: tk('Стоимость доставки — число') },
  )
  @Min(0, { message: tk('Стоимость доставки не может быть отрицательной') })
  @Max(MAX_PRICE)
  deliveryFee?: number;
}

/** «Блокировка стола»: `force` takes over someone else's lock («Снять блокировку»). */
export class LockOrderDto {
  @IsOptional()
  @IsBoolean()
  force?: boolean;
}

/**
 * «Стол занят — оформляется заказ»: what is in the unsent order, so the board
 * can show it. `force` takes the table over from a colleague («Снять
 * блокировку стола»).
 */
export class HoldTableDto {
  @Type(() => Number)
  @IsInt({ message: tk('Некорректное количество позиций') })
  @Min(0, { message: tk('Некорректное количество позиций') })
  @Max(10_000, { message: tk('Слишком много позиций') })
  itemsCount: number;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 }, { message: tk('Некорректная сумма') })
  @Min(0, { message: tk('Некорректная сумма') })
  @Max(1_000_000_000_000, { message: tk('Слишком большая сумма') })
  subtotal: number;

  /** Lines without «С собой» — the service charge is counted on them only. */
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 }, { message: tk('Некорректная сумма') })
  @Min(0, { message: tk('Некорректная сумма') })
  @Max(1_000_000_000_000, { message: tk('Слишком большая сумма') })
  serviceableSubtotal?: number;

  @IsOptional()
  @IsBoolean()
  force?: boolean;
}

export class MoveOrderDto {
  @Type(() => Number)
  @IsInt({ message: tk('Выберите стол') })
  @Min(1, { message: tk('Выберите стол') })
  tableId: number;
}

export class ChangeWaiterDto {
  @Type(() => Number)
  @IsInt({ message: tk('Выберите официанта') })
  @Min(1, { message: tk('Выберите официанта') })
  waiterId: number;
}

export class DiscountDto {
  @ValidateIf((dto: DiscountDto) => dto.type !== null)
  @IsEnum(DiscountType, { message: tk('Некорректный тип скидки') })
  type: DiscountType | null;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 }, { message: tk('Размер скидки — число') })
  @Min(0, { message: tk('Скидка не может быть отрицательной') })
  @Max(MAX_PRICE)
  value: number;
}

export class PaymentLineDto {
  @Type(() => Number)
  @IsInt({ message: tk('Выберите способ оплаты') })
  @Min(1, { message: tk('Выберите способ оплаты') })
  methodId: number;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 }, { message: tk('Сумма оплаты — число') })
  @Min(0.01, { message: tk('Сумма оплаты должна быть больше нуля') })
  @Max(MAX_PRICE)
  amount: number;
}

export class PayOrderDto {
  @IsArray()
  @ArrayMaxSize(10, { message: tk('Не более 10 способов оплаты') })
  @ValidateNested({ each: true })
  @Type(() => PaymentLineDto)
  payments: PaymentLineDto[];
}

export class OrderListQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsEnum(OrderStatus)
  status?: OrderStatus;

  @IsOptional()
  @IsEnum(OrderType)
  type?: OrderType;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  waiterId?: number;

  @IsOptional()
  @ToBoolean()
  @IsBoolean()
  mine?: boolean;

  @IsOptional()
  @Matches(DATE_OR_DATE_TIME, { message: DATE_OR_DATE_TIME_MESSAGE })
  from?: string;

  @IsOptional()
  @Matches(DATE_OR_DATE_TIME, { message: DATE_OR_DATE_TIME_MESSAGE })
  to?: string;

  @IsOptional()
  @IsIn(['createdAt', 'closedAt', 'total', 'id'])
  sortBy: OrderSortKey = 'createdAt';
}

export class MergeOrderDto {
  @Type(() => Number)
  @IsInt({ message: tk('Выберите заказ для объединения') })
  @Min(1, { message: tk('Выберите заказ для объединения') })
  targetOrderId: number;
}
