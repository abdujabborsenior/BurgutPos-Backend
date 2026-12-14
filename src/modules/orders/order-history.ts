import {
  DishUnit,
  OrderItemStatus,
  OrderPrintKind,
  OrderStatus,
} from '../../common/constants/enums';
import { formatSum } from '../../common/constants/labels';
import { t, tk } from '../../common/i18n/t';
import { formatId } from '../../common/utils/device-ids';
import { mulMoney, sumMoney } from '../../common/utils/money';
import { formatOrderNumber } from '../../common/utils/order-number';
import { AuditAction } from '../audit/audit.actions';

/**
 * «История сервиса» — everything that happened to one order, oldest first.
 *
 * Built from the order's own rows (lines, prints, payments) and from the
 * Журнал событий for what leaves no trace in them (discount, transfers, a
 * new waiter…). Nothing is stored twice: the history is a read model.
 */
export type OrderHistoryKind =
  | 'opened'
  | 'added'
  | 'removed'
  | 'precheck'
  | 'receipt'
  | 'payment'
  | 'reversal'
  | 'discount'
  | 'moved'
  | 'merged'
  | 'merged_into'
  | 'waiter'
  | 'type'
  | 'unlocked'
  | 'cancelled'
  | 'reopened'
  | 'expense'
  | 'expense_cancelled';

export interface OrderHistoryLine {
  name: string;
  quantity: number;
  unit: DishUnit;
  takeaway: boolean;
  comment: string | null;
}

export interface OrderHistoryEvent {
  at: Date;
  kind: OrderHistoryKind;
  title: string;
  /** One line under the title: what exactly happened, the reason. */
  detail: string | null;
  /** Dishes the event is about: added, removed, on a cancelled bill. */
  lines: OrderHistoryLine[];
  /** Money the event moved; negative is taken off the bill or returned. */
  amount: number | null;
  actor: string | null;
}

type Person = { id: number; fullName: string } | null;

export interface HistoryOrder {
  number: number;
  status: OrderStatus;
  guests: number | null;
  changeAmount: number;
  createdAt: Date;
  createdBy: Person;
  closedAt: Date | null;
  closedBy: Person;
  cancelledAt: Date | null;
  cancelledBy: Person;
  cancelReason: string | null;
  reopenedAt: Date | null;
  reopenedBy: Person;
  reopenReason: string | null;
  mergedIntoId: number | null;
  items: {
    id: number;
    dishId: number;
    name: string;
    unit: DishUnit;
    price: number;
    quantity: number;
    total: number;
    comment: string | null;
    takeaway: boolean;
    status: OrderItemStatus;
    createdAt: Date;
    createdBy: Person;
    cancelledAt: Date | null;
    cancelledBy: Person;
    cancelReason: string | null;
    stockReturned: boolean | null;
  }[];
  payments: {
    method: { name: string };
    amount: number;
    isReversal: boolean;
    createdAt: Date;
    cashier: Person;
  }[];
  prints: {
    kind: OrderPrintKind;
    printerName: string | null;
    printedBy: Person;
    createdAt: Date;
  }[];
}

export interface HistoryAuditEvent {
  action: string;
  actorName: string;
  summary: string;
  createdAt: Date;
}

type Item = HistoryOrder['items'][number];

const ORDER_EVENTS: Partial<
  Record<string, { kind: OrderHistoryKind; title: string }>
> = {
  [AuditAction.OrderDiscount]: { kind: 'discount', title: tk('Скидка') },
  [AuditAction.OrderMove]: {
    kind: 'moved',
    title: tk('Перенос на другой стол'),
  },
  [AuditAction.OrderMerge]: {
    kind: 'merged',
    title: tk('Объединение заказов'),
  },
  [AuditAction.OrderWaiter]: { kind: 'waiter', title: tk('Смена официанта') },
  [AuditAction.OrderType]: { kind: 'type', title: tk('Смена типа заказа') },
  [AuditAction.OrderUnlock]: {
    kind: 'unlocked',
    title: tk('Снятие блокировки стола'),
  },
  [AuditAction.OrderCancel]: { kind: 'cancelled', title: tk('Заказ отменён') },
  [AuditAction.OrderReopen]: {
    kind: 'reopened',
    title: tk('Заказ восстановлен'),
  },
  [AuditAction.ExpenseCreate]: {
    kind: 'expense',
    title: tk('Списан на расход'),
  },
  [AuditAction.ExpenseCancel]: {
    kind: 'expense_cancelled',
    title: tk('Расход отменён'),
  },
};

/**
 * «Заказ #12 («Стол 3»): скидка 10%» → «Скидка 10%». The journal names the
 * order because it lists every order; inside the order that is noise. Moves
 * and merges keep it — there the name says where the order came from.
 */
const ORDER_PREFIX =
  /^Заказ #\d+ \((?:«[^»]*»|[^()]*)\)(?::\s*|\s+(?=отменён|восстановлен))/;

/** The title already says it: «Заказ отменён» → no «Отменён на сумму…». */
const TITLE_ECHO = /^(?:восстановлен[.:]?|отменён)\s*/;

