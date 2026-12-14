import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AppConfig } from '../../config/configuration';
import {
  DISH_UNIT_LABELS,
  ORDER_STATUS_LABELS,
  ORDER_TYPE_LABELS,
} from '../../common/constants/labels';
import { DishUnit, OrderType } from '../../common/constants/enums';
import { t, tc } from '../../common/i18n/t';
import { paginated } from '../../common/types/paginated';
import { resolveDateRange } from '../../common/utils/date-range';
import {
  formatDateTimeInZone,
  minuteInTimeZone,
} from '../../common/utils/dates';
import { formatId, idCell } from '../../common/utils/device-ids';
import { money, subMoney, sumMoney } from '../../common/utils/money';
import { orderNumberCell } from '../../common/utils/order-number';
import { OrdersService } from '../orders/orders.service';
import { SettingsService } from '../settings/settings.service';
import type {
  CancellationsReportQueryDto,
  CategoryDishesQueryDto,
  DishesReportQueryDto,
  DishHistoryQueryDto,
  EmployeeOrdersQueryDto,
  OrdersReportQueryDto,
  ReportKind,
  ReportRangeQueryDto,
  ShiftsReportQueryDto,
  TablesReportQueryDto,
} from './dto/reports.dto';
import { ReportExcelService, type SheetSpec } from './report-excel.service';
import {
  type Range,
  rangeScope,
  ReportsRepository,
  type Scope,
  shiftScope,
} from './repo/reports.repository';
import { Permission } from '../../common/constants/permissions';
import { type AuthUser, hasPermission } from '../../common/types/auth-user';

/** Which shift a shift-scoped report covers. */
type ShiftHeader = NonNullable<
  Awaited<ReturnType<ReportsRepository['shiftById']>>
>;

const share = (part: number, whole: number) =>
  whole > 0 ? Math.round((part / whole) * 10000) / 100 : 0;
/** Averages are shown in whole so'm. */
const avg = (sum: number, count: number) =>
  count > 0 ? Math.round(sum / count) : 0;
const EXPORT_LIMIT = 20000;
const ORDER_TYPES: OrderType[] = [
  OrderType.Table,
  OrderType.Takeaway,
  OrderType.Delivery,
  OrderType.Hall,
];

const sumBy = <T>(rows: readonly T[], pick: (row: T) => number) =>
  sumMoney(rows.map(pick));

/** Money columns of the cash reports: cash, card, transfer, other. */
const kindTotals = <
  T extends { cash: number; card: number; transfer: number; other: number },
>(
  rows: readonly T[],
) => ({
  cash: sumBy(rows, (row) => row.cash),
  card: sumBy(rows, (row) => row.card),
  transfer: sumBy(rows, (row) => row.transfer),
  other: sumBy(rows, (row) => row.other),
});

@Injectable()
export class ReportsService {
  private readonly timeZone: string;

  constructor(
    private readonly repo: ReportsRepository,
    private readonly orders: OrdersService,
    private readonly settings: SettingsService,
    private readonly excel: ReportExcelService,
    config: ConfigService,
  ) {
    this.timeZone = config.getOrThrow<AppConfig>('app').timezone;
  }

  private range(query: ReportRangeQueryDto): Range & { to: string } {
    const range = resolveDateRange(query, this.timeZone, 366);
    return { ...range, tz: this.timeZone };
  }

  /**
   * What the request asks for: a period, or one shift ("Отчёт по сменам").
   * The answer carries the bounds to echo back — for a shift, the hours it
   * actually ran — so every report states the period it covers the same way.
   */
  private async resolveScope(query: ReportRangeQueryDto): Promise<{
    scope: Scope;
    period: { from: string; to: string; shift: ShiftHeader | null };
  }> {
    if (query.shiftId === undefined) {
      const range = this.range(query);
      return {
        scope: rangeScope(range),
        period: { from: range.from, to: range.to, shift: null },
      };
    }
    const shift = await this.repo.shiftById(query.shiftId);
    if (!shift) throw new NotFoundException(t('Смена не найдена'));
    const minute = (value: Date) => minuteInTimeZone(value, this.timeZone);
    return {
      scope: shiftScope(shift.id),
      period: {
        from: minute(shift.openedAt),
        // An open shift is still running: show it up to now.
        to: minute(shift.closedAt ?? new Date()),
        shift,
      },
    };
  }

  /**
   * Rates shown in column titles ("Без 10%"). The waiter's share has no
   * single rate: every employee has their own percent.
   */
  private async rates() {
    const settings = await this.settings.get();
    return { service: settings.serviceChargePercent };
  }

