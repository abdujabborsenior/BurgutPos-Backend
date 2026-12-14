import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AppConfig } from '../../config/configuration';
import {
  DiscountType,
  ExpenseKind,
  FRACTIONAL_DISH_UNITS,
  OrderItemStatus,
  OrderPrintKind,
  OrderStatus,
  OrderType,
  PaymentMethodType,
} from '../../common/constants/enums';
import {
  formatQuantity,
  formatSum,
  ORDER_TYPE_LABELS,
} from '../../common/constants/labels';
import {
  Permission,
  WAITER_PERMISSION,
} from '../../common/constants/permissions';
import { inRussian, t } from '../../common/i18n/t';
import { type AuthUser, hasPermission } from '../../common/types/auth-user';
import { paginated } from '../../common/types/paginated';
import { optionalDateRange } from '../../common/utils/date-range';
import { dateInTimeZone } from '../../common/utils/dates';
import { formatId } from '../../common/utils/device-ids';
import { formatOrderNumber } from '../../common/utils/order-number';
import { isUniqueViolation } from '../../common/utils/pg-errors';
import {
  addMoney,
  compare,
  isWhole,
  money,
  mulMoney,
  qty,
  subMoney,
  subQty,
  sumMoney,
} from '../../common/utils/money';
import { TransactionService } from '../../database/transaction/transaction.service';
import { AuditAction } from '../audit/audit.actions';
import { AuditService } from '../audit/audit.service';
import { HallsService } from '../halls/halls.service';
import { DishesService } from '../menu/dishes.service';
import { PaymentMethodsService } from '../payment-methods/payment-methods.service';
import { PrintersService } from '../printers/printers.service';
import { RealtimeService } from '../realtime/realtime.service';
import { SettingsService } from '../settings/settings.service';
import { ShiftsService } from '../shifts/shifts.service';
import { StockService } from '../stock/stock.service';
import { UsersService } from '../users/users.service';
import type {
  AddItemsDto,
  CancelItemDto,
  CancelOrderDto,
  ChangeOrderTypeDto,
  ChangeWaiterDto,
  CreateOrderDto,
  DiscountDto,
  LockOrderDto,
  MergeOrderDto,
  MoveOrderDto,
  OrderLineDto,
  OrderListQueryDto,
  PayOrderDto,
  ReopenOrderDto,
  UpdateOrderDto,
} from './dto/order.dto';
import type { OrderItem } from './entities/order-item.entity';
import type { OrderPrint } from './entities/order-print.entity';
import type { Order } from './entities/order.entity';
import type { Payment } from './entities/payment.entity';
import { calculateOrderTotals, serviceChargePercent } from './order-calculator';
import { buildOrderHistory, type OrderHistoryEvent } from './order-history';
import {
  type OrderOwner,
  ownsOrder,
  seesOrderMoney,
  withoutMoney,
} from './order-money';
import { OrderCountersRepository } from './repo/order-counters.repository';
import { OrderItemsRepository } from './repo/order-items.repository';
import { OrderPrintsRepository } from './repo/order-prints.repository';
import { OrdersRepository } from './repo/orders.repository';
import { PaymentsRepository } from './repo/payments.repository';
import {
  TableDraftsService,
  type TableDraftView,
} from './table-drafts.service';

const userRef = (user: { id: number; fullName: string } | null | undefined) =>
  user ? { id: user.id, fullName: user.fullName } : null;

/**
 * «Блокировка стола» lives as long as the editing screen keeps sending
 * heartbeats (every 30 s); a lock older than this is treated as free.
 */
export const ORDER_LOCK_TTL_MS = 90_000;

@Injectable()
export class OrdersService {
  private readonly timeZone: string;

  constructor(
    private readonly orders: OrdersRepository,
    private readonly items: OrderItemsRepository,
    private readonly payments: PaymentsRepository,
    private readonly orderNumbers: OrderCountersRepository,
    private readonly prints: OrderPrintsRepository,
    private readonly printers: PrintersService,
    private readonly halls: HallsService,
    private readonly dishes: DishesService,
    private readonly stock: StockService,
    private readonly shifts: ShiftsService,
    private readonly settings: SettingsService,
    private readonly users: UsersService,
    private readonly paymentMethods: PaymentMethodsService,
    private readonly tx: TransactionService,
    private readonly realtime: RealtimeService,
    private readonly audit: AuditService,
    private readonly tableDrafts: TableDraftsService,
    config: ConfigService,
  ) {
    this.timeZone = config.getOrThrow<AppConfig>('app').timezone;
  }

  // ───────────────────────────── Board & lists ─────────────────────────────

  /** A colleague's sums are left out: see `order-money.ts`. */
  async board(actor: AuthUser) {
    const [halls, openOrders, drafts] = await Promise.all([
      this.halls.activeHallsWithTables(),
      this.orders.findOpenTableOrders(),
      this.tableDrafts.forBoard(),
    ]);
    const counts = await this.orders.lineCounts(
      openOrders.map((order) => order.id),
    );
    // Two computers without the internet may each have opened an order at one
    // table: the «parallel» ones come after the table's own.
    const byTable = new Map<number | null, Order[]>();
    for (const order of openOrders)
      byTable.set(order.tableId, [
        ...(byTable.get(order.tableId) ?? []),
        order,
      ]);
    const view = (order: Order) => ({
      id: order.id,
      number: order.number,
      createdAt: order.createdAt,
      total: seesOrderMoney(order, actor) ? order.total : null,
      guests: order.guests,
      itemsCount: counts.get(order.id)?.items ?? 0,
      removedCount: counts.get(order.id)?.removed ?? 0,
      precheckAt: order.precheckAt,
      precheckCount: order.precheckCount,
      waiter: userRef(order.waiter),
      lock: this.lockView(order),
    });
    const draftView = (draft: TableDraftView | undefined) =>
      draft
        ? {
            ...draft,
            total:
              actor.isSuperadmin || draft.user.id === actor.id
                ? draft.total
                : null,
          }
        : null;
    return halls.map((hall) => ({
      id: hall.id,
      name: hall.name,
      /** The hall's own service charge (null — the general setting applies). */
      servicePercent: hall.servicePercent,
      tables: (hall.tables ?? []).map((table) => {
        const [order, ...others] = byTable.get(table.id) ?? [];
        return {
          id: table.id,
          name: table.name,
          seats: table.seats,
          order: order ? view(order) : null,
          otherOrders: others.map(view),
          // «Стол занят — оформляется заказ»: someone is putting a new order
          // together here and has not sent it yet.
          draft: order ? null : draftView(drafts.get(table.id)),
        };
      }),
    }));
  }

  /** Open orders per channel; a table being ordered for counts as taken too. */
  async counters() {
    const [counts, drafts] = await Promise.all([
      this.orders.countOpenByType(),
      this.tableDrafts.forBoard(),
    ]);
    return {
      ...counts,
      [OrderType.Table]: counts[OrderType.Table] + drafts.size,
    };
  }

