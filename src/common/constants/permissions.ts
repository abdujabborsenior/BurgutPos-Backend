import { t } from '../i18n/t';

/**
 * Role permissions — the 27 switches of the role editor, in its order.
 *
 * The catalog copies the reference POS one to one (labels and hints are
 * shown verbatim). Two of them are «несовместимые»: a role holding
 * `stock.quantities` or `dashboard.only` holds nothing else — such an
 * employee gets a single screen and no menu.
 */
export const Permission = {
  PosAccess: 'pos.access',
  OrdersCreate: 'orders.create',
  OrdersManageAll: 'orders.manage_all',
  OrdersPreview: 'orders.preview',
  TablesUnlock: 'tables.unlock',
  OrdersTransfer: 'orders.transfer',
  OrdersCancel: 'orders.cancel',
  OrdersChangeType: 'orders.change_type',
  OrdersPrint: 'orders.print',
  OrdersPay: 'orders.pay',
  OrdersReopen: 'orders.reopen',
  OrdersDiscount: 'orders.discount',
  OrdersCancelItems: 'orders.cancel_items',
  OrdersEdit: 'orders.edit',
  AdminManage: 'admin.manage',
  DashboardView: 'dashboard.view',
  ReportsView: 'reports.view',
  ShiftsManage: 'shifts.manage',
  AuditView: 'audit.view',
  SettingsManage: 'settings.manage',
  FinanceManage: 'finance.manage',
  StockManage: 'stock.manage',
  RolesManage: 'roles.manage',
  ManagementAccess: 'management.access',
  WaiterEarnings: 'waiter.earnings',
  StockQuantities: 'stock.quantities',
  DashboardOnly: 'dashboard.only',
} as const;

export type Permission = (typeof Permission)[keyof typeof Permission];

export const ALL_PERMISSIONS: Permission[] = Object.values(Permission);

/** Each of these is the role's only permission («выбирается отдельно»). */
export const EXCLUSIVE_PERMISSIONS: readonly Permission[] = [
  Permission.StockQuantities,
  Permission.DashboardOnly,
];

const isExclusive = (permission: Permission) =>
  EXCLUSIVE_PERMISSIONS.includes(permission);

/** Every permission that can be combined with others (the «Выбрать все» set). */
export const REGULAR_PERMISSIONS: Permission[] = ALL_PERMISSIONS.filter(
  (permission) => !isExclusive(permission),
);

export interface PermissionInfo {
  key: Permission;
  label: string;
  description: string;
  /** Cannot be combined with any other permission. */
  exclusive: boolean;
}

/**
 * The catalog rendered by the role editor, in its order, in the request's
 * language. The waiter's commission is personal (`users.waiter_percent`), so
 * no rate is printed here.
 */
export function permissionCatalog(): PermissionInfo[] {
  const item = (
    key: Permission,
    label: string,
    description: string,
  ): PermissionInfo => ({
    key,
    label,
    description,
    exclusive: isExclusive(key),
  });
  return [
    item(Permission.PosAccess, t('Столы'), t('Видеть столы и список заказов')),
    item(
      Permission.OrdersCreate,
      t('Создание заказа'),
      t('Открывать пустой стол и создавать новый заказ'),
    ),
    item(
      Permission.OrdersManageAll,
      t('Управление чужими столами'),
      t('Открывать и редактировать заказы других официантов'),
    ),
    item(
      Permission.OrdersPreview,
      t('Просмотр заказа'),
      t('Смотреть содержимое заказа, не открывая его'),
    ),
    item(
      Permission.TablesUnlock,
      t('Снять блокировку стола'),
      t('Принудительно снимать блокировку чужого стола'),
    ),
    item(
      Permission.OrdersTransfer,
      t('Сменить стол'),
      t('Переносить заказ на другой стол'),
    ),
    item(
      Permission.OrdersCancel,
      t('Отменить заказ'),
      t('Отменять открытые заказы'),
    ),
    item(
      Permission.OrdersChangeType,
      t('Сменить тип заказа'),
      t('Менять тип заказа (стол ⇄ собой/доставка)'),
    ),
    item(
      Permission.OrdersPrint,
      t('Печать чека'),
      t('Печатать чеки по заказам'),
    ),
    item(
      Permission.OrdersPay,
      t('Закрыть стол'),
      t('Закрывать стол после оплаты'),
    ),
    item(
      Permission.OrdersReopen,
      t('Восстановить заказ'),
      t('Восстанавливать оплаченные/отменённые заказы'),
    ),
    item(Permission.OrdersDiscount, t('Скидка'), t('Давать скидку на заказ')),
    item(
      Permission.OrdersCancelItems,
      t('Отменить блюдо'),
      t('Отменять отправленные блюда с указанием причины'),
    ),
    item(
      Permission.OrdersEdit,
      t('Заказы'),
      t('Создавать и редактировать заказы'),
    ),
    item(
      Permission.AdminManage,
      t('Администрирование'),
      t('Управление столами, меню, принтерами, сотрудниками'),
    ),
    item(
      Permission.DashboardView,
      t('Дашборд'),
      t('Видеть дашборд с показателями'),
    ),
    item(Permission.ReportsView, t('Отчёты'), t('Просматривать отчёты')),
    item(Permission.ShiftsManage, t('Смены'), t('Открывать и закрывать смены')),
    item(
      Permission.AuditView,
      t('Аудит'),
      t('Просматривать журнал событий и историю входов'),
    ),
    item(
      Permission.SettingsManage,
      t('Настройки'),
      t('Изменять настройки заведения и шаблоны чеков'),
    ),
    item(
      Permission.FinanceManage,
      t('Финансы'),
      t('Кассовые операции, приход и расход'),
    ),
    item(
      Permission.StockManage,
      t('Склад'),
      t('Просматривать остатки и оформлять приходы'),
    ),
    item(
      Permission.RolesManage,
      t('Права доступа'),
      t('Управлять ролями и правами доступа'),
    ),
    item(
      Permission.ManagementAccess,
      t('Управление'),
      t('Доступ к расширенному управлению'),
    ),
    item(
      Permission.WaiterEarnings,
      t('Отображение заработка официанта'),
      t('Видеть свой заработок (свой процент от продаж) на странице «Я»'),
    ),
    item(
      Permission.StockQuantities,
      t('Управление остатками'),
      t('Изменять количество назначенных товаров на складе'),
    ),
    item(
      Permission.DashboardOnly,
      t('Только дашборд'),
      t('Видит только страницу «Дашборд», без меню и других разделов'),
    ),
  ];
}

