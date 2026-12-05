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

/** "6" / "6,5" — the commission as people write it. */
const formatPercent = (value: number) =>
  String(Math.round(value * 100) / 100).replace('.', ',');

/**
 * The catalog rendered by the role editor, in its order. The waiter's
 * commission is part of two texts, so it is filled in from the settings.
 */
export function permissionCatalog(waiterPercent: number): PermissionInfo[] {
  const percent = formatPercent(waiterPercent);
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
    item(Permission.PosAccess, 'Столы', 'Видеть столы и список заказов'),
    item(
      Permission.OrdersCreate,
      'Создание заказа',
      'Открывать пустой стол и создавать новый заказ',
    ),
    item(
      Permission.OrdersManageAll,
      'Управление чужими столами',
      'Открывать и редактировать заказы других официантов',
    ),
    item(
      Permission.OrdersPreview,
      'Просмотр заказа',
      'Смотреть содержимое заказа, не открывая его',
    ),
    item(
      Permission.TablesUnlock,
      'Снять блокировку стола',
      'Принудительно снимать блокировку чужого стола',
    ),
    item(
      Permission.OrdersTransfer,
      'Сменить стол',
      'Переносить заказ на другой стол',
    ),
    item(Permission.OrdersCancel, 'Отменить заказ', 'Отменять открытые заказы'),
    item(
      Permission.OrdersChangeType,
      'Сменить тип заказа',
      'Менять тип заказа (стол ⇄ собой/доставка)',
    ),
    item(Permission.OrdersPrint, 'Печать чека', 'Печатать чеки по заказам'),
    item(Permission.OrdersPay, 'Закрыть стол', 'Закрывать стол после оплаты'),
    item(
      Permission.OrdersReopen,
      'Восстановить заказ',
      'Восстанавливать оплаченные/отменённые заказы',
    ),
    item(Permission.OrdersDiscount, 'Скидка', 'Давать скидку на заказ'),
    item(
      Permission.OrdersCancelItems,
      'Отменить блюдо',
      'Отменять отправленные блюда с указанием причины',
    ),
    item(Permission.OrdersEdit, 'Заказы', 'Создавать и редактировать заказы'),
    item(
      Permission.AdminManage,
      'Администрирование',
      'Управление столами, меню, принтерами, сотрудниками',
    ),
    item(Permission.DashboardView, 'Дашборд', 'Видеть дашборд с показателями'),
    item(Permission.ReportsView, 'Отчёты', 'Просматривать отчёты'),
    item(Permission.ShiftsManage, 'Смены', 'Открывать и закрывать смены'),
    item(
      Permission.AuditView,
      'Аудит',
      'Просматривать журнал событий и историю входов',
    ),
    item(
      Permission.SettingsManage,
      'Настройки',
      'Изменять настройки заведения и шаблоны чеков',
    ),
    item(
      Permission.FinanceManage,
      'Финансы',
      'Кассовые операции, приход и расход',
    ),
    item(
      Permission.StockManage,
      'Склад',
      'Просматривать остатки и оформлять приходы',
    ),
    item(
      Permission.RolesManage,
      'Права доступа',
      'Управлять ролями и правами доступа',
    ),
    item(
      Permission.ManagementAccess,
      'Управление',
      'Доступ к расширенному управлению',
    ),
    item(
      Permission.WaiterEarnings,
      `Отображение заработка официанта (${percent}%)`,
      `Видеть свой заработок (${percent}% от продаж) на странице «Я»`,
    ),
    item(
      Permission.StockQuantities,
      'Управление остатками',
      'Изменять количество назначенных товаров на складе',
    ),
    item(
      Permission.DashboardOnly,
      'Только дашборд',
      'Видит только страницу «Дашборд», без меню и других разделов',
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

export const DEFAULT_ROLES: {
  name: string;
  description: string;
  permissions: Permission[];
}[] = [
  {
    name: 'Администратор',
    description: 'Полный доступ ко всем разделам системы',
    permissions: REGULAR_PERMISSIONS,
  },
  {
    name: 'Кассир',
    description: 'Касса, заказы, смены, финансы и склад',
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
    name: 'Официант',
    description: 'Обслуживание столов и приём заказов',
    permissions: normalizePermissions([
      Permission.OrdersCreate,
      Permission.OrdersEdit,
      Permission.OrdersPreview,
      Permission.OrdersPrint,
      Permission.WaiterEarnings,
    ]),
  },
];