  async list(query: OrderListQueryDto, actor: AuthUser) {
    const range = optionalDateRange(query);
    const waiterId = query.mine ? actor.id : query.waiterId;
    // Their own orders only (or the superadmin): every sum may be shown.
    const seesAll = actor.isSuperadmin || waiterId === actor.id;
    const { items, total, sum } = await this.orders.list({
      page: query.page,
      limit: query.limit,
      search: query.search,
      status: query.status,
      type: query.type,
      waiterId,
      from: range.from,
      until: range.until,
      dateField: 'createdAt',
      timeZone: this.timeZone,
      // Sorted by sum, the rows would tell whose bill is the bigger one.
      sortBy: query.sortBy === 'total' && !seesAll ? 'createdAt' : query.sortBy,
      sortOrder: query.sortOrder ?? 'DESC',
    });
    const counts = await this.orders.lineCounts(items.map((order) => order.id));
    return {
      ...paginated(
        items.map((order) => {
          const view = this.toListView(
            order,
            counts.get(order.id) ?? { items: 0, removed: 0 },
          );
          return seesOrderMoney(order, actor) ? view : withoutMoney(view);
        }),
        total,
        query.page,
        query.limit,
      ),
      sum: seesAll ? sum : null,
    };
  }

  /**
   * The whole order, money included: their own (as its waiter or creator),
   * anyone's with «Управление чужими столами» (they take the payment) or the
   * reports. «Просмотр заказа» alone gives the contents without the bill —
   * see `preview`.
   */
  async getForViewer(id: number, actor: AuthUser) {
    const order = await this.getDetail(id);
    this.assertCanRead(
      {
        waiterId: order.waiter?.id ?? null,
        createdById: order.createdBy?.id ?? null,
      },
      actor,
    );
    return order;
  }

  /**
   * «Просмотр заказа»: what is on the table, without opening the order. The
   * prices come only to the one it belongs to and to the superadmin — anyone
   * else looks at a colleague's dishes, not at the bill.
   */
  async preview(id: number, actor: AuthUser) {
    const order = await this.orders.findDetailed(id);
    if (!order) throw new NotFoundException(t('Заказ не найден'));
    if (
      !ownsOrder(order, actor) &&
      !hasPermission(actor, Permission.OrdersPreview)
    ) {
      throw new ForbiddenException(t('Это заказ другого официанта'));
    }
    const items = await this.items.findByOrder(id);
    const view = this.toListView(order, this.countLines(items));
    const lines = items.map((item) => this.toItemView(item));
    const servicePercent = order.servicePercent;
    if (seesOrderMoney(order, actor)) {
      return { ...view, servicePercent, items: lines };
    }
    return {
      ...withoutMoney(view),
      servicePercent,
      items: lines.map((line) => ({ ...line, price: null, total: null })),
    };
  }

  /** «История сервиса»: what happened to the order, oldest first. */
  async history(id: number, actor: AuthUser): Promise<OrderHistoryEvent[]> {
    const order = await this.getForViewer(id, actor);
    const refs = [{ type: 'order', id }];
    if (order.expense) refs.push({ type: 'expense', id: order.expense.id });
    const [journal, target] = await Promise.all([
      this.audit.forEntities(refs),
      order.mergedIntoId !== null
        ? this.orders.findDetailed(order.mergedIntoId)
        : Promise.resolve(null),
    ]);
    return buildOrderHistory(order, journal, target?.number ?? null);
  }

  async getDetail(id: number) {
    const order = await this.orders.findDetailed(id);
    if (!order) throw new NotFoundException(t('Заказ не найден'));
    const [items, payments, prints, expense] = await Promise.all([
      this.items.findByOrder(id),
      this.payments.findByOrder(id),
      this.prints.findByOrder(id),
      this.orders.findExpenseLink(id),
    ]);
    return { ...this.toDetailView(order, items, payments, prints), expense };
  }

  // ─────────────────────────────── Commands ───────────────────────────────

  async create(dto: CreateOrderDto, actor: AuthUser) {
    if (dto.type !== OrderType.Table && dto.tableId !== undefined) {
      throw new BadRequestException(
        t('Стол указывается только для заказов за столом'),
      );
    }
    if (
      dto.type !== OrderType.Delivery &&
      (dto.deliveryAddress || dto.deliveryFee)
    ) {
      throw new BadRequestException(
        t('Адрес и стоимость доставки указываются только для доставки'),
      );
    }

    const { orderId, addedItemIds } = await this.tx.run(async () => {
      const shift = await this.shifts.requireOpenShift();
      const table =
        dto.type === OrderType.Table
          ? await this.halls.getTableForOrder(dto.tableId as number)
          : null;
      if (table) await this.tableDrafts.assertFree(table.id, actor);
      const waiterId = await this.resolveWaiter(dto.waiterId, actor);
      const settings = await this.settings.get();
      const servicePercent = serviceChargePercent(dto.type, table, settings);
      const businessDate = dateInTimeZone(new Date(), this.timeZone);
      const number = await this.orderNumbers.next(businessDate);

      // The partial unique index uq_orders_open_table rejects a second open
      // order on the same table even under concurrent requests.
      const id = await this.orders.insert({
        businessDate,
        number,
        type: dto.type,
        status: OrderStatus.Open,
        tableId: table?.id ?? null,
        waiterId,
        createdById: actor.id,
        shiftId: shift.id,
        guests: dto.guests ?? null,
        customerName: dto.customerName ?? null,
        customerPhone: dto.customerPhone ?? null,
        deliveryAddress:
          dto.type === OrderType.Delivery
            ? (dto.deliveryAddress ?? null)
            : null,
        deliveryFee:
          dto.type === OrderType.Delivery ? money(dto.deliveryFee ?? 0) : 0,
        comment: dto.comment ?? null,
        servicePercent,
      });
      const order = await this.lockOpenOrder(id);
      const added = await this.appendItems(order, dto.items, actor);
      if (table) await this.tableDrafts.clear(table.id);
      this.notify();
      return { orderId: id, addedItemIds: added };
    });
    return { order: await this.getDetail(orderId), addedItemIds };
  }

  async addItems(orderId: number, dto: AddItemsDto, actor: AuthUser) {
    const addedItemIds = await this.tx.run(async () => {
      const order = await this.lockOpenOrder(orderId);
      this.assertCanModify(order, actor);
      this.assertNotLocked(order, actor);
      const added = await this.appendItems(order, dto.items, actor);
      this.notify();
      return added;
    });
    return { order: await this.getDetail(orderId), addedItemIds };
  }

