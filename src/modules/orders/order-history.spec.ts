import {
  DishUnit,
  OrderItemStatus,
  OrderPrintKind,
  OrderStatus,
} from '../../common/constants/enums';
import { buildOrderHistory, type HistoryOrder } from './order-history';

const at = (minute: number, second = 0) =>
  new Date(Date.UTC(2026, 11, 7, 7, minute, second));
const anna = { id: 1, fullName: 'Анна' };
const boss = { id: 2, fullName: 'Шеф' };

type Item = HistoryOrder['items'][number];
let nextId = 1;
const line = (patch: Partial<Item>): Item => ({
  id: nextId++,
  dishId: 10,
  name: 'Плов',
  unit: DishUnit.Portion,
  price: 40000,
  quantity: 1,
  total: 40000,
  comment: null,
  takeaway: false,
  status: OrderItemStatus.Active,
  createdAt: at(0),
  createdBy: anna,
  cancelledAt: null,
  cancelledBy: null,
  cancelReason: null,
  stockReturned: null,
  ...patch,
});

const order = (patch: Partial<HistoryOrder>): HistoryOrder => ({
  number: 12,
  status: OrderStatus.Open,
  guests: null,
  changeAmount: 0,
  createdAt: at(0),
  createdBy: anna,
  closedAt: null,
  closedBy: null,
  cancelledAt: null,
  cancelledBy: null,
  cancelReason: null,
  reopenedAt: null,
  reopenedBy: null,
  reopenReason: null,
  mergedIntoId: null,
  items: [],
  payments: [],
  prints: [],
  ...patch,
});