  // ─────────────────────────────── Reports ───────────────────────────────

  async summary(query: ReportRangeQueryDto) {
    const { scope, period } = await this.resolveScope(query);
    const rates = await this.rates();
    const [totals, paymentMethods, byType, topDishes, employees] =
      await Promise.all([
        this.repo.totals(scope),
        this.repo.paymentMethods(scope),
        this.repo.byType(scope),
        this.repo.topDishes(scope),
        this.repo.employees(scope),
      ]);
    const netSales = subMoney(totals.subtotal, totals.discounts);
    return {
      ...period,
      percent: rates,
      paymentMethods,
      totals: {
        ...totals,
        collected: sumBy(paymentMethods, (method) => method.amount),
        averageCheck: avg(totals.revenue, totals.ordersCount),
        netSales,
        grossProfit: subMoney(netSales, totals.itemsCost),
      },
      byType: ORDER_TYPES.map((type) => ({
        type,
        count: byType.get(type)?.count ?? 0,
        amount: byType.get(type)?.amount ?? 0,
      })),
      topDishes,
      waiters: employees
        .filter((row) => row.ordersCount > 0)
        .map((row) => ({
          userId: row.userId,
          fullName: row.fullName,
          percent: row.percent,
          ordersCount: row.ordersCount,
          share: row.share,
        })),
    };
  }

  async ordersReport(query: OrdersReportQueryDto) {
    const { scope, period } = await this.resolveScope(query);
    const result = await this.repo.orders(scope, {
      dateField: query.dateField,
      status: query.status,
      type: query.type,
      tableId: query.tableId,
      hallId: query.hallId,
      waiterId: query.waiterId,
      methodId: query.methodId,
      search: query.search,
      sortBy: query.sortBy,
      sortOrder: query.sortOrder,
      page: query.page,
      limit: query.limit,
    });
    const offset = (query.page - 1) * query.limit;
    return {
      ...period,
      dateField: query.dateField,
      ...paginated(
        result.items.map((item, index) => ({
          position: offset + index + 1,
          ...item,
        })),
        result.total,
        query.page,
        query.limit,
      ),
      totals: result.totals,
      paymentMethods: result.paymentMethods,
    };
  }

  /** Full order for the report's receipt print (viewers may lack POS access). */
  orderDetail(id: number) {
    return this.orders.getDetail(id);
  }

  async tables(query: TablesReportQueryDto) {
    const { scope, period } = await this.resolveScope(query);
    const items = await this.repo.tables(scope, query.hallId);
    const revenue = sumBy(items, (item) => item.revenue);
    const ordersCount = items.reduce((sum, item) => sum + item.ordersCount, 0);
    return {
      ...period,
      items: items.map((item) => ({
        ...item,
        averageCheck: avg(item.revenue, item.ordersCount),
        share: share(item.revenue, revenue),
      })),
      totals: {
        tablesCount: items.length,
        ordersCount,
        revenue,
        guests: items.reduce((sum, item) => sum + item.guests, 0),
        averageCheck: avg(revenue, ordersCount),
        pendingCount: items.reduce((sum, item) => sum + item.pendingCount, 0),
        pending: sumBy(items, (item) => item.pending),
      },
    };
  }

  /**
   * Page «Я»: the signed-in employee's own sales as a waiter for the period,
   * and their earnings (the waiter's share) when the role shows them.
   */
  async myStats(query: ReportRangeQueryDto, actor: AuthUser) {
    const { scope, period } = await this.resolveScope({
      from: query.from,
      to: query.to,
    });
    const [rows, meals, percent] = await Promise.all([
      this.repo.employees(scope),
      this.repo.staffExpenses(scope),
      this.repo.waiterPercent(actor.id),
    ]);
    const row = rows.find((item) => item.userId === actor.id);
    const meal = meals.get(actor.id);
    const canSeeEarnings = hasPermission(actor, Permission.WaiterEarnings);
    const paid = row ?? {
      ordersCount: 0,
      revenue: 0,
      net: 0,
      base: 0,
      service: 0,
      share: 0,
    };
    const pending = row?.pending ?? paid;
    return {
      ...period,
      percent,
      canSeeEarnings,
      ordersCount: paid.ordersCount,
      revenue: paid.revenue,
      averageCheck: avg(paid.revenue, paid.ordersCount),
      base: paid.base,
      earnings: canSeeEarnings ? paid.share : null,
      // «Расход сотрудника»: own meals of the period, and the share left after them.
      expenses: { count: meal?.count ?? 0, amount: meal?.amount ?? 0 },
      payout: canSeeEarnings ? subMoney(paid.share, meal?.amount ?? 0) : null,
      pending: {
        ordersCount: pending.ordersCount,
        revenue: pending.revenue,
        earnings: canSeeEarnings ? pending.share : null,
      },
    };
  }

