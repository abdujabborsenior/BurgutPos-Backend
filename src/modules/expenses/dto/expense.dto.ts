import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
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
  ValidateNested,
} from 'class-validator';
import {
  ExpenseKind,
  StockItemType,
  StockLocation,
} from '../../../common/constants/enums';
import { Trim } from '../../../common/decorators/transform.decorators';
import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto';
import {
  DATE_OR_DATE_TIME,
  DATE_OR_DATE_TIME_MESSAGE,
} from '../../../common/utils/date-range';
import { MAX_PRICE } from '../../menu/dto/dish.dto';
import { OrderLineDto } from '../../orders/dto/order.dto';

/** The two kinds that are meals (dishes from the menu). */
export const MEAL_KINDS = [ExpenseKind.Staff, ExpenseKind.Owner] as const;
export type MealKind = (typeof MEAL_KINDS)[number];

export const EXPENSE_STATUSES = ['active', 'cancelled'] as const;
export type ExpenseStatus = (typeof EXPENSE_STATUSES)[number];

/** Расход компании: money (cash / card) or goods from the stock. */
export const EXPENSE_SUBJECTS = ['money', 'goods'] as const;
export type ExpenseSubject = (typeof EXPENSE_SUBJECTS)[number];

export class ExpenseListQueryDto extends PaginationQueryDto {
  @IsEnum(ExpenseKind, { message: 'Укажите вид расхода' })
  kind: ExpenseKind;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  employeeId?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  methodId?: number;

  @IsOptional()
  @IsIn(EXPENSE_STATUSES)
  status?: ExpenseStatus;

  @IsOptional()
  @IsIn(EXPENSE_SUBJECTS)
  subject?: ExpenseSubject;

  @IsOptional()
  @Matches(DATE_OR_DATE_TIME, { message: DATE_OR_DATE_TIME_MESSAGE })
  from?: string;

  @IsOptional()
  @Matches(DATE_OR_DATE_TIME, { message: DATE_OR_DATE_TIME_MESSAGE })
  to?: string;
}

/** «Расход компании»: who took how much, how, and what for. */
export class CreateCompanyExpenseDto {
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'Сумма должна быть числом' })
  @Min(0.01, { message: 'Сумма должна быть больше нуля' })
  @Max(MAX_PRICE, { message: 'Слишком большая сумма' })
  amount: number;

  @Type(() => Number)
  @IsInt({ message: 'Выберите способ оплаты' })
  @Min(1, { message: 'Выберите способ оплаты' })
  methodId: number;

  @Type(() => Number)
  @IsInt({ message: 'Укажите, кто взял деньги' })
  @Min(1, { message: 'Укажите, кто взял деньги' })
  employeeId: number;

  @Trim()
  @IsString()
  @IsNotEmpty({ message: 'Укажите, на что взяты деньги' })
  @MaxLength(500, { message: 'Комментарий — не более 500 символов' })
  comment: string;
}

export class GoodsLineDto {
  @IsEnum(StockItemType, { message: 'Некорректная позиция склада' })
  itemType: StockItemType;

  @Type(() => Number)
  @IsInt({ message: 'Выберите товар' })
  @Min(1, { message: 'Выберите товар' })
  itemId: number;

  /** Goods of the menu: from sale (default) or from the warehouse. */
  @IsOptional()
  @IsEnum(StockLocation, { message: 'Некорректное место хранения' })
  location?: StockLocation;

  @Type(() => Number)
  @IsNumber(
    { maxDecimalPlaces: 3 },
    { message: 'Количество — число (до 3 знаков после запятой)' },
  )
  @Min(0.001, { message: 'Количество должно быть больше нуля' })
  @Max(100_000, { message: 'Слишком большое количество' })
  quantity: number;
}

/** «Расход компании» товаром: who took what from the stock and what for. */
export class CreateCompanyGoodsDto {
  @Type(() => Number)
  @IsInt({ message: 'Укажите, кто взял товар' })
  @Min(1, { message: 'Укажите, кто взял товар' })
  employeeId: number;

  @Trim()
  @IsString()
  @IsNotEmpty({ message: 'Укажите, на что взят товар' })
  @MaxLength(500, { message: 'Комментарий — не более 500 символов' })
  comment: string;

  @IsArray()
  @ArrayMinSize(1, { message: 'Добавьте хотя бы один товар' })
  @ArrayMaxSize(50, { message: 'Слишком много позиций за один раз' })
  @ValidateNested({ each: true })
  @Type(() => GoodsLineDto)
  items: GoodsLineDto[];
}

class MealDetailsDto {
  @IsIn(MEAL_KINDS, { message: 'Некорректный вид расхода' })
  kind: MealKind;

  /** STAFF: whose meal (required); OWNER: which boss (optional). */
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'Выберите сотрудника' })
  @Min(1, { message: 'Выберите сотрудника' })
  employeeId?: number;

  @IsOptional()
  @Trim()
  @IsString()
  @MaxLength(500, { message: 'Комментарий — не более 500 символов' })
  comment?: string;
}

/** A meal entered in «Расходы»: the dishes go to the kitchen like an order. */
export class CreateMealExpenseDto extends MealDetailsDto {
  @IsArray()
  @ArrayMinSize(1, { message: 'Добавьте хотя бы одно блюдо' })
  @ArrayMaxSize(200, { message: 'Слишком много позиций за один раз' })
  @ValidateNested({ each: true })
  @Type(() => OrderLineDto)
  items: OrderLineDto[];
}

/** «Списать на расход»: an open order is closed as a staff / boss meal. */
export class SettleOrderExpenseDto extends MealDetailsDto {}

export class CancelExpenseDto {
  @Trim()
  @IsString()
  @MinLength(3, { message: 'Укажите причину отмены (минимум 3 символа)' })
  @MaxLength(500, { message: 'Причина — не более 500 символов' })
  reason: string;

  /** Meals: return the dishes to stock (they were not eaten). */
  @IsOptional()
  @IsBoolean()
  returnToStock?: boolean;
}