  async cancelItem(
    orderId: number,
    itemId: number,
    dto: CancelItemDto,
    actor: AuthUser,
  ) {
    await this.tx.run(async () => {
      const order = await this.lockOpenOrder(orderId);
      this.assertCanModify(order, actor);
      this.assertNotLocked(order, actor);
      const item = await this.items.findByIdForUpdate(itemId);
      if (!item || item.orderId !== orderId)
        throw new NotFoundException(t('Позиция не найдена'));
      if (item.status !== OrderItemStatus.Active) {
        throw new ConflictException(t('Позиция уже отменена'));
      }
      const quantity = qty(dto.quantity);
      if (compare(quantity, item.quantity) > 0) {
        throw new BadRequestException(
          t('Нельзя отменить больше, чем заказано'),
        );
      }
      if (!FRACTIONAL_DISH_UNITS.includes(item.unit) && !isWhole(quantity)) {
        throw new BadRequestException(t('Укажите целое количество'));
      }
      const returnToStock = dto.returnToStock ?? true;
      const cancellation = {
        cancelledById: actor.id,
        cancelledAt: new Date(),
        cancelReason: dto.reason,
        stockReturned: returnToStock,
      };

      if (compare(quantity, item.quantity) === 0) {
        await this.items.update(item.id, {
          ...cancellation,
          status: OrderItemStatus.Cancelled,
        });
      } else {
        // Partial cancellation splits the line: the active remainder keeps the
        // original id, the cancelled part becomes its own line for reporting.
        const remaining = subQty(item.quantity, quantity);
        await this.items.update(item.id, {
          quantity: remaining,
          total: mulMoney(item.price, remaining),
        });
        await this.items.insertMany([
          {
            ...this.cloneLine(item),
            quantity,
            total: mulMoney(item.price, quantity),
            status: OrderItemStatus.Cancelled,
            ...cancellation,
          },
        ]);
      }

      if (returnToStock) {
        await this.stock.returnFromSale([{ dishId: item.dishId, quantity }], {
          orderId,
          userId: actor.id,
          comment: dto.reason,
        });
      }
      await this.recalculate(order, { resetPrecheck: true });
      const title = await this.describe(order);
      await this.audit.record(
        actor,
        inRussian(() => ({
          action: AuditAction.OrderItemCancel,
          entityType: 'order',
          entityId: orderId,
          summary: `${title}: отменено «${item.name}» × ${formatQuantity(quantity)} на ${formatSum(mulMoney(item.price, quantity))}. Причина: ${dto.reason}${returnToStock ? '' : ' (без возврата на склад)'}`,
        })),
      );
      this.notify();
    });
    return this.getDetail(orderId);
  }

  async update(orderId: number, dto: UpdateOrderDto, actor: AuthUser) {
    await this.tx.run(async () => {
      const order = await this.lockOpenOrder(orderId);
      this.assertCanModify(order, actor);
      this.assertNotLocked(order, actor);
      const isDelivery = order.type === OrderType.Delivery;
      if (!isDelivery && (dto.deliveryAddress || dto.deliveryFee)) {
        throw new BadRequestException(
          t('Адрес и стоимость доставки указываются только для доставки'),
        );
      }
      if (isDelivery && dto.deliveryAddress === null) {
        throw new BadRequestException(t('Укажите адрес доставки'));
      }
      if (isDelivery && dto.customerPhone === null) {
        throw new BadRequestException(t('Укажите телефон клиента'));
      }

      const patch: Partial<Order> = {};
      if (dto.guests !== undefined) patch.guests = dto.guests ?? null;
      if (dto.customerName !== undefined)
        patch.customerName = dto.customerName || null;
      if (dto.customerPhone !== undefined)
        patch.customerPhone = dto.customerPhone || null;
      if (dto.comment !== undefined) patch.comment = dto.comment || null;
      if (isDelivery && dto.deliveryAddress)
        patch.deliveryAddress = dto.deliveryAddress;
      if (isDelivery && dto.deliveryFee !== undefined)
        patch.deliveryFee = money(dto.deliveryFee);
      if (Object.keys(patch).length) await this.orders.update(orderId, patch);
      if (patch.deliveryFee !== undefined) {
        Object.assign(order, patch);
        await this.recalculate(order, { resetPrecheck: true });
      }
      this.notify();
    });
    return this.getDetail(orderId);
  }

  async changeWaiter(orderId: number, dto: ChangeWaiterDto, actor: AuthUser) {
    await this.tx.run(async () => {
      const order = await this.lockOpenOrder(orderId);
      this.assertCanModify(order, actor);
      this.assertNotLocked(order, actor);
      if (order.waiterId === dto.waiterId) return;
      if (
        !(await this.users.isActiveWithPermission(
          dto.waiterId,
          WAITER_PERMISSION,
        ))
      ) {
        throw new BadRequestException(
          t('Выбранный сотрудник не может обслуживать заказы'),
        );
      }
      await this.orders.update(orderId, { waiterId: dto.waiterId });
      const before = order.waiterId
        ? await this.users.getFullName(order.waiterId)
        : null;
      const after = await this.users.getFullName(dto.waiterId);
      const title = await this.describe(order);
      await this.audit.record(
        actor,
        inRussian(() => ({
          action: AuditAction.OrderWaiter,
          entityType: 'order',
          entityId: orderId,
          summary: `${title}: официант ${before ?? 'не назначен'} → ${after ?? '—'}`,
        })),
      );
      this.notify();
    });
    return this.getDetail(orderId);
  }

  async moveToTable(orderId: number, dto: MoveOrderDto, actor: AuthUser) {
    await this.tx.run(async () => {
      const order = await this.lockOpenOrder(orderId);
      this.assertCanModify(order, actor);
      this.assertNotLocked(order, actor);
      if (order.type !== OrderType.Table) {
        throw new BadRequestException(
          t('Перенос на другой стол доступен только для заказов за столом'),
        );
      }
      if (order.tableId === dto.tableId) {
        throw new BadRequestException(t('Заказ уже находится за этим столом'));
      }
      const table = await this.halls.getTableForOrder(dto.tableId);
      await this.tableDrafts.assertFree(table.id, actor);
      const from = await this.describe(order);
      await this.orders.update(orderId, { tableId: table.id });
      await this.tableDrafts.clear(table.id);
      await this.audit.record(
        actor,
        inRussian(() => ({
          action: AuditAction.OrderMove,
          entityType: 'order',
          entityId: orderId,
          summary: `${from} перенесён за «${table.name}»`,
        })),
      );
      this.notify();
    });
    return this.getDetail(orderId);
  }

  /** Joins tables: moves every line of this order into the target order. */
  async merge(orderId: number, dto: MergeOrderDto, actor: AuthUser) {
    if (orderId === dto.targetOrderId) {
      throw new BadRequestException(t('Нельзя объединить заказ с самим собой'));
    }
    await this.tx.run(async () => {
      // Lock both rows in ascending id order to rule out deadlocks.
      const [firstId, secondId] = [orderId, dto.targetOrderId].sort(
        (a, b) => a - b,
      );
      const first = await this.lockOpenOrder(firstId);
      const second = await this.lockOpenOrder(secondId);
      const source = first.id === orderId ? first : second;
      const target = first.id === orderId ? second : first;
      this.assertCanModify(source, actor);
      this.assertCanModify(target, actor);
      this.assertNotLocked(source, actor);
      this.assertNotLocked(target, actor);

      await this.items.moveAll(source.id, target.id);
      const guests =
        source.guests || target.guests
          ? (source.guests ?? 0) + (target.guests ?? 0)
          : null;
      await this.orders.update(target.id, { guests });
      target.guests = guests;
      await this.recalculate(target, { resetPrecheck: true });
      await this.orders.update(source.id, {
        status: OrderStatus.Merged,
        mergedIntoId: target.id,
        subtotal: 0,
        discountAmount: 0,
        serviceAmount: 0,
        total: 0,
        closedAt: new Date(),
        closedById: actor.id,
        lockedById: null,
        lockedAt: null,
      });
      const merged = await this.describe(source);
      const into = await this.describe(target);
      await this.audit.record(
        actor,
        inRussian(() => ({
          action: AuditAction.OrderMerge,
          entityType: 'order',
          entityId: target.id,
          summary: `${merged} объединён с заказом ${into}`,
        })),
      );
      this.notify();
    });
    return this.getDetail(dto.targetOrderId);
  }

