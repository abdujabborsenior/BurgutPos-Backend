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
import { tk } from '../../../common/i18n/t';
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

/** Расход сотрудника: meals still waiting for a payout, or closed by one. */
export const MEAL_SETTLEMENTS = ['open', 'settled'] as const;
export type MealSettlement = (typeof MEAL_SETTLEMENTS)[number];

const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;
const DATE_KEY_MESSAGE = tk('Дата — в формате ГГГГ-ММ-ДД');

/** The longest period one expense may cover — a quarter. */
export const MAX_PERIOD_DAYS = 93;

/** Расход компании: money (cash / card) or goods from the stock. */
export const EXPENSE_SUBJECTS = ['money', 'goods'] as const;
export type ExpenseSubject = (typeof EXPENSE_SUBJECTS)[number];

export class ExpenseListQueryDto extends PaginationQueryDto {
  @IsEnum(ExpenseKind, { message: tk('Укажите вид расхода') })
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
  @IsIn(MEAL_SETTLEMENTS)
  settlement?: MealSettlement;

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
  @IsNumber(
    { maxDecimalPlaces: 2 },
    { message: tk('Сумма должна быть числом') },
  )
  @Min(0.01, { message: tk('Сумма должна быть больше нуля') })
  @Max(MAX_PRICE, { message: tk('Слишком большая сумма') })
  amount: number;

  @Type(() => Number)
  @IsInt({ message: tk('Выберите способ оплаты') })
  @Min(1, { message: tk('Выберите способ оплаты') })
  methodId: number;

  @Type(() => Number)
  @IsInt({ message: tk('Укажите, кто взял деньги') })
  @Min(1, { message: tk('Укажите, кто взял деньги') })
  employeeId: number;

  @Trim()
  @IsString()
  @IsNotEmpty({ message: tk('Укажите, на что взяты деньги') })
  @MaxLength(500, { message: tk('Комментарий — не более 500 символов') })
  comment: string;

  /** The days the money covers («продукты на неделю») — both or none. */
  @IsOptional()
  @Matches(DATE_KEY, { message: DATE_KEY_MESSAGE })
  periodFrom?: string;

  @IsOptional()
  @Matches(DATE_KEY, { message: DATE_KEY_MESSAGE })
  periodTo?: string;
}

/** Whose pay and for which days — what a payout would be. */
export class SalaryPreviewQueryDto {
  @Type(() => Number)
  @IsInt({ message: tk('Выберите сотрудника') })
  @Min(1, { message: tk('Выберите сотрудника') })
  employeeId: number;

  @Matches(DATE_KEY, { message: DATE_KEY_MESSAGE })
  from: string;

  @Matches(DATE_KEY, { message: DATE_KEY_MESSAGE })
  to: string;
}

/**
 * «Выплата зарплаты»: the employee's pay for the days `periodFrom`–`periodTo`.
 * It closes the meals booked up to `periodTo`; 0 closes them without paying.
 */
export class CreateSalaryDto {
  @Type(() => Number)
  @IsInt({ message: tk('Выберите сотрудника') })
  @Min(1, { message: tk('Выберите сотрудника') })
  employeeId: number;

  @Matches(DATE_KEY, { message: DATE_KEY_MESSAGE })
  periodFrom: string;

  @Matches(DATE_KEY, { message: DATE_KEY_MESSAGE })
  periodTo: string;

  @Type(() => Number)
  @IsNumber(
    { maxDecimalPlaces: 2 },
    { message: tk('Сумма должна быть числом') },
  )
  @Min(0, { message: tk('Сумма не может быть отрицательной') })
  @Max(MAX_PRICE, { message: tk('Слишком большая сумма') })
  amount: number;

  @Type(() => Number)
  @IsInt({ message: tk('Выберите способ выплаты') })
  @Min(1, { message: tk('Выберите способ выплаты') })
  methodId: number;