  /**
   * «По сотрудникам». Besides the sales figures every row carries the
   * employee's «Расход» (staff meals of the period) and «К выплате» — the
   * share with the meals taken off it (150 000 − 30 000 = 120 000). Someone
   * who only ate (a cook) gets a row too: nothing earned, the meals owed.
   */
  async employees(query: ReportRangeQueryDto) {
    const { scope, period } = await this.resolveScope(query);
    const [rates, rows, meals, percents] = await Promise.all([
      this.rates(),
      this.repo.employees(scope),
      this.repo.staffExpenses(scope),
      this.repo.waiterPercents(),
    ]);
    const idle = {
      ordersCount: 0,
      revenue: 0,
      net: 0,
      base: 0,
      service: 0,
      share: 0,
    };
    const withMeals = [
      ...rows,
      ...[...meals.entries()]
        .filter(([userId]) => !rows.some((row) => row.userId === userId))
        .map(([userId, meal]) => ({
          userId,
          fullName: meal.fullName,
          roleName: meal.roleName,
          percent: percents.get(userId) ?? 0,
          ...idle,
          pending: { ...idle },
        })),
    ];
    const items = withMeals.map((row) => {
      const expenses =
        row.userId === null ? 0 : (meals.get(row.userId)?.amount ?? 0);
      return {
        ...row,
        expenses,
        expensesCount:
          row.userId === null ? 0 : (meals.get(row.userId)?.count ?? 0),
        payout: subMoney(row.share, expenses),
      };
    });
    const figures = (
      pick: (row: (typeof items)[number]) => {
        ordersCount: number;
        revenue: number;
        net: number;
        base: number;
        service: number;
        share: number;
      },
    ) => ({
      ordersCount: items.reduce((sum, row) => sum + pick(row).ordersCount, 0),
      revenue: sumBy(items, (row) => pick(row).revenue),
      net: sumBy(items, (row) => pick(row).net),
      base: sumBy(items, (row) => pick(row).base),
      service: sumBy(items, (row) => pick(row).service),
      share: sumBy(items, (row) => pick(row).share),
    });
    return {
      ...period,
      percent: rates,
      items,
      totals: {
        ...figures((row) => row),
        expenses: sumBy(items, (row) => row.expenses),
        payout: sumBy(items, (row) => row.payout),
        pending: figures((row) => row.pending),
      },
    };
  }

  /** Every line behind one row of «По блюдам», a page at a time. */
  async dishHistory(query: DishHistoryQueryDto) {
    const { scope, period } = await this.resolveScope(query);
    const result = await this.repo.dishHistory(
      scope,
      query.dishId,
      query.categoryId,
      query.page,
      query.limit,
    );
    return {
      ...period,
      ...paginated(result.items, result.total, query.page, query.limit),
      totals: result.totals,
    };
  }

  /** The bills behind one row of «По сотрудникам», a page at a time. */
  async employeeOrders(query: EmployeeOrdersQueryDto) {
    const { scope, period } = await this.resolveScope(query);
    const waiterId = query.waiter === 'none' ? null : Number(query.waiter);
    const result = await this.repo.employeeOrders(
      scope,
      waiterId,
      query.page,
      query.limit,
    );
    return {
      ...period,
      ...paginated(result.items, result.total, query.page, query.limit),
      totals: result.totals,
    };
  }

  async cashiers(query: ReportRangeQueryDto) {
    const { scope, period } = await this.resolveScope(query);
    const items = await this.repo.cashiers(scope);
    return {
      ...period,
      items,
      totals: {
        paymentsCount: items.reduce((sum, item) => sum + item.paymentsCount, 0),
        revenue: sumBy(items, (item) => item.revenue),
        ...kindTotals(items),
      },
    };
  }