/** Everything done to an order happens on the POS: it needs «Столы». */
const ORDER_PERMISSIONS: Permission[] = [
  Permission.OrdersCreate,
  Permission.OrdersManageAll,
  Permission.OrdersPreview,
  Permission.TablesUnlock,
  Permission.OrdersTransfer,
  Permission.OrdersCancel,
  Permission.OrdersChangeType,
  Permission.OrdersPrint,
  Permission.OrdersPay,
  Permission.OrdersReopen,
  Permission.OrdersDiscount,
  Permission.OrdersCancelItems,
  Permission.OrdersEdit,
];

const IMPLIED: [Permission, Permission][] = ORDER_PERMISSIONS.map(
  (permission) => [permission, Permission.PosAccess],
);

/** The exclusive permissions present in a selection. */
export function exclusiveIn(input: readonly string[]): Permission[] {
  return EXCLUSIVE_PERMISSIONS.filter((permission) =>
    input.includes(permission),
  );
}

/**
 * Drops unknown keys and adds implied permissions (any order action implies
 * «Столы»), so a role can never end up in a half-configured state. An
 * exclusive permission wins over everything else — a stored role that
 * somehow mixes them still gets the narrow access, never the wide one.
 */
export function normalizePermissions(input: readonly string[]): Permission[] {
  const known = new Set<string>(ALL_PERMISSIONS);
  const exclusive = exclusiveIn(input);
  if (exclusive.length) return [exclusive[0]];
  const result = new Set<Permission>(
    input.filter((key): key is Permission => known.has(key)),
  );
  for (const [permission, implied] of IMPLIED) {
    if (result.has(permission)) result.add(implied);
  }
  return ALL_PERMISSIONS.filter((permission) => result.has(permission));
}

/**
 * Who can be the waiter of an order: whoever may open one. The waiter's
 * share and the waiter pickers follow this permission.
 */
export const WAITER_PERMISSION: Permission = Permission.OrdersCreate;

/** A new employee's share, % of their dine-in sales (`users.waiter_percent`). */
export const DEFAULT_WAITER_PERCENT = 6;

export const DEFAULT_ROLES: {
  name: string;
  description: string;
  permissions: Permission[];
}[] = [
  {
    name: 'Администратор', // i18n-ignore — stored role, renamed by the owner
    description: 'Полный доступ ко всем разделам системы', // i18n-ignore — stored
    permissions: REGULAR_PERMISSIONS,
  },
  {
    name: 'Кассир', // i18n-ignore — stored role, renamed by the owner
    description: 'Касса, заказы, смены, финансы и склад', // i18n-ignore — stored
    permissions: normalizePermissions([
      Permission.OrdersCreate,
      Permission.OrdersEdit,
      Permission.OrdersManageAll,
      Permission.TablesUnlock,
      Permission.OrdersTransfer,
      Permission.OrdersCancel,
      Permission.OrdersChangeType,
      Permission.OrdersPrint,
      Permission.OrdersPay,
      Permission.OrdersDiscount,
      Permission.OrdersCancelItems,
      Permission.DashboardView,
      Permission.ShiftsManage,
      Permission.FinanceManage,
      Permission.StockManage,
    ]),
  },
  {
    name: 'Официант', // i18n-ignore — stored role, renamed by the owner
    description: 'Обслуживание столов и приём заказов', // i18n-ignore — stored
    permissions: normalizePermissions([
      Permission.OrdersCreate,
      Permission.OrdersEdit,
      Permission.OrdersPreview,
      Permission.OrdersPrint,
      Permission.WaiterEarnings,
    ]),
  },
];