function inOrderWords(summary: string): string {
  const text = summary.replace(ORDER_PREFIX, '').replace(TITLE_ECHO, '');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

const name = (person: Person) => person?.fullName ?? null;
const sameMoment = (a: Date | null, b: Date | null) =>
  a !== null && b !== null && a.getTime() === b.getTime();

/** Same dish, same terms: one line of the bill, however it was split. */
const lineKey = (item: Item) =>
  `${item.dishId}|${item.price}|${item.takeaway}|${item.comment ?? ''}`;

/**
 * Since this release the cancelled part of a split line keeps the moment its
 * line was added (`cloneLine`). Older splits were stamped with the moment of
 * the cancellation instead — only those are recognised by the heuristic, so a
 * line added and taken off within seconds today is never mistaken for one.
 */
const SPLITS_KEEP_THEIR_MOMENT_SINCE = Date.UTC(2026, 11, 7, 19); // 08.12.2026 00:00, Tashkent
/** DB `now()` stamps the insert, the app clock the cancellation. */
const SAME_MOMENT_MS = 5000;

/** The line an older split was cut from: same dish and terms, same waiter, added before. */
function legacySplitOrigin(item: Item, items: Item[]): Item | undefined {
  const legacy =
    item.status === OrderItemStatus.Cancelled &&
    item.cancelledAt !== null &&
    item.createdAt.getTime() < SPLITS_KEEP_THEIR_MOMENT_SINCE &&
    Math.abs(item.createdAt.getTime() - item.cancelledAt.getTime()) <=
      SAME_MOMENT_MS;
  if (!legacy) return undefined;
  return items
    .filter(
      (other) =>
        other.id < item.id &&
        lineKey(other) === lineKey(item) &&
        (other.createdBy?.id ?? 0) === (item.createdBy?.id ?? 0) &&
        other.createdAt.getTime() < item.createdAt.getTime() - SAME_MOMENT_MS,
    )
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];
}

/**
 * Lines added in one go share their creation moment (one transaction). A
 * partly cancelled line is split in two; its cancelled part is credited back
 * to the addition it came from.
 */
function additions(items: Item[]): OrderHistoryEvent[] {
  const batches = new Map<
    string,
    { at: Date; actor: Person; lines: Map<string, Item & { qty: number }> }
  >();
  const batchKey = (item: Item) =>
    `${item.createdAt.getTime()}|${item.createdBy?.id ?? 0}`;
  const add = (key: string, item: Item, quantity: number) => {
    let batch = batches.get(key);
    if (!batch) {
      batch = { at: item.createdAt, actor: item.createdBy, lines: new Map() };
      batches.set(key, batch);
    }
    const line = batch.lines.get(lineKey(item));
    if (line) line.qty += quantity;
    else batch.lines.set(lineKey(item), { ...item, qty: quantity });
  };

  for (const item of items) {
    const origin = legacySplitOrigin(item, items);
    if (origin) add(batchKey(origin), origin, item.quantity);
    else add(batchKey(item), item, item.quantity);
  }

  return [...batches.values()].map((batch) => {
    const lines = [...batch.lines.values()];
    return {
      at: batch.at,
      kind: 'added',
      title: t('Добавлены позиции'),
      detail: null,
      lines: lines.map(toLine),
      amount: sumMoney(lines.map((line) => mulMoney(line.price, line.qty))),
      actor: name(batch.actor),
    };
  });
}

const toLine = (item: Item & { qty?: number }): OrderHistoryLine => ({
  name: item.name,
  quantity: item.qty ?? item.quantity,
  unit: item.unit,
  takeaway: item.takeaway,
  comment: item.comment,
});