  async shifts(query: ShiftsReportQueryDto) {
    const range = this.range(query);
    const shifts = await this.repo.shifts(range, {
      dateField: query.dateField,
      cashierId: query.cashierId,
    });
    const items = shifts.map((shift) => ({
      ...shift,
      difference:
        shift.expectedCash !== null && shift.countedCash !== null
          ? subMoney(shift.countedCash, shift.expectedCash)
          : null,
    }));
    return {
      from: range.from,
      to: range.to,
      shift: null,
      items,
      totals: {
        paymentsCount: items.reduce((sum, item) => sum + item.paymentsCount, 0),
        ordersCount: items.reduce((sum, item) => sum + item.ordersCount, 0),
        revenue: sumBy(items, (item) => item.revenue),
        pending: sumBy(items, (item) => item.pending),
        pendingCount: items.reduce((sum, item) => sum + item.pendingCount, 0),
        ...kindTotals(items),
      },
    };
  }

  async dishes(query: DishesReportQueryDto) {
    const { scope, period } = await this.resolveScope(query);
    const result = await this.repo.dishes(scope, {
      categoryId: query.categoryId,
      search: query.search,
      sortBy: query.sortBy,
      sortOrder: query.sortOrder,
      page: query.page,
      limit: query.limit,
    });
    const offset = (query.page - 1) * query.limit;
    return {
      ...period,
      ...paginated(
        result.items.map((item, index) => ({
          position: offset + index + 1,
          ...item,
          averagePrice: item.quantity ? money(item.revenue / item.quantity) : 0,
          profit: subMoney(item.revenue, item.cost),
          share: share(item.revenue, result.totals.revenue),
        })),
        result.total,
        query.page,
        query.limit,
      ),
      totals: {
        ...result.totals,
        profit: subMoney(result.totals.revenue, result.totals.cost),
      },
    };
  }

  async categories(query: ReportRangeQueryDto) {
    const { scope, period } = await this.resolveScope(query);
    const items = await this.repo.categories(scope);
    const revenue = sumBy(items, (item) => item.revenue);
    return {
      ...period,
      items: items.map((item) => ({
        ...item,
        profit: subMoney(item.revenue, item.cost),
        share: share(item.revenue, revenue),
      })),
      totals: {
        categoriesCount: items.length,
        quantity: items.reduce((sum, item) => sum + item.quantity, 0),
        revenue,
        cost: sumBy(items, (item) => item.cost),
        pendingQuantity: items.reduce(
          (sum, item) => sum + item.pendingQuantity,
          0,
        ),
        pendingRevenue: sumBy(items, (item) => item.pendingRevenue),
      },
    };
  }

  /** Dishes grouped by category — the "eye" drill-down and the printed sheet. */
  async categoryDishes(query: CategoryDishesQueryDto) {
    const { scope, period } = await this.resolveScope(query);
    const rows = await this.repo.categoryDishes(scope, query.categoryId);
    const groups = new Map<
      string,
      {
        categoryId: number | null;
        name: string;
        dishes: Omit<(typeof rows)[number], 'categoryId' | 'categoryName'>[];
      }
    >();
    for (const { categoryId, categoryName, ...dish } of rows) {
      const key = `${categoryId ?? 'none'}:${categoryName}`;
      const group = groups.get(key) ?? {
        categoryId,
        name: categoryName,
        dishes: [],
      };
      group.dishes.push(dish);
      groups.set(key, group);
    }
    const categories = [...groups.values()]
      .map((group) => ({
        ...group,
        quantity: group.dishes.reduce((sum, dish) => sum + dish.quantity, 0),
        revenue: sumBy(group.dishes, (dish) => dish.revenue),
        pendingQuantity: group.dishes.reduce(
          (sum, dish) => sum + dish.pendingQuantity,
          0,
        ),
        pendingRevenue: sumBy(group.dishes, (dish) => dish.pendingRevenue),
      }))
      .sort(
        (a, b) =>
          b.revenue - a.revenue ||
          b.pendingRevenue - a.pendingRevenue ||
          a.name.localeCompare(b.name, 'ru'),
      );
    return {
      ...period,
      categories,
      totals: {
        quantity: categories.reduce((sum, group) => sum + group.quantity, 0),
        revenue: sumBy(categories, (group) => group.revenue),
        pendingRevenue: sumBy(categories, (group) => group.pendingRevenue),
      },
    };
  }

  async cancellations(query: CancellationsReportQueryDto) {
    const { scope, period } = await this.resolveScope(query);
    const result = await this.repo.cancellations(scope, {
      scope: query.scope,
      userId: query.userId,
      waiterId: query.waiterId,
      sortBy: query.sortBy,
      sortOrder: query.sortOrder,
      page: query.page,
      limit: query.limit,
    });
    const offset = (query.page - 1) * query.limit;
    return {
      ...period,
      ...paginated(
        result.items.map((item, index) => ({
          position: offset + index + 1,
          ...item,
        })),
        result.total,
        query.page,
        query.limit,
      ),
      totals: result.totals,
    };
  }