  async applyDiscount(orderId: number, dto: DiscountDto, actor: AuthUser) {
    await this.tx.run(async () => {
      const order = await this.lockOpenOrder(orderId);
      this.assertCanModify(order, actor);
      this.assertNotLocked(order, actor);
      const value = money(dto.value);
      const remove = dto.type === null || value === 0;
      if (!remove && dto.type === DiscountType.Percent && value > 100) {
        throw new BadRequestException(t('Скидка не может превышать 100%'));
      }
      if (
        !remove &&
        dto.type === DiscountType.Amount &&
        compare(value, order.subtotal) > 0
      ) {
        throw new BadRequestException(
          t('Скидка не может превышать сумму заказа'),
        );
      }
      order.discountType = remove ? null : dto.type;
      order.discountValue = remove ? 0 : value;
      await this.orders.update(orderId, {
        discountType: order.discountType,
        discountValue: order.discountValue,
      });
      await this.recalculate(order, { resetPrecheck: true });
      const title = await this.describe(order);
      await this.audit.record(
        actor,
        inRussian(() => ({
          action: AuditAction.OrderDiscount,
          entityType: 'order',
          entityId: orderId,
          summary: remove
            ? `${title}: скидка снята`
            : `${title}: скидка ${
                dto.type === DiscountType.Percent
                  ? `${formatQuantity(value)}%`
                  : formatSum(value)
              } (−${formatSum(order.discountAmount)})`,
        })),
      );
      this.notify();
    });
    return this.getDetail(orderId);
  }

  async precheck(orderId: number, actor: AuthUser) {
    await this.tx.run(async () => {
      const order = await this.lockOpenOrder(orderId);
      this.assertCanModify(order, actor);
      this.assertNotLocked(order, actor);
      if ((await this.items.countActive(orderId)) === 0) {
        throw new ConflictException(t('В заказе нет позиций'));
      }
      await this.orders.update(orderId, {
        precheckAt: new Date(),
        precheckCount: order.precheckCount + 1,
      });
      await this.logPrint(orderId, OrderPrintKind.Precheck, actor);
      this.notify();
    });
    return this.getDetail(orderId);
  }

  /**
   * The receipt of a paid order went to the printer — right after payment or
   * reprinted later from the order or the reports. The browser prints; this
   * only adds the line to the order's print history.
   */
  async recordReceiptPrint(orderId: number, actor: AuthUser) {
    const order = await this.orders.findById(orderId);
    if (!order) throw new NotFoundException(t('Заказ не найден'));
    // The answer is the whole order with its sums.
    this.assertCanRead(order, actor);
    if (order.status !== OrderStatus.Paid) {
      throw new ConflictException(
        t('Чек печатается только для оплаченного заказа'),
      );
    }
    await this.logPrint(orderId, OrderPrintKind.Receipt, actor);
    return this.getDetail(orderId);
  }

  /** A history line: what, by whom and on which printer (its name is copied). */
  private async logPrint(
    orderId: number,
    kind: OrderPrintKind,
    actor: AuthUser,
  ) {
    const printer = await this.printers.defaultPrinter();
    await this.prints.record({
      orderId,
      kind,
      printerId: printer?.id ?? null,
      printerName: printer?.name ?? null,
      printedById: actor.id,
    });
  }

  async pay(orderId: number, dto: PayOrderDto, actor: AuthUser) {
    await this.tx.run(async () => {
      const order = await this.lockOpenOrder(orderId);
      this.assertCanModify(order, actor);
      this.assertNotLocked(order, actor);
      const shift = await this.shifts.requireOpenShift();
      if ((await this.items.countActive(orderId)) === 0) {
        throw new ConflictException(
          t('В заказе нет позиций. Отмените пустой заказ'),
        );
      }

      const total = order.total;
      const methods = await this.paymentMethods.getActiveByIds(
        dto.payments.map((payment) => payment.methodId),
      );
      const lines = dto.payments.map((payment) => ({
        methodId: payment.methodId,
        isCash: methods.get(payment.methodId)?.type === PaymentMethodType.Cash,
        amount: money(payment.amount),
      }));
      const received = sumMoney(lines.map((line) => line.amount));
      if (total > 0 && lines.length === 0) {
        throw new BadRequestException(t('Укажите способ оплаты'));
      }
      if (compare(received, total) < 0) {
        throw new BadRequestException(
          t('Недостаточно средств: к оплате {total}, внесено {received}', {
            total: formatSum(total),
            received: formatSum(received),
          }),
        );
      }
      const change = subMoney(received, total);
      const cashReceived = sumMoney(
        lines.filter((l) => l.isCash).map((l) => l.amount),
      );
      if (compare(change, cashReceived) > 0) {
        throw new BadRequestException(
          t(
            'Сдача выдаётся только наличными: безналичная оплата превышает сумму к оплате',
          ),
        );
      }

      // Change is taken back from cash lines (last first); payments store net amounts.
      let remainingChange = change;
      for (
        let index = lines.length - 1;
        index >= 0 && remainingChange > 0;
        index -= 1
      ) {
        const line = lines[index];
        if (!line.isCash) continue;
        const deducted = Math.min(line.amount, remainingChange);
        line.amount = subMoney(line.amount, deducted);
        remainingChange = subMoney(remainingChange, deducted);
      }
      const byMethod = new Map<number, number>();
      for (const line of lines) {
        if (line.amount <= 0) continue;
        byMethod.set(
          line.methodId,
          addMoney(byMethod.get(line.methodId) ?? 0, line.amount),
        );
      }
      await this.payments.insertMany(
        [...byMethod.entries()].map(([methodId, amount]) => ({
          orderId,
          methodId,
          amount,
          shiftId: shift.id,
          cashierId: actor.id,
        })),
      );
      await this.orders.update(orderId, {
        status: OrderStatus.Paid,
        paidAmount: total,
        receivedAmount: received,
        changeAmount: change,
        // The waiter's own percent at this moment; changing it later never
        // rewrites what was earned on this order.
        waiterPercent: await this.users.getWaiterPercent(order.waiterId),
        closedAt: new Date(),
        closedById: actor.id,
        lockedById: null,
        lockedAt: null,
      });
      this.notify(['dashboard', 'shift']);
    });
    return this.getDetail(orderId);
  }

  async cancel(orderId: number, dto: CancelOrderDto, actor: AuthUser) {
    await this.tx.run(async () => {
      const order = await this.lockOpenOrder(orderId);
      this.assertCanModify(order, actor);
      this.assertNotLocked(order, actor);
      const active = await this.items.findActiveByOrder(orderId);
      const returnToStock = dto.returnToStock ?? true;
      if (active.length && returnToStock) {
        await this.stock.returnFromSale(
          active.map((item) => ({
            dishId: item.dishId,
            quantity: item.quantity,
          })),
          { orderId, userId: actor.id, comment: dto.reason },
        );
      }
      const now = new Date();
      await this.items.cancelActive(orderId, {
        cancelledById: actor.id,
        cancelledAt: now,
        cancelReason: dto.reason,
        stockReturned: returnToStock,
      });
      // Totals are kept as a snapshot of the order at the moment of cancellation.
      await this.orders.update(orderId, {
        status: OrderStatus.Cancelled,
        cancelledAt: now,
        cancelledById: actor.id,
        cancelReason: dto.reason,
        lockedById: null,
        lockedAt: null,
      });
      const title = await this.describe(order);
      await this.audit.record(
        actor,
        inRussian(() => ({
          action: AuditAction.OrderCancel,
          entityType: 'order',
          entityId: orderId,
          summary: `${title} отменён на сумму ${formatSum(order.total)}. Причина: ${dto.reason}${returnToStock ? '' : ' (без возврата на склад)'}`,
        })),
      );
      this.notify(['dashboard', 'shift']);
    });
    return this.getDetail(orderId);
  }