describe('buildOrderHistory', () => {
  it('opens with the order, then the lines sent with it', () => {
    const history = buildOrderHistory(
      order({
        items: [
          line({}),
          line({ dishId: 11, name: 'Чай', price: 5000, total: 5000 }),
        ],
      }),
      [],
      null,
    );
    expect(history.map((event) => event.kind)).toEqual(['opened', 'added']);
    expect(history[1].lines.map((l) => l.name)).toEqual(['Плов', 'Чай']);
    expect(history[1].amount).toBe(45000);
  });

  it('credits a partly cancelled line back to its addition', () => {
    // 3 plov sent at 07:00; one taken off at 07:20 (the split keeps the moment).
    const history = buildOrderHistory(
      order({
        items: [
          line({ quantity: 2, total: 80000 }),
          line({
            status: OrderItemStatus.Cancelled,
            cancelledAt: at(20),
            cancelledBy: boss,
            cancelReason: 'Гость передумал',
            stockReturned: true,
          }),
        ],
      }),
      [],
      null,
    );
    const added = history.find((event) => event.kind === 'added');
    expect(added?.lines).toHaveLength(1);
    expect(added?.lines[0].quantity).toBe(3);
    const removed = history.find((event) => event.kind === 'removed');
    expect(removed).toMatchObject({
      actor: 'Шеф',
      detail: 'Гость передумал',
      amount: -40000,
    });
  });

  it('reads a split stamped with its cancellation (older data) the same way', () => {
    const history = buildOrderHistory(
      order({
        items: [
          line({ quantity: 2, total: 80000 }),
          line({
            createdAt: at(20),
            status: OrderItemStatus.Cancelled,
            cancelledAt: at(20, 1),
            cancelledBy: boss,
            cancelReason: 'Ошибка',
            stockReturned: false,
          }),
        ],
      }),
      [],
      null,
    );
    const added = history.filter((event) => event.kind === 'added');
    expect(added).toHaveLength(1);
    expect(added[0].lines[0].quantity).toBe(3);
    expect(history.find((e) => e.kind === 'removed')?.detail).toBe(
      'Ошибка · без возврата на склад',
    );
  });

  it('puts lines cancelled with the whole order on the cancellation', () => {
    const history = buildOrderHistory(
      order({
        status: OrderStatus.Cancelled,
        cancelledAt: at(30),
        cancelledBy: boss,
        cancelReason: 'Гости ушли',
        items: [
          line({
            status: OrderItemStatus.Cancelled,
            cancelledAt: at(30),
            cancelledBy: boss,
          }),
        ],
      }),
      [
        {
          action: 'order.cancel',
          actorName: 'Шеф',
          summary:
            'Заказ #12 («Стол 3») отменён на сумму 40 000 сум. Причина: Гости ушли',
          createdAt: at(30),
        },
      ],
      null,
    );
    expect(history.some((event) => event.kind === 'removed')).toBe(false);
    const cancelled = history.find((event) => event.kind === 'cancelled');
    expect(cancelled).toMatchObject({
      detail: 'На сумму 40 000 сум. Причина: Гости ушли',
      amount: -40000,
    });
    expect(cancelled?.lines).toHaveLength(1);
  });

  it('speaks inside the order: drops the order name from journal lines', () => {
    const history = buildOrderHistory(
      order({}),
      [
        {
          action: 'order.discount',
          actorName: 'Шеф',
          summary: 'Заказ #12 («Стол 3»): скидка 10% (−4 000 сум)',
          createdAt: at(5),
        },
        {
          action: 'order.move',
          actorName: 'Анна',
          summary: 'Заказ #12 («Стол 3») перенесён за «Стол 5»',
          createdAt: at(6),
        },
        {
          action: 'order.item_cancel',
          actorName: 'Шеф',
          summary: 'Заказ #12 («Стол 3»): отменено «Плов» × 1',
          createdAt: at(7),
        },
      ],
      null,
    );
    expect(history.map((event) => [event.kind, event.detail])).toEqual([
      ['opened', null],
      ['discount', 'Скидка 10% (−4 000 сум)'],
      ['moved', 'Заказ #12 («Стол 3») перенесён за «Стол 5»'],
    ]);
  });

  it('groups a split payment and notes the change', () => {
    const cash = { name: 'Наличные' };
    const card = { name: 'Uzcard' };
    const history = buildOrderHistory(
      order({
        status: OrderStatus.Paid,
        changeAmount: 5000,
        prints: [
          {
            kind: OrderPrintKind.Precheck,
            printerName: 'Касса',
            printedBy: anna,
            createdAt: at(40),
          },
        ],
        payments: [
          {
            method: cash,
            amount: 30000,
            isReversal: false,
            createdAt: at(45),
            cashier: boss,
          },
          {
            method: card,
            amount: 10000,
            isReversal: false,
            createdAt: at(45),
            cashier: boss,
          },
        ],
      }),
      [],
      null,
    );
    expect(history.map((event) => event.kind)).toEqual([
      'opened',
      'precheck',
      'payment',
    ]);
    expect(history[2]).toMatchObject({
      amount: 40000,
      detail: 'Наличные 30 000 сум · Uzcard 10 000 сум · сдача 5 000 сум',
      actor: 'Шеф',
    });
  });

  it('names the only method of a payment — the amount says the rest', () => {
    const history = buildOrderHistory(
      order({
        status: OrderStatus.Paid,
        payments: [
          {
            method: { name: 'Click' },
            amount: 76000,
            isReversal: false,
            createdAt: at(45),
            cashier: boss,
          },
        ],
      }),
      [
        {
          action: 'order.reopen',
          actorName: 'Шеф',
          summary:
            'Заказ #12 (Зал) восстановлен. Причина: Ошиблись способом оплаты',
          createdAt: at(46),
        },
      ],
      null,
    );
    expect(history.map((event) => [event.kind, event.detail])).toEqual([
      ['opened', null],
      ['payment', 'Click'],
      ['reopened', 'Причина: Ошиблись способом оплаты'],
    ]);
  });

  it('keeps a line added and taken off at once today as its own addition', () => {
    // After the release splits keep their moment, so no line is re-credited.
    const later = (second: number) =>
      new Date(Date.UTC(2026, 11, 9, 7, 0, second));
    const history = buildOrderHistory(
      order({
        createdAt: later(0),
        items: [
          line({ createdAt: later(0) }),
          line({
            createdAt: later(30),
            status: OrderItemStatus.Cancelled,
            cancelledAt: later(31),
            cancelledBy: anna,
            cancelReason: 'Ошибка',
          }),
        ],
      }),
      [],
      null,
    );
    const added = history.filter((event) => event.kind === 'added');
    expect(added).toHaveLength(2);
    expect(added.map((event) => event.lines[0].quantity)).toEqual([1, 1]);
  });

  it('tells where a merged order went', () => {
    const history = buildOrderHistory(
      order({
        status: OrderStatus.Merged,
        mergedIntoId: 901,
        closedAt: at(50),
        closedBy: anna,
      }),
      [],
      14,
    );
    expect(history.at(-1)).toMatchObject({
      kind: 'merged_into',
      detail: 'Позиции перенесены в заказ #14',
    });
  });
});
