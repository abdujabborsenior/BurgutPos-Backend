import { labels } from '../../common/i18n/t';

/**
 * Журнал событий: what is written there. The label is what the log page
 * shows and filters by (in the request's language); the key is stored.
 */
export const AuditAction = {
  OrderCancel: 'order.cancel',
  OrderItemCancel: 'order.item_cancel',
  OrderDiscount: 'order.discount',
  OrderReopen: 'order.reopen',
  OrderMove: 'order.move',
  OrderMerge: 'order.merge',
  OrderWaiter: 'order.waiter',
  OrderType: 'order.type',
  OrderUnlock: 'order.unlock',
  ShiftOpen: 'shift.open',
  ShiftClose: 'shift.close',
  CashIn: 'cash.in',
  CashOut: 'cash.out',
  ExpenseCreate: 'expense.create',
  ExpenseCancel: 'expense.cancel',
  StockWriteOff: 'stock.write_off',
  StockAdjust: 'stock.adjust',
  DishPrice: 'dish.price',
  UserCreate: 'user.create',
  UserUpdate: 'user.update',
  UserPassword: 'user.password',
  UserDelete: 'user.delete',
  RoleCreate: 'role.create',
  RoleUpdate: 'role.update',
  RoleDelete: 'role.delete',
  SettingsUpdate: 'settings.update',
  RecordDelete: 'record.delete',
  DeviceAdd: 'device.add',
  DeviceRemove: 'device.remove',
} as const;

export type AuditAction = (typeof AuditAction)[keyof typeof AuditAction];

export const AUDIT_ACTION_LABELS: Record<AuditAction, string> = labels({
  'order.cancel': 'Отмена заказа',
  'order.item_cancel': 'Отмена блюда',
  'order.discount': 'Скидка',
  'order.reopen': 'Восстановление заказа',
  'order.move': 'Перенос на другой стол',
  'order.merge': 'Объединение заказов',
  'order.waiter': 'Смена официанта',
  'order.type': 'Смена типа заказа',
  'order.unlock': 'Снятие блокировки стола',
  'shift.open': 'Открытие смены',
  'shift.close': 'Закрытие смены',
  'cash.in': 'Приход в кассу',
  'cash.out': 'Расход из кассы',
  'expense.create': 'Расход',
  'expense.cancel': 'Отмена расхода',
  'stock.write_off': 'Списание',
  'stock.adjust': 'Инвентаризация',
  'dish.price': 'Изменение цены',
  'user.create': 'Новый сотрудник',
  'user.update': 'Изменение сотрудника',
  'user.password': 'Смена пароля сотрудника',
  'user.delete': 'Удаление сотрудника',
  'role.create': 'Новая роль',
  'role.update': 'Изменение роли',
  'role.delete': 'Удаление роли',
  'settings.update': 'Изменение настроек',
  'record.delete': 'Удаление навсегда',
  'device.add': 'Подключение компьютера',
  'device.remove': 'Отключение компьютера',
});

export const AUDIT_ACTIONS = Object.keys(AUDIT_ACTION_LABELS) as AuditAction[];

/** Actions the log can always rebuild from the data itself (demo history). */
export const DERIVED_AUDIT_ACTIONS: AuditAction[] = [
  AuditAction.OrderCancel,
  AuditAction.OrderItemCancel,
  AuditAction.OrderDiscount,
  AuditAction.OrderReopen,
  AuditAction.OrderMerge,
  AuditAction.ShiftOpen,
  AuditAction.ShiftClose,
  AuditAction.CashIn,
  AuditAction.CashOut,
  AuditAction.ExpenseCreate,
  AuditAction.ExpenseCancel,
  AuditAction.StockWriteOff,
  AuditAction.StockAdjust,
];