  /**
   * «Восстановить заказ» — brings a paid or a cancelled order back to work.
   *
   * Paid: a wrong payment method, the guest orders more, or a refund (reopen,
   * then cancel). Payments are never deleted — each method's net amount is
   * reversed by a negative row in the open shift, so closed shifts keep
   * their figures and the current drawer is corrected by exactly what is
   * given back.
   *
   * Cancelled: the lines cancelled together with the order come back; the
   * stock they returned is taken from sale again (the usual rules about
   * negative stock apply).
   */
  async reopen(orderId: number, dto: ReopenOrderDto, actor: AuthUser) {
    const tableBusy = new ConflictException(
      t(
        'За этим столом уже открыт другой заказ — сначала закройте или перенесите его',
      ),
    );
    await this.tx.run(async () => {
      const order = await this.orders.findByIdForUpdate(orderId);
      if (!order) throw new NotFoundException(t('Заказ не найден'));
      if (
        order.status !== OrderStatus.Paid &&
        order.status !== OrderStatus.Cancelled
      ) {
        throw new ConflictException(
          order.status === OrderStatus.Open
            ? t('Заказ уже открыт')
            : t('Восстановить можно только оплаченный или отменённый заказ'),
        );
      }
      this.assertCanModify(order, actor);
      // A meal written off to «Расходы» is undone there (the expense goes too),
      // otherwise the drawer would keep the withdrawal of a reversed sale.
      const expense = await this.orders.findExpenseLink(orderId);
      if (expense && !expense.cancelled) {
        throw new ConflictException(
          t('Заказ списан на расход — отмените расход в разделе «Расходы»'),
        );
      }
      const shift = await this.shifts.requireOpenShift();
      if (order.tableId !== null) {
        await this.tableDrafts.assertFree(order.tableId, actor);
        if (await this.orders.hasOpenOrderAtTable(order.tableId, order.id)) {
          throw tableBusy;
        }
        await this.tableDrafts.clear(order.tableId);
      }

      const wasPaid = order.status === OrderStatus.Paid;
      let details: string;
      if (wasPaid) {
        const held = await this.payments.netByMethod(orderId);
        await this.payments.insertMany(
          [...held.entries()]
            .filter(([, amount]) => amount > 0)
            .map(([methodId, amount]) => ({
              orderId,
              methodId,
              amount: money(-amount),
              isReversal: true,
              shiftId: shift.id,
              cashierId: actor.id,
            })),
        );
        details = inRussian(
          () =>
            `был оплачен на ${formatSum(order.paidAmount)}, оплата сторнирована`,
        );
      } else {
        const lines = order.cancelledAt
          ? await this.items.findCancelledWithOrder(orderId, order.cancelledAt)
          : [];
        const returned = lines.filter((line) => line.stockReturned);
        if (returned.length) {
          await this.stock.consumeForSale(
            returned.map((line) => ({
              dishId: line.dishId,
              quantity: line.quantity,
            })),
            { orderId, userId: actor.id, comment: dto.reason },
          );
        }
        await this.items.restore(lines.map((line) => line.id));
        details = inRussian(
          () =>
            `был отменён (${order.cancelReason ?? 'без причины'}), позиций возвращено: ${lines.length}`,
        );
      }

      try {
        await this.orders.update(orderId, {
          status: OrderStatus.Open,
          paidAmount: 0,
          receivedAmount: 0,
          changeAmount: 0,
          waiterPercent: 0,
          closedAt: null,
          closedById: null,
          cancelledAt: null,
          cancelledById: null,
          cancelReason: null,
          precheckAt: null,
          reopenedAt: new Date(),
          reopenedById: actor.id,
          reopenReason: dto.reason,
          reopenCount: order.reopenCount + 1,
        });
      } catch (error) {
        // Lost the race for the table to an order opened a moment ago.
        if (isUniqueViolation(error, 'uq_orders_open_table')) throw tableBusy;
        throw error;
      }
      if (!wasPaid) {
        Object.assign(order, { status: OrderStatus.Open });
        await this.recalculate(order);
      }
      const title = await this.describe(order);
      await this.audit.record(
        actor,
        inRussian(() => ({
          action: AuditAction.OrderReopen,
          entityType: 'order',
          entityId: orderId,
          summary: `${title} восстановлен: ${details}. Причина: ${dto.reason}`,
          details: { from: wasPaid ? 'PAID' : 'CANCELLED' },
        })),
      );
      this.notify(['dashboard', 'shift']);
    });
    return this.getDetail(orderId);
  }

  /**
   * «Сменить тип заказа»: стол ⇄ с собой / доставка / зал. The service charge
   * follows the new type (the hall's own percent for a table), the delivery
   * fee exists only for delivery, the bill has to be printed again.
   */
  async changeType(orderId: number, dto: ChangeOrderTypeDto, actor: AuthUser) {
    await this.tx.run(async () => {
      const order = await this.lockOpenOrder(orderId);
      this.assertCanModify(order, actor);
      this.assertNotLocked(order, actor);
      if (order.type === dto.type && dto.type !== OrderType.Table) {
        throw new BadRequestException(t('Заказ уже этого типа'));
      }
      if (
        dto.type === OrderType.Table &&
        order.type === OrderType.Table &&
        order.tableId === dto.tableId
      ) {
        throw new BadRequestException(t('Заказ уже за этим столом'));
      }
      const table =
        dto.type === OrderType.Table
          ? await this.halls.getTableForOrder(dto.tableId as number)
          : null;
      if (table) await this.tableDrafts.assertFree(table.id, actor);
      const isDelivery = dto.type === OrderType.Delivery;
      const phone = dto.customerPhone ?? order.customerPhone;
      const address = dto.deliveryAddress ?? order.deliveryAddress;
      if (isDelivery && !phone)
        throw new BadRequestException(t('Укажите телефон клиента'));
      if (isDelivery && !address)
        throw new BadRequestException(t('Укажите адрес доставки'));

      const settings = await this.settings.get();
      const servicePercent = serviceChargePercent(dto.type, table, settings);
      const before = await this.describe(order);
      const fromType = order.type;
      const patch: Partial<Order> = {
        type: dto.type,
        tableId: table?.id ?? null,
        servicePercent,
        customerPhone: phone ?? null,
        customerName: dto.customerName ?? order.customerName,
        deliveryAddress: isDelivery ? address : null,
        deliveryFee: isDelivery
          ? money(dto.deliveryFee ?? order.deliveryFee ?? 0)
          : 0,
      };
      try {
        await this.orders.update(orderId, patch);
      } catch (error) {
        if (isUniqueViolation(error, 'uq_orders_open_table')) {
          throw new ConflictException(
            t('За этим столом уже открыт другой заказ'),
          );
        }
        throw error;
      }
      Object.assign(order, patch);
      if (table) await this.tableDrafts.clear(table.id);
      await this.recalculate(order, { resetPrecheck: true });
      await this.audit.record(
        actor,
        inRussian(() => ({
          action: AuditAction.OrderType,
          entityType: 'order',
          entityId: orderId,
          summary: `${before}: тип «${ORDER_TYPE_LABELS[fromType]}» → «${ORDER_TYPE_LABELS[dto.type]}»${table ? ` («${table.name}»)` : ''}`,
        })),
      );
      this.notify();
    });
    return this.getDetail(orderId);
  }