/** Lines taken off one by one — not the ones cancelled with the whole order. */
function removals(order: HistoryOrder): OrderHistoryEvent[] {
  const groups = new Map<string, Item[]>();
  for (const item of order.items) {
    if (item.status !== OrderItemStatus.Cancelled || !item.cancelledAt)
      continue;
    if (
      order.status === OrderStatus.Cancelled &&
      sameMoment(item.cancelledAt, order.cancelledAt)
    )
      continue;
    const key = `${item.cancelledAt.getTime()}|${item.cancelledBy?.id ?? 0}`;
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  return [...groups.values()].map((group) => {
    const [first] = group;
    const notReturned = group.some((item) => item.stockReturned === false);
    return {
      at: first.cancelledAt as Date,
      kind: 'removed',
      title: group.length > 1 ? t('Отменены позиции') : t('Отменена позиция'),
      detail: [
        first.cancelReason,
        notReturned ? t('без возврата на склад') : null,
      ]
        .filter(Boolean)
        .join(' · '),
      lines: group.map((item) => toLine(item)),
      amount: -sumMoney(group.map((item) => item.total)),
      actor: name(first.cancelledBy),
    };
  });
}

function payments(order: HistoryOrder): OrderHistoryEvent[] {
  const groups = new Map<string, HistoryOrder['payments']>();
  for (const payment of order.payments) {
    const key = `${payment.createdAt.getTime()}|${payment.isReversal}`;
    groups.set(key, [...(groups.get(key) ?? []), payment]);
  }
  const events = [...groups.values()].map((group): OrderHistoryEvent => {
    const [first] = group;
    return {
      at: first.createdAt,
      kind: first.isReversal ? 'reversal' : 'payment',
      title: first.isReversal ? t('Сторно оплаты') : t('Оплата'),
      // One method: the amount is already the event's; split: each share.
      detail:
        group.length === 1
          ? first.method.name
          : group
              .map((p) => `${p.method.name} ${formatSum(Math.abs(p.amount))}`)
              .join(' · '),
      lines: [],
      amount: sumMoney(group.map((p) => p.amount)),
      actor: name(first.cashier),
    };
  });
  // The change belongs to the payment that closed the order.
  const closing =
    order.status === OrderStatus.Paid
      ? events.filter((event) => event.kind === 'payment').at(-1)
      : undefined;
  if (closing && order.changeAmount > 0) {
    const change = t('сдача {sum}', { sum: formatSum(order.changeAmount) });
    closing.detail = `${closing.detail} · ${change}`;
  }
  return events;
}

/** Same moment: the cause before its effects (a reopen before its storno). */
const RANK: Partial<Record<OrderHistoryKind, number>> = {
  opened: 0,
  added: 1,
  reopened: 2,
  reversal: 3,
};

export function buildOrderHistory(
  order: HistoryOrder,
  journal: HistoryAuditEvent[],
  mergedIntoNumber: number | null,
): OrderHistoryEvent[] {
  const events: OrderHistoryEvent[] = [
    {
      at: order.createdAt,
      kind: 'opened',
      title: t('Заказ открыт'),
      detail: order.guests
        ? t('Гостей: {count}', { count: order.guests })
        : null,
      lines: [],
      amount: null,
      actor: name(order.createdBy),
    },
    ...additions(order.items),
    ...removals(order),
    ...order.prints.map((print): OrderHistoryEvent => ({
      at: print.createdAt,
      kind: print.kind === OrderPrintKind.Receipt ? 'receipt' : 'precheck',
      title:
        print.kind === OrderPrintKind.Receipt
          ? t('Печать чека')
          : t('Печать счёта'),
      detail: print.printerName,
      lines: [],
      amount: null,
      actor: name(print.printedBy),
    })),
    ...payments(order),
  ];

  for (const entry of journal) {
    const meta = ORDER_EVENTS[entry.action];
    if (!meta) continue;
    events.push({
      at: entry.createdAt,
      kind: meta.kind,
      title: t(meta.title), // i18n-ignore — ORDER_EVENTS titles are tk() keys
      // An empty tail («…наличными):  ») is a dish list that came out empty.
      detail: (entry.action.startsWith('order.')
        ? inOrderWords(entry.summary)
        : entry.summary
      ).replace(/[:\s]+$/, ''),
      lines: [],
      amount: null,
      actor: entry.actorName,
    });
  }

  // Orders older than the journal: the order row still knows the last time.
  const has = (kind: OrderHistoryKind) => events.some((e) => e.kind === kind);
  if (order.status === OrderStatus.Cancelled && order.cancelledAt) {
    if (!has('cancelled')) {
      events.push({
        at: order.cancelledAt,
        kind: 'cancelled',
        title: t('Заказ отменён'),
        detail: order.cancelReason,
        lines: [],
        amount: null,
        actor: name(order.cancelledBy),
      });
    }
    // What was on the bill when it was cancelled.
    const cancelled = events.filter((e) => e.kind === 'cancelled').at(-1);
    const lines = order.items.filter(
      (item) =>
        item.status === OrderItemStatus.Cancelled &&
        sameMoment(item.cancelledAt, order.cancelledAt),
    );
    if (cancelled && lines.length) {
      cancelled.lines = lines.map((item) => toLine(item));
      cancelled.amount = -sumMoney(lines.map((item) => item.total));
    }
  }
  if (order.reopenedAt && !has('reopened')) {
    events.push({
      at: order.reopenedAt,
      kind: 'reopened',
      title: t('Заказ восстановлен'),
      detail: order.reopenReason,
      lines: [],
      amount: null,
      actor: name(order.reopenedBy),
    });
  }
  if (order.mergedIntoId !== null && order.closedAt) {
    events.push({
      at: order.closedAt,
      kind: 'merged_into',
      title: t('Объединён с другим заказом'),
      detail: t('Позиции перенесены в заказ #{number}', {
        number: mergedIntoNumber
          ? formatOrderNumber(mergedIntoNumber)
          : formatId(order.mergedIntoId),
      }),
      lines: [],
      amount: null,
      actor: name(order.closedBy),
    });
  }

  return events.sort(
    (a, b) =>
      a.at.getTime() - b.at.getTime() ||
      (RANK[a.kind] ?? 4) - (RANK[b.kind] ?? 4),
  );
}