  // ─────────────────────────────── Export ───────────────────────────────

  async export(kind: ReportKind, query: Record<string, unknown>) {
    const { period } = await this.resolveScope(query);
    const label = (value: string) =>
      formatDateTimeInZone(
        new Date(`${value}:00Z`),
        'UTC', // already local wall-clock time
      );
    const subtitle = period.shift
      ? t('Смена №{id} · {cashier} · {from} — {to}', {
          id: formatId(period.shift.id),
          cashier: period.shift.openedBy,
          from: label(period.from),
          to: label(period.to),
        })
      : t('Период: {from} — {to}', {
          from: label(period.from),
          to: label(period.to),
        });
    const dt = (value: unknown) =>
      formatDateTimeInZone(value as Date | string | null, this.timeZone);
    const all = { ...query, page: 1, limit: EXPORT_LIMIT };
    const kinds = [
      { header: t('Наличными'), key: 'cash', kind: 'money' as const },
      { header: t('Картой'), key: 'card', kind: 'money' as const },
      { header: t('Переводом'), key: 'transfer', kind: 'money' as const },
      { header: t('Другое'), key: 'other', kind: 'money' as const },
    ];
    let sheets: SheetSpec[];

    switch (kind) {
      case 'summary': {
        const data = await this.summary(query);
        const totals = data.totals;
        // A shift runs for hours, not days: the per-day sheet is a period thing.
        const byDay = period.shift
          ? []
          : await this.repo.byDay(this.range(query));
        sheets = [
          {
            name: t('Итоговый'),
            title: t('Итоговый отчёт'),
            subtitle,
            columns: [
              { header: t('Показатель'), key: 'label', width: 34 },
              { header: t('Значение'), key: 'value', width: 20, kind: 'money' },
            ],
            rows: [
              {
                label: t('Оплачено (по способам оплаты)'),
                value: totals.collected,
              },
              { label: t('Ожидает оплаты'), value: totals.pending.amount },
              {
                label: t('Выручка (оплаченные заказы)'),
                value: totals.revenue,
              },
              { label: t('Количество заказов'), value: totals.ordersCount },
              { label: t('Средний чек'), value: totals.averageCheck },
              { label: t('Гостей'), value: totals.guests },
              { label: t('Сумма позиций'), value: totals.subtotal },
              { label: t('Скидки'), value: totals.discounts },
              { label: t('Обслуживание'), value: totals.service },
              { label: t('Доставка'), value: totals.deliveryFees },
              { label: t('Себестоимость'), value: totals.itemsCost },
              { label: t('Валовая прибыль'), value: totals.grossProfit },
              { label: t('Доля официантов'), value: totals.waiterCommission },
              {
                label: t('Отменено заказов (шт.)'),
                value: totals.cancelledOrders.count,
              },
              {
                label: t('Отменено заказов (сумма)'),
                value: totals.cancelledOrders.amount,
              },
              {
                label: t('Отменено позиций (сумма)'),
                value: totals.cancelledItems.amount,
              },
            ],
          },
          {
            name: t('Способы оплаты'),
            title: t('Способы оплаты'),
            subtitle,
            columns: [
              { header: t('Способ оплаты'), key: 'name', width: 26 },
              { header: t('Заказов'), key: 'ordersCount', kind: 'number' },
              { header: t('Сумма'), key: 'amount', kind: 'money', width: 18 },
            ],
            rows: data.paymentMethods,
            totals: { name: t('Итого'), amount: totals.collected },
          },
          {
            name: t('Типы заказов'),
            title: t('Типы заказов'),
            subtitle,
            columns: [
              { header: t('Тип'), key: 'label', width: 20 },
              { header: t('Заказов'), key: 'count', kind: 'number' },
              { header: t('Сумма'), key: 'amount', kind: 'money', width: 18 },
            ],
            rows: [
              ...data.byType.map((row) => ({
                ...row,
                label: ORDER_TYPE_LABELS[row.type],
              })),
              {
                label: t('Отменено'),
                count: totals.cancelledOrders.count,
                amount: totals.cancelledOrders.amount,
              },
            ],
          },
          {
            name: t('Топ блюд'),
            title: t('Топ блюд'),
            subtitle,
            columns: [
              { header: '№', key: 'position', kind: 'number', width: 6 },
              { header: t('Блюдо'), key: 'name', width: 34 },
              { header: t('Кол-во'), key: 'quantity', kind: 'quantity' },
              {
                header: t('Выручка'),
                key: 'revenue',
                kind: 'money',
                width: 18,
              },
            ],
            rows: data.topDishes.map((dish, index) => ({
              ...dish,
              position: index + 1,
            })),
          },
          {
            name: t('Официанты'),
            title: t('Официанты — доля'),
            subtitle,
            columns: [
              { header: t('Сотрудник'), key: 'fullName', width: 28 },
              { header: t('Процент'), key: 'percent', kind: 'percent' },
              { header: t('Заказов'), key: 'ordersCount', kind: 'number' },
              { header: t('Доля'), key: 'share', kind: 'money', width: 18 },
            ],
            rows: data.waiters.map((row) => ({
              ...row,
              fullName: row.fullName ?? t('Без официанта'),
            })),
            totals: { fullName: t('Итого'), share: totals.waiterCommission },
          },
          ...(byDay.length
            ? [
                {
                  name: t('По дням'),
                  title: t('Выручка по дням'),
                  subtitle,
                  columns: [
                    { header: t('Дата'), key: 'date', width: 14 },
                    {
                      header: t('Заказов'),
                      key: 'count',
                      kind: 'number' as const,
                    },
                    {
                      header: t('Выручка'),
                      key: 'amount',
                      kind: 'money' as const,
                      width: 18,
                    },
                  ],
                  rows: byDay.map((row) => ({
                    ...row,
                    date: row.date.split('-').reverse().join('.'),
                  })),
                },
              ]
            : []),
        ];
        break;
      }
      case 'orders': {
        const data = await this.ordersReport(
          all as unknown as OrdersReportQueryDto,
        );
        sheets = [
          {
            name: t('Заказы'),
            title: t('Отчёт по заказам'),
            subtitle: `${subtitle} · ${data.dateField === 'closedAt' ? t('по закрытию') : t('по открытию')}`,
            columns: [
              { header: 'ID', key: 'id', width: 9, kind: 'number' },
              { header: t('Номер'), key: 'number', width: 9, kind: 'number' },
              { header: t('Тип'), key: 'type', width: 12 },
              { header: t('Статус'), key: 'status', width: 12 },
              { header: t('Стол'), key: 'table', width: 18 },
              { header: tc('время', 'Открыт'), key: 'createdAt', width: 18 },
              { header: tc('время', 'Закрыт'), key: 'closedAt', width: 18 },
              { header: t('Официант'), key: 'waiter', width: 20 },
              { header: t('Закрыл'), key: 'closedBy', width: 20 },
              {
                header: t('Смена №'),
                key: 'shiftId',
                width: 9,
                kind: 'number',
              },
              { header: t('Блюд'), key: 'itemsCount', kind: 'quantity' },
              { header: t('Сумма'), key: 'total', kind: 'money' },
              { header: t('Тип оплаты'), key: 'payments', width: 30 },
            ],
            rows: data.items.map((order) => ({
              ...order,
              id: idCell(order.id),
              number: orderNumberCell(order.number),
              shiftId: order.shiftId === null ? '' : idCell(order.shiftId),
              type: ORDER_TYPE_LABELS[order.type],
              status: ORDER_STATUS_LABELS[order.status],
              table: order.table?.name ?? '',
              createdAt: dt(order.createdAt),
              closedAt: dt(order.closedAt ?? order.cancelledAt),
              waiter: order.waiter?.fullName ?? '',
              closedBy: order.closedBy ?? order.cancelledBy ?? '',
              payments: order.payments
                .map((payment) => `${payment.name}: ${payment.amount}`)
                .join('; '),
            })),
            totals: {
              id: t('Итого'),
              itemsCount: data.totals.itemsCount,
              total: data.totals.revenue,
            },
          },
        ];
        break;
      }
      case 'tables': {
        const data = await this.tables(query);
        sheets = [
          {
            name: t('По столам'),
            title: t('Отчёт по столам'),
            subtitle,
            columns: [
              { header: t('Стол'), key: 'tableName', width: 20 },
              { header: t('Зал'), key: 'hallName', width: 26 },
              { header: t('Заказов'), key: 'ordersCount', kind: 'number' },
              {
                header: t('Выручка'),
                key: 'revenue',
                kind: 'money',
                width: 18,
              },
              { header: t('Ожидает оплаты'), key: 'pending', kind: 'money' },
              { header: t('Средний чек'), key: 'averageCheck', kind: 'money' },
              { header: t('Гостей'), key: 'guests', kind: 'number' },
              {
                header: t('Среднее время, мин'),
                key: 'averageMinutes',
                kind: 'number',
              },
            ],
            rows: data.items,
            totals: {
              tableName: t('Итого'),
              ordersCount: data.totals.ordersCount,
              revenue: data.totals.revenue,
              pending: data.totals.pending,
              averageCheck: data.totals.averageCheck,
              guests: data.totals.guests,
            },
          },
        ];
        break;
      }
      case 'employees': {
        const data = await this.employees(query);
        const { service } = data.percent;
        sheets = [
          {
            name: t('По сотрудникам'),
            title: t('Отчёт по сотрудникам'),
            subtitle,
            columns: [
              { header: t('Сотрудник'), key: 'fullName', width: 26 },
              { header: t('Процент'), key: 'percent', kind: 'percent' },
              { header: t('Заказов'), key: 'ordersCount', kind: 'number' },
              {
                header: t('Выручка'),
                key: 'revenue',
                kind: 'money',
                width: 16,
              },
              {
                header: t('Без {percent}%', { percent: service }),
                key: 'net',
                kind: 'money',
              },
              {
                header: t('Без {percent}% и С собой', { percent: service }),
                key: 'base',
                kind: 'money',
                width: 20,
              },
              {
                header: t('{percent}% от базы', { percent: service }),
                key: 'service',
                kind: 'money',
              },
              { header: t('Доля'), key: 'share', kind: 'money' },
              { header: t('Расход'), key: 'expenses', kind: 'money' },
              { header: t('К выплате'), key: 'payout', kind: 'money' },
              {
                header: t('Ожидает оплаты'),
                key: 'pendingRevenue',
                kind: 'money',
              },
            ],
            rows: data.items.map((item) => ({
              ...item,
              fullName: item.fullName ?? t('Без официанта'),
              pendingRevenue: item.pending.revenue,
            })),
            totals: {
              fullName: t('Итого'),
              ...data.totals,
              pendingRevenue: data.totals.pending.revenue,
            },
          },
        ];
        break;
      }
      case 'cashiers': {
        const data = await this.cashiers(query);
        sheets = [
          {
            name: t('По кассирам'),
            title: t('Отчёт по кассирам'),
            subtitle,
            columns: [
              { header: t('Кассир'), key: 'fullName', width: 26 },
              { header: t('Платежей'), key: 'paymentsCount', kind: 'number' },
              {
                header: t('Выручка'),
                key: 'revenue',
                kind: 'money',
                width: 18,
              },
              ...kinds,
            ],
            rows: data.items,
            totals: { fullName: t('Итого'), ...data.totals },
          },
        ];
        break;
      }
      case 'shifts': {
        const data = await this.shifts(query);
        sheets = [
          {
            name: t('По сменам'),
            title: t('Отчёт по сменам'),
            subtitle,
            columns: [
              { header: t('№ смены'), key: 'id', kind: 'number', width: 10 },
              { header: t('Кассир'), key: 'openedBy', width: 20 },
              { header: tc('время', 'Открыта'), key: 'openedAt', width: 18 },
              { header: tc('время', 'Закрыта'), key: 'closedAt', width: 18 },
              { header: t('Статус'), key: 'status', width: 12 },
              { header: t('Платежей'), key: 'paymentsCount', kind: 'number' },
              {
                header: t('Выручка'),
                key: 'revenue',
                kind: 'money',
                width: 18,
              },
              { header: t('Ожидает оплаты'), key: 'pending', kind: 'money' },
              ...kinds,
              {
                header: t('Ожидалось в кассе'),
                key: 'expectedCash',
                kind: 'money',
                width: 18,
              },
              { header: t('Фактически'), key: 'countedCash', kind: 'money' },
              { header: t('Расхождение'), key: 'difference', kind: 'money' },
            ],
            rows: data.items.map((item) => ({
              ...item,
              id: idCell(item.id),
              openedAt: dt(item.openedAt),
              closedAt: dt(item.closedAt),
              status: item.status === 'OPEN' ? t('Открыта') : t('Закрыта'),
            })),
            totals: { id: t('Итого'), ...data.totals },
          },
        ];
        break;
      }
      case 'dishes': {
        const data = await this.dishes(all as unknown as DishesReportQueryDto);
        sheets = [
          {
            name: t('По блюдам'),
            title: t('Отчёт по блюдам'),
            subtitle,
            columns: [
              { header: '№', key: 'position', kind: 'number', width: 6 },
              { header: t('Блюдо'), key: 'name', width: 32 },
              { header: t('Категория'), key: 'categoryName', width: 22 },
              { header: t('Ед.'), key: 'unit', width: 8 },
              {
                header: t('Оплачено, кол-во'),
                key: 'quantity',
                kind: 'quantity',
              },
              {
                header: t('Выручка'),
                key: 'revenue',
                kind: 'money',
                width: 16,
              },
              {
                header: t('Ожидает, кол-во'),
                key: 'pendingQuantity',
                kind: 'quantity',
              },
              {
                header: t('Ожидает, сумма'),
                key: 'pendingRevenue',
                kind: 'money',
              },
              {
                header: t('Отменено, кол-во'),
                key: 'cancelledQuantity',
                kind: 'quantity',
              },
              {
                header: t('Отменено, сумма'),
                key: 'cancelledAmount',
                kind: 'money',
              },
              { header: t('Себестоимость'), key: 'cost', kind: 'money' },
              { header: t('Прибыль'), key: 'profit', kind: 'money' },
            ],
            rows: data.items.map((item) => ({
              ...item,
              unit: DISH_UNIT_LABELS[item.unit as DishUnit] ?? item.unit,
            })),
            totals: { name: t('Итого'), ...data.totals },
          },
        ];
        break;
      }
      case 'categories': {
        const data = await this.categoryDishes(query);
        sheets = [
          {
            name: t('По категориям'),
            title: t('Отчёт по категориям'),
            subtitle,
            columns: [
              { header: t('Категория / блюдо'), key: 'name', width: 34 },
              { header: t('Кол-во'), key: 'quantity', kind: 'quantity' },
              {
                header: t('Выручка'),
                key: 'revenue',
                kind: 'money',
                width: 18,
              },
              {
                header: t('Ожидает, кол-во'),
                key: 'pendingQuantity',
                kind: 'quantity',
              },
              {
                header: t('Ожидает, сумма'),
                key: 'pendingRevenue',
                kind: 'money',
              },
            ],
            rows: data.categories.flatMap((group) => [
              { ...group, name: group.name.toUpperCase() },
              ...group.dishes.map((dish) => ({
                ...dish,
                name: `    ${dish.name}`,
              })),
            ]),
            totals: {
              name: t('Итого'),
              quantity: data.totals.quantity,
              revenue: data.totals.revenue,
              pendingRevenue: data.totals.pendingRevenue,
            },
          },
        ];
        break;
      }
      case 'cancellations': {
        const data = await this.cancellations(
          all as unknown as CancellationsReportQueryDto,
        );
        sheets = [
          {
            name: t('Отмены'),
            title: t('Отчёт по отменам'),
            subtitle,
            columns: [
              { header: t('Номер заказа'), key: 'orderNumber', kind: 'number' },
              { header: t('Блюдо'), key: 'name', width: 28 },
              { header: t('Кол-во'), key: 'quantity', kind: 'quantity' },
              { header: t('Цена'), key: 'price', kind: 'money' },
              { header: t('Сумма потерь'), key: 'amount', kind: 'money' },
              { header: t('Сотрудник'), key: 'cancelledBy', width: 20 },
              { header: t('Дата отмены'), key: 'cancelledAt', width: 18 },
              { header: t('Причина'), key: 'reason', width: 30 },
              { header: t('Официант'), key: 'waiter', width: 20 },
              { header: t('Отмена заказа'), key: 'orderCancelled', width: 14 },
            ],
            rows: data.items.map((item) => ({
              ...item,
              orderNumber: orderNumberCell(item.orderNumber),
              cancelledAt: dt(item.cancelledAt),
              orderCancelled: item.orderCancelled ? t('Да') : t('Нет'),
            })),
            totals: {
              orderNumber: t('Итого'),
              quantity: data.totals.quantity,
              amount: data.totals.amount,
            },
          },
        ];
        break;
      }
      default:
        throw new BadRequestException(t('Неизвестный отчёт'));
    }

    const stamp = (value: string) =>
      value.replace(/[-:]/g, '').replace('T', '-');
    return {
      buffer: await this.excel.build(sheets),
      // ASCII only: the name travels in a Content-Disposition header.
      fileName: period.shift
        ? `${kind}_shift-${period.shift.id}.xlsx`
        : `${kind}_${stamp(period.from)}_${stamp(period.to)}.xlsx`,
    };
  }
}