  /**
   * Takes (or renews) «блокировку стола» for the employee whose screen has
   * the order open. Someone else's live lock is refused with ORDER_LOCKED —
   * unless `force` and «Снять блокировку стола», then it is taken over.
   */
  async lock(orderId: number, dto: LockOrderDto, actor: AuthUser) {
    const result = await this.tx.run(async () => {
      const order = await this.lockOpenOrder(orderId);
      this.assertCanModify(order, actor);
      const holder = this.liveLockHolder(order, actor);
      if (holder !== null) {
        if (!dto.force) throw await this.lockedError(holder);
        if (!hasPermission(actor, Permission.TablesUnlock)) {
          throw new ForbiddenException(
            t('Недостаточно прав, чтобы снять блокировку стола'),
          );
        }
        const name = (await this.users.getFullName(holder)) ?? '—';
        const title = await this.describe(order);
        await this.audit.record(
          actor,
          inRussian(() => ({
            action: AuditAction.OrderUnlock,
            entityType: 'order',
            entityId: orderId,
            summary: `${title}: снята блокировка, заказ редактировал(а) ${name}`,
          })),
        );
      }
      const changed = order.lockedById !== actor.id || !this.isLive(order);
      const lockedAt = new Date();
      await this.orders.update(orderId, { lockedById: actor.id, lockedAt });
      return { changed, lockedAt };
    });
    if (result.changed) this.realtime.invalidate(['board', 'orders']);
    return {
      lock: {
        user: { id: actor.id, fullName: actor.fullName },
        lockedAt: result.lockedAt,
      },
    };
  }

  /** The screen was closed: frees the lock if this employee holds it. */
  async unlock(orderId: number, actor: AuthUser) {
    const released = await this.tx.run(async () => {
      const order = await this.orders.findByIdForUpdate(orderId);
      if (!order || order.lockedById !== actor.id) return false;
      await this.orders.update(orderId, { lockedById: null, lockedAt: null });
      return true;
    });
    if (released) this.realtime.invalidate(['board', 'orders']);
  }

  // ──────────────────────────── «Расходы» (meals) ────────────────────────────
  // These run inside the caller's transaction (ExpensesService), which also
  // writes the expense row and the log line.

  /**
   * A new order for a meal booked straight to «Расходы»: «Зал», no waiter,
   * no service charge. The dishes go through the usual path — stock is
   * taken, the lines can be printed for the kitchen.
   */
  async openForExpense(
    lines: OrderLineDto[],
    actor: AuthUser,
    comment: string | null,
  ) {
    const shift = await this.shifts.requireOpenShift();
    const businessDate = dateInTimeZone(new Date(), this.timeZone);
    const id = await this.orders.insert({
      businessDate,
      number: await this.orderNumbers.next(businessDate),
      type: OrderType.Hall,
      status: OrderStatus.Open,
      tableId: null,
      waiterId: null,
      createdById: actor.id,
      shiftId: shift.id,
      servicePercent: 0,
      // Whose meal it is — on the kitchen ticket and in «По заказам».
      comment,
    });
    const order = await this.lockOpenOrder(id);
    const addedItemIds = await this.appendItems(order, lines, actor);
    return { orderId: id, addedItemIds };
  }

  /**
   * Closes an open order as a meal of the house («Списать на расход»):
   *  - STAFF: status EXPENSE, nothing paid — not revenue;
   *  - OWNER: paid in full with `cashMethodId` — the boss's meal shows in
   *    «Наличные» like the user asked; the expense the caller writes takes
   *    the same cash out of the drawer again.
   * The service charge is dropped: the house does not charge itself.
   */
  async closeAsExpense(
    orderId: number,
    kind: ExpenseKind.Staff | ExpenseKind.Owner,
    cashMethodId: number | null,
    actor: AuthUser,
  ) {
    const order = await this.lockOpenOrder(orderId);
    this.assertCanModify(order, actor);
    this.assertNotLocked(order, actor);
    const shift = await this.shifts.requireOpenShift();
    if ((await this.items.countActive(orderId)) === 0) {
      throw new ConflictException(t('В заказе нет позиций'));
    }
    if (order.servicePercent !== 0) {
      order.servicePercent = 0;
      await this.orders.update(orderId, { servicePercent: 0 });
    }
    await this.recalculate(order);
    if (compare(order.total, 0) <= 0) {
      throw new ConflictException(t('Сумма расхода должна быть больше нуля'));
    }
    const closing: Partial<Order> = {
      closedAt: new Date(),
      closedById: actor.id,
      waiterPercent: 0,
      changeAmount: 0,
      lockedById: null,
      lockedAt: null,
    };
    if (kind === ExpenseKind.Owner) {
      if (cashMethodId === null) {
        throw new ConflictException(t('Не выбран способ оплаты «Наличные»'));
      }
      await this.payments.insertMany([
        {
          orderId,
          methodId: cashMethodId,
          amount: order.total,
          shiftId: shift.id,
          cashierId: actor.id,
        },
      ]);
      await this.orders.update(orderId, {
        ...closing,
        status: OrderStatus.Paid,
        paidAmount: order.total,
        receivedAmount: order.total,
      });
    } else {
      await this.orders.update(orderId, {
        ...closing,
        status: OrderStatus.Expense,
        paidAmount: 0,
        receivedAmount: 0,
      });
    }
    this.notify(['dashboard', 'shift']);
    return {
      shiftId: shift.id,
      total: order.total,
      title: await this.describe(order),
    };
  }

  /**
   * Undoes a meal booked to «Расходы»: the boss's cash sale is reversed by a
   * storno row (as «Восстановить» does), the lines are cancelled and — when
   * asked — their stock comes back. The order ends up «Отменён».
   */
  async cancelExpenseOrder(
    orderId: number,
    reason: string,
    returnToStock: boolean,
    actor: AuthUser,
  ) {
    const order = await this.orders.findByIdForUpdate(orderId);
    if (!order) throw new NotFoundException(t('Заказ не найден'));
    if (
      order.status !== OrderStatus.Expense &&
      order.status !== OrderStatus.Paid
    ) {
      throw new ConflictException(
        t('Заказ #{number} уже не числится расходом', {
          number: formatOrderNumber(order.number),
        }),
      );
    }
    const shift = await this.shifts.requireOpenShift();
    if (order.status === OrderStatus.Paid) {
      const held = await this.payments.netByMethod(orderId);
      await this.payments.insertMany(
        [...held.entries()]
          .filter(([, amount]) => amount > 0)
          .map(([methodId, amount]) => ({
            orderId,
            methodId,
            amount: money(-amount),
            isReversal: true,
            shiftId: shift.id,
            cashierId: actor.id,
          })),
      );
    }
    const active = await this.items.findActiveByOrder(orderId);
    if (active.length && returnToStock) {
      await this.stock.returnFromSale(
        active.map((item) => ({
          dishId: item.dishId,
          quantity: item.quantity,
        })),
        { orderId, userId: actor.id, comment: reason },
      );
    }
    const now = new Date();
    await this.items.cancelActive(orderId, {
      cancelledById: actor.id,
      cancelledAt: now,
      cancelReason: reason,
      stockReturned: returnToStock,
    });
    // A cancelled order has no closing time — it closes when cancelled.
    await this.orders.update(orderId, {
      status: OrderStatus.Cancelled,
      paidAmount: 0,
      receivedAmount: 0,
      changeAmount: 0,
      closedAt: null,
      closedById: null,
      cancelledAt: now,
      cancelledById: actor.id,
      cancelReason: reason,
    });
    this.notify(['dashboard', 'shift']);
  }

