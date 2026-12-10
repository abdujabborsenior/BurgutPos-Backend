import { labels, t } from '../i18n/t';
import {
  DishUnit,
  ExpenseKind,
  IngredientUnit,
  OrderStatus,
  OrderType,
  PaySchedule,
  PaymentMethodType,
  StockLocation,
} from './enums';

export const DISH_UNIT_LABELS: Record<DishUnit, string> = labels({
  [DishUnit.Piece]: 'шт',
  [DishUnit.Portion]: 'порц.',
  [DishUnit.Kilogram]: 'кг',
  [DishUnit.Liter]: 'л',
});

export const INGREDIENT_UNIT_LABELS: Record<IngredientUnit, string> = labels({
  [IngredientUnit.Kilogram]: 'кг',
  [IngredientUnit.Gram]: 'г',
  [IngredientUnit.Liter]: 'л',
  [IngredientUnit.Milliliter]: 'мл',
  [IngredientUnit.Piece]: 'шт',
});

export const LOCATION_LABELS: Record<StockLocation, string> = labels({
  [StockLocation.Sale]: 'в продаже',
  [StockLocation.Warehouse]: 'на складе',
});

/** Quantity for human-readable messages: "1,5", "12", "0,125". */
export function formatQuantity(value: number): string {
  return Number(value.toFixed(3)).toString().replace('.', ',');
}

/** Money for human-readable messages: "12 500 сум". */
export function formatSum(value: number): string {
  const amount = Math.round(value)
    .toLocaleString('ru-RU')
    .replace(/\u00a0/g, ' ');
  return t('{amount} сум', { amount });
}

export const ORDER_TYPE_LABELS: Record<OrderType, string> = labels({
  [OrderType.Table]: 'Стол',
  [OrderType.Takeaway]: 'С собой',
  [OrderType.Delivery]: 'Доставка',
  [OrderType.Hall]: 'Зал',
});

export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = labels({
  [OrderStatus.Open]: 'Открыт',
  [OrderStatus.Paid]: 'Оплачен',
  [OrderStatus.Cancelled]: 'Отменён',
  [OrderStatus.Merged]: 'Объединён',
  [OrderStatus.Expense]: 'Расход сотрудника',
});

export const PAYMENT_TYPE_LABELS: Record<PaymentMethodType, string> = labels({
  [PaymentMethodType.Cash]: 'Наличные',
  [PaymentMethodType.Card]: 'Карта',
  [PaymentMethodType.Online]: 'Онлайн',
  [PaymentMethodType.Other]: 'Другое',
});

export const EXPENSE_KIND_LABELS: Record<ExpenseKind, string> = labels({
  [ExpenseKind.Company]: 'Расход компании',
  [ExpenseKind.Staff]: 'Расход сотрудника',
  [ExpenseKind.Owner]: 'Расход шефа',
  [ExpenseKind.Salary]: 'Выплата зарплаты',
});

/** «ежедневно» / «раз в 20 дн.» / «раз в месяц» — a pay schedule in a sentence. */
export function describePaySchedule(
  schedule: PaySchedule,
  periodDays: number | null,
): string {
  switch (schedule) {
    case PaySchedule.Daily:
      return t('ежедневно');
    case PaySchedule.Days:
      return t('раз в {days} дн.', { days: periodDays ?? '?' });
    case PaySchedule.Monthly:
      return t('раз в месяц');
  }
}