  @IsOptional()
  @Trim()
  @IsString()
  @MaxLength(500, { message: tk('Комментарий — не более 500 символов') })
  comment?: string;
}

/** «Скачать Excel»: every expense of the days, day by day. */
export class ExpenseExportQueryDto {
  @Matches(DATE_KEY, { message: DATE_KEY_MESSAGE })
  from: string;

  @Matches(DATE_KEY, { message: DATE_KEY_MESSAGE })
  to: string;
}

export class GoodsLineDto {
  @IsEnum(StockItemType, { message: tk('Некорректная позиция склада') })
  itemType: StockItemType;

  @Type(() => Number)
  @IsInt({ message: tk('Выберите товар') })
  @Min(1, { message: tk('Выберите товар') })
  itemId: number;

  /** Goods of the menu: from sale (default) or from the warehouse. */
  @IsOptional()
  @IsEnum(StockLocation, { message: tk('Некорректное место хранения') })
  location?: StockLocation;

  @Type(() => Number)
  @IsNumber(
    { maxDecimalPlaces: 3 },
    { message: tk('Количество — число (до 3 знаков после запятой)') },
  )
  @Min(0.001, { message: tk('Количество должно быть больше нуля') })
  @Max(100_000, { message: tk('Слишком большое количество') })
  quantity: number;
}

/** «Расход компании» товаром: who took what from the stock and what for. */
export class CreateCompanyGoodsDto {
  @Type(() => Number)
  @IsInt({ message: tk('Укажите, кто взял товар') })
  @Min(1, { message: tk('Укажите, кто взял товар') })
  employeeId: number;

  @Trim()
  @IsString()
  @IsNotEmpty({ message: tk('Укажите, на что взят товар') })
  @MaxLength(500, { message: tk('Комментарий — не более 500 символов') })
  comment: string;

  @IsArray()
  @ArrayMinSize(1, { message: tk('Добавьте хотя бы один товар') })
  @ArrayMaxSize(50, { message: tk('Слишком много позиций за один раз') })
  @ValidateNested({ each: true })
  @Type(() => GoodsLineDto)
  items: GoodsLineDto[];

  /** The days the goods cover («продукты на неделю») — both or none. */
  @IsOptional()
  @Matches(DATE_KEY, { message: DATE_KEY_MESSAGE })
  periodFrom?: string;

  @IsOptional()
  @Matches(DATE_KEY, { message: DATE_KEY_MESSAGE })
  periodTo?: string;
}

class MealDetailsDto {
  @IsIn(MEAL_KINDS, { message: tk('Некорректный вид расхода') })
  kind: MealKind;

  /** STAFF: whose meal (required); OWNER: which boss (optional). */
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: tk('Выберите сотрудника') })
  @Min(1, { message: tk('Выберите сотрудника') })
  employeeId?: number;

  @IsOptional()
  @Trim()
  @IsString()
  @MaxLength(500, { message: tk('Комментарий — не более 500 символов') })
  comment?: string;
}

/** A meal entered in «Расходы»: the dishes go to the kitchen like an order. */
export class CreateMealExpenseDto extends MealDetailsDto {
  @IsArray()
  @ArrayMinSize(1, { message: tk('Добавьте хотя бы одно блюдо') })
  @ArrayMaxSize(200, { message: tk('Слишком много позиций за один раз') })
  @ValidateNested({ each: true })
  @Type(() => OrderLineDto)
  items: OrderLineDto[];
}

/** «Списать на расход»: an open order is closed as a staff / boss meal. */
export class SettleOrderExpenseDto extends MealDetailsDto {}

export class CancelExpenseDto {
  @Trim()
  @IsString()
  @MinLength(3, { message: tk('Укажите причину отмены (минимум 3 символа)') })
  @MaxLength(500, { message: tk('Причина — не более 500 символов') })
  reason: string;

  /** Meals: return the dishes to stock (they were not eaten). */
  @IsOptional()
  @IsBoolean()
  returnToStock?: boolean;
}