  // ─────────────── Offline work coming in (modules/sync) ───────────────
  // These run inside the merge's transaction.

  /** Counts an open order again after its lines were merged. */
  async recount(orderId: number): Promise<void> {
    const order = await this.orders.findByIdForUpdate(orderId);
    if (order?.status === OrderStatus.Open) await this.recalculate(order);
  }

  /**
   * An open order for dishes that belong to an order already closed on
   * another computer: the same table, waiter and service charge. Payment,
   * cancelling or joining is up to the people.
   */
  async openForLateItems(
    sourceId: number,
  ): Promise<{ id: number; number: number }> {
    const source = await this.orders.findById(sourceId);
    if (!source) throw new NotFoundException(t('Заказ не найден'));
    const shift = await this.shifts.currentStatus();
    const businessDate = dateInTimeZone(new Date(), this.timeZone);
    const number = await this.orderNumbers.next(businessDate);
    const id = await this.orders.insert({
      businessDate,
      number,
      type: source.type,
      status: OrderStatus.Open,
      tableId: source.tableId,
      parallel:
        source.tableId !== null &&
        (await this.orders.findOpenAtTable(source.tableId)) !== null,
      waiterId: source.waiterId,
      createdById: source.createdById,
      shiftId: shift?.id ?? source.shiftId,
      customerName: source.customerName,
      customerPhone: source.customerPhone,
      deliveryAddress: source.deliveryAddress,
      deliveryFee: 0,
      servicePercent: source.servicePercent,
      // Always the order people made: the extra ones have other ids elsewhere.
      lateOfId: source.lateOfId ?? source.id,
      // i18n-ignore — stored with the order, like a comment people type
      comment: `Дополнение к заказу #${formatOrderNumber(source.number)}`,
    });
    return { id, number };
  }

  // ─────────────────────────────── Internals ───────────────────────────────

  private async appendItems(
    order: Order,
    lines: OrderLineDto[],
    actor: AuthUser,
  ) {
    const dishes = await this.dishes.findForOrdering(
      lines.map((line) => line.dishId),
    );
    const prepared = lines.map((line) => {
      const dish = dishes.get(line.dishId);
      if (!dish) throw new BadRequestException(t('Блюдо не найдено'));
      if (!dish.isActive || !dish.category.isActive) {
        throw new ConflictException(
          t('«{name}» больше нет в меню', { name: dish.name }),
        );
      }
      if (!dish.isAvailable) {
        throw new ConflictException(
          t('«{name}» сейчас нет в наличии', { name: dish.name }),
        );
      }
      const quantity = qty(line.quantity);
      if (!FRACTIONAL_DISH_UNITS.includes(dish.unit) && !isWhole(quantity)) {
        throw new BadRequestException(
          t('«{name}» продаётся поштучно — укажите целое количество', {
            name: dish.name,
          }),
        );
      }
      return {
        dish,
        quantity,
        comment: line.comment ?? null,
        takeaway: line.takeaway ?? false,
      };
    });

    await this.stock.consumeForSale(
      prepared.map((line) => ({
        dishId: line.dish.id,
        quantity: line.quantity,
      })),
      { orderId: order.id, userId: actor.id },
    );
    const costs = await this.dishes.unitCosts(dishes.values());
    const ids = await this.items.insertMany(
      prepared.map(({ dish, quantity, comment, takeaway }) => ({
        orderId: order.id,
        dishId: dish.id,
        name: dish.name,
        categoryId: dish.categoryId,
        categoryName: dish.category.name,
        printerId: dish.printerId,
        printerName: dish.printer?.name ?? null,
        unit: dish.unit,
        price: dish.price,
        costPrice: costs.get(dish.id) ?? dish.costPrice,
        quantity,
        total: mulMoney(dish.price, quantity),
        comment,
        takeaway,
        status: OrderItemStatus.Active,
        createdById: actor.id,
      })),
    );
    await this.recalculate(order, { resetPrecheck: true });
    return ids;
  }

  private async recalculate(
    order: Order,
    options: { resetPrecheck?: boolean } = {},
  ) {
    const { subtotal, serviceable } = await this.items.sumActive(order.id);
    const totals = calculateOrderTotals({
      subtotal,
      serviceableSubtotal: serviceable,
      discountType: order.discountType,
      discountValue: order.discountValue,
      servicePercent: order.servicePercent,
      deliveryFee: order.deliveryFee,
    });
    const patch: Partial<Order> = { ...totals };
    if (options.resetPrecheck && order.precheckAt) patch.precheckAt = null;
    await this.orders.update(order.id, patch);
    Object.assign(order, patch);
  }

  private async lockOpenOrder(id: number): Promise<Order> {
    const order = await this.orders.findByIdForUpdate(id);
    if (!order) throw new NotFoundException(t('Заказ не найден'));
    if (order.status === OrderStatus.Paid)
      throw new ConflictException(t('Заказ уже оплачен'));
    if (order.status === OrderStatus.Cancelled)
      throw new ConflictException(t('Заказ отменён'));
    if (order.status === OrderStatus.Expense)
      throw new ConflictException(t('Заказ списан на расход сотрудника'));
    if (order.status === OrderStatus.Merged) {
      throw new ConflictException(
        t('Заказ объединён с заказом #{number}', {
          number: order.mergedIntoId ? formatId(order.mergedIntoId) : '',
        }),
      );
    }
    return order;
  }

  private isLive(order: Pick<Order, 'lockedAt'>): boolean {
    return (
      order.lockedAt !== null &&
      Date.now() - new Date(order.lockedAt).getTime() < ORDER_LOCK_TTL_MS
    );
  }

  /** Who else holds a live lock on the order (null — free or mine). */
  private liveLockHolder(order: Order, actor: AuthUser): number | null {
    if (order.lockedById === null || order.lockedById === actor.id) return null;
    return this.isLive(order) ? order.lockedById : null;
  }

  private async lockedError(holderId: number) {
    const name =
      (await this.users.getFullName(holderId)) ?? t('другой сотрудник');
    return new ConflictException({
      message: t('Стол заблокирован: заказ сейчас редактирует {name}', {
        name,
      }),
      code: 'ORDER_LOCKED',
      lockedBy: { id: holderId, fullName: name },
    });
  }

  /** Changes wait while another employee has the order open on their screen. */
  private assertNotLocked(order: Order, actor: AuthUser): void {
    const holder = this.liveLockHolder(order, actor);
    if (holder !== null) {
      throw new ConflictException({
        message: t(
          'Стол заблокирован: заказ сейчас открыт у другого сотрудника. Дождитесь, пока он закончит, или снимите блокировку',
        ),
        code: 'ORDER_LOCKED',
        lockedBy: { id: holder, fullName: null },
      });
    }
  }

  /**
   * «Заказ #412 (Стол 5)» — how an order is named in the log. Always in
   * Russian: the log is one journal, whatever the request's language.
   */
  private async describe(order: Order): Promise<string> {
    const table =
      order.tableId !== null
        ? await this.halls.getTable(order.tableId).catch(() => null)
        : null;
    return inRussian(() =>
      table
        ? `Заказ #${formatOrderNumber(order.number)} («${table.name}»)`
        : `Заказ #${formatOrderNumber(order.number)} (${ORDER_TYPE_LABELS[order.type]})`,
    );
  }

  private lockView(order: Order) {
    if (order.lockedById === null || !this.isLive(order)) return null;
    return {
      user: order.lockedBy
        ? { id: order.lockedBy.id, fullName: order.lockedBy.fullName }
        : { id: order.lockedById, fullName: '' },
      lockedAt: order.lockedAt,
    };
  }

  /** Waiters work only with their own orders unless allowed to manage all. */
  private assertCanModify(order: Order, actor: AuthUser): void {
    if (hasPermission(actor, Permission.OrdersManageAll)) return;
    if (!ownsOrder(order, actor))
      throw new ForbiddenException(t('Это заказ другого официанта'));
  }

  /** Who gets the whole order with its money (reading it, not changing it). */
  private assertCanRead(order: OrderOwner, actor: AuthUser): void {
    if (
      !ownsOrder(order, actor) &&
      !hasPermission(actor, Permission.OrdersManageAll) &&
      !hasPermission(actor, Permission.ReportsView)
    ) {
      throw new ForbiddenException(t('Это заказ другого официанта'));
    }
  }

  private async resolveWaiter(requested: number | undefined, actor: AuthUser) {
    const actorServes =
      !actor.isSuperadmin && actor.permissions.includes(WAITER_PERMISSION);
    if (requested === undefined) return actorServes ? actor.id : null;
    if (
      requested !== actor.id &&
      !hasPermission(actor, Permission.OrdersManageAll)
    ) {
      throw new ForbiddenException(
        t('Недостаточно прав, чтобы назначить другого официанта'),
      );
    }
    if (
      !(await this.users.isActiveWithPermission(requested, WAITER_PERMISSION))
    ) {
      throw new BadRequestException(
        t('Выбранный сотрудник не может обслуживать заказы'),
      );
    }
    return requested;
  }

  private cloneLine(item: OrderItem): Partial<OrderItem> {
    return {
      orderId: item.orderId,
      dishId: item.dishId,
      name: item.name,
      categoryId: item.categoryId,
      categoryName: item.categoryName,
      printerId: item.printerId,
      printerName: item.printerName,
      unit: item.unit,
      price: item.price,
      costPrice: item.costPrice,
      comment: item.comment,
      takeaway: item.takeaway,
      createdById: item.createdById,
      // The cancelled part of a split line was added together with the rest
      // of it: «История сервиса» groups lines by this moment.
      createdAt: item.createdAt,
    };
  }

  private notify(extra: ('dashboard' | 'shift')[] = []) {
    this.realtime.invalidate(['board', 'orders', 'counters', ...extra]);
  }

  private toListView(order: Order, counts: { items: number; removed: number }) {
    return {
      id: order.id,
      number: order.number,
      businessDate: order.businessDate,
      shiftId: order.shiftId,
      type: order.type,
      status: order.status,
      table: order.table
        ? {
            id: order.table.id,
            name: order.table.name,
            hall: order.table.hall
              ? { id: order.table.hall.id, name: order.table.hall.name }
              : null,
          }
        : null,
      waiter: userRef(order.waiter),
      createdBy: userRef(order.createdBy),
      closedBy: userRef(order.closedBy),
      guests: order.guests,
      customerName: order.customerName,
      customerPhone: order.customerPhone,
      deliveryAddress: order.deliveryAddress,
      comment: order.comment,
      subtotal: order.subtotal,
      discountAmount: order.discountAmount,
      serviceAmount: order.serviceAmount,
      deliveryFee: order.deliveryFee,
      total: order.total,
      itemsCount: counts.items,
      /** Lines taken off the order (cancelled) — a red table on the board. */
      removedCount: counts.removed,
      precheckAt: order.precheckAt,
      precheckCount: order.precheckCount,
      reopenCount: order.reopenCount,
      lock: order.status === OrderStatus.Open ? this.lockView(order) : null,
      createdAt: order.createdAt,
      closedAt: order.closedAt,
    };
  }

  private countLines(items: OrderItem[]) {
    return {
      items: items
        .filter((item) => item.status === OrderItemStatus.Active)
        .reduce((sum, item) => sum + item.quantity, 0),
      removed: items.filter((item) => item.status === OrderItemStatus.Cancelled)
        .length,
    };
  }

  private toItemView(item: OrderItem) {
    return {
      id: item.id,
      dishId: item.dishId,
      name: item.name,
      categoryName: item.categoryName,
      printerId: item.printerId,
      printerName: item.printerName,
      unit: item.unit,
      price: item.price,
      quantity: item.quantity,
      total: item.total,
      comment: item.comment,
      takeaway: item.takeaway,
      status: item.status,
      createdAt: item.createdAt,
      createdBy: userRef(item.createdBy),
      cancelledAt: item.cancelledAt,
      cancelledBy: userRef(item.cancelledBy),
      cancelReason: item.cancelReason,
      stockReturned: item.stockReturned,
    };
  }

  private toDetailView(
    order: Order,
    items: OrderItem[],
    payments: Payment[],
    prints: OrderPrint[],
  ) {
    return {
      ...this.toListView(order, this.countLines(items)),
      discountType: order.discountType,
      discountValue: order.discountValue,
      servicePercent: order.servicePercent,
      paidAmount: order.paidAmount,
      receivedAmount: order.receivedAmount,
      changeAmount: order.changeAmount,
      cancelledAt: order.cancelledAt,
      cancelledBy: userRef(order.cancelledBy),
      cancelReason: order.cancelReason,
      mergedIntoId: order.mergedIntoId,
      reopenedAt: order.reopenedAt,
      reopenedBy: userRef(order.reopenedBy),
      reopenReason: order.reopenReason,
      updatedAt: order.updatedAt,
      items: items.map((item) => this.toItemView(item)),
      payments: payments.map((payment) => ({
        id: payment.id,
        method: {
          id: payment.method.id,
          name: payment.method.name,
          type: payment.method.type,
        },
        amount: payment.amount,
        isReversal: payment.isReversal,
        createdAt: payment.createdAt,
        cashier: userRef(payment.cashier),
      })),
      prints: prints.map((print) => ({
        id: print.id,
        kind: print.kind,
        printerName: print.printerName,
        printedBy: userRef(print.printedBy),
        createdAt: print.createdAt,
      })),
    };
  }
}
