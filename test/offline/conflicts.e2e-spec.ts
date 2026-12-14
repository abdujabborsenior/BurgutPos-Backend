import { TEST_DB_PORT, Venue } from './harness';

const suite = TEST_DB_PORT ? describe : describe.skip;

suite('two sides did different things', () => {
  const venue = new Venue();

  beforeAll(async () => {
    await venue.build('conflicts');
    await venue.link();
  });
  afterEach(async () => {
    venue.line.restore();
    await venue.forgetConflicts();
  });
  afterAll(() => venue.destroy());

  const finish = async () => {
    await venue.comeBack();
    await venue.expectSame();
    await venue.expectSound();
  };
  const kinds = async () =>
    (await venue.conflicts()).map(({ kind }) => kind).sort();

  it('two orders at one table: both stay', async () => {
    const [dish, table] = [await venue.dish(10_000), await venue.table()];
    await venue.goOffline();
    const there = await venue.order(venue.server, table, [[dish, 1]]);
    const here = await venue.order(venue.computer, table, [[dish, 2]]);
    await finish();

    const [conflict] = await venue.conflicts();
    expect(conflict).toMatchObject({
      kind: 'TABLE_TWO_ORDERS',
      orderId: here.id,
    });
    expect(conflict.text).toContain(`#${there.number}`);
    expect(conflict.text).toContain('#A-');
    const halls = await venue.server.call<
      {
        tables: {
          id: number;
          order: { id: number };
          otherOrders: { id: number }[];
        }[];
      }[]
    >('GET', '/pos/board');
    const place = halls
      .flatMap(({ tables }) => tables)
      .find(({ id }) => id === table);
    expect(place?.order.id).toBe(there.id);
    expect(place?.otherOrders.map(({ id }) => id)).toEqual([here.id]);
    // A third order at the table is still refused.
    await expect(
      venue.order(venue.server, table, [[dish, 1]]),
    ).rejects.toMatchObject({ status: 409 });

    // Joined by a person, they are no news any more.
    await venue.server.call('POST', `/orders/${here.id}/merge`, {
      targetOrderId: there.id,
    });
    expect(await venue.conflicts()).toEqual([]);
    expect((await venue.get(venue.server, there.id)).total).toBe(30_000);
    await venue.expectSame();
  });

  it('the first order is paid: the second takes the table', async () => {
    const [dish, table] = [await venue.dish(10_000), await venue.table()];
    await venue.goOffline();
    const there = await venue.order(venue.server, table, [[dish, 1]]);
    const here = await venue.order(venue.computer, table, [[dish, 2]]);
    await finish();
    await venue.pay(venue.server, there.id);
    expect(
      await venue.server.sql(
        `SELECT id, parallel FROM orders WHERE table_id = $1 AND status = 'OPEN'`,
        [table],
      ),
    ).toEqual([{ id: here.id, parallel: false }]);
    await venue.expectSame();
  });

  it('the last portion sold on both sides', async () => {
    const dish = await venue.dish(10_000, 1);
    await venue.goOffline();
    await venue.order(venue.server, null, [[dish, 1]]);
    await venue.order(venue.computer, null, [[dish, 1]]);
    await finish();
    expect(await venue.saleQty(venue.server, dish)).toBe(-1);
  });

  it('paid on both sides: the first payment stands', async () => {
    const dish = await venue.dish(10_000, 10);
    const order = await venue.order(venue.server, await venue.table(), [
      [dish, 1],
    ]);
    await venue.goOffline();
    await venue.pay(venue.server, order.id, venue.cashId);
    await venue.pay(venue.computer, order.id, venue.cardId);
    await finish();
    expect(await kinds()).toEqual(['ORDER_CLOSED_TWICE']);
    expect(
      await venue.server.sql(
        `SELECT method_id FROM payments WHERE order_id = $1`,
        [order.id],
      ),
    ).toEqual([{ method_id: venue.cashId }]);
    expect(await venue.saleQty(venue.server, dish)).toBe(9);
  });

  it('cancelled there, paid here: the payment wins', async () => {
    const dish = await venue.dish(10_000, 10);
    const order = await venue.order(venue.server, await venue.table(), [
      [dish, 3],
    ]);
    await venue.goOffline();
    await venue.server.call('POST', `/orders/${order.id}/cancel`, {
      reason: 'ушли',
    });
    await venue.pay(venue.computer, order.id);
    await finish();
    expect(await kinds()).toEqual(['PAID_AFTER_CANCEL']);
    expect(await venue.get(venue.server, order.id)).toMatchObject({
      status: 'PAID',
      total: 30_000,
    });
    expect(await venue.saleQty(venue.server, dish)).toBe(7);
  });

  it('paid there, cancelled here: the payment stays', async () => {
    const dish = await venue.dish(10_000, 10);
    const order = await venue.order(venue.server, await venue.table(), [
      [dish, 3],
    ]);
    await venue.goOffline();
    await venue.pay(venue.server, order.id);
    await venue.computer.call('POST', `/orders/${order.id}/cancel`, {
      reason: 'ушли',
    });
    await finish();
    expect(await kinds()).toEqual(['CHANGE_AFTER_CLOSE']);
    expect((await venue.get(venue.server, order.id)).status).toBe('PAID');
    expect(await venue.saleQty(venue.server, dish)).toBe(7);
  });

  it('cancelled on both sides: once', async () => {
    const dish = await venue.dish(10_000, 10);
    const order = await venue.order(venue.server, await venue.table(), [
      [dish, 3],
    ]);
    await venue.goOffline();
    for (const side of [venue.server, venue.computer])
      await side.call('POST', `/orders/${order.id}/cancel`, { reason: 'ушли' });
    await finish();
    expect(await kinds()).toEqual([]);
    expect(await venue.saleQty(venue.server, dish)).toBe(10);
  });

  it('dishes added to an order that was closed there', async () => {
    const dish = await venue.dish(10_000, 10);
    const order = await venue.order(venue.server, await venue.table(), [
      [dish, 1],
    ]);
    await venue.goOffline();
    await venue.pay(venue.server, order.id);
    await venue.add(venue.computer, order.id, [[dish, 2]]);
    await venue.add(venue.computer, order.id, [[dish, 1]]);
    await finish();
    const [conflict, ...others] = await venue.conflicts();
    expect(others).toEqual([]);
    expect(conflict.kind).toBe('LATE_ITEMS');
    expect((await venue.get(venue.server, order.id)).total).toBe(10_000);
    expect(await venue.get(venue.server, conflict.orderId ?? 0)).toMatchObject({
      status: 'OPEN',
      total: 30_000,
    });
    expect(await venue.saleQty(venue.server, dish)).toBe(6);
  });

  it('dishes added there to an order closed here', async () => {
    const dish = await venue.dish(10_000, 10);
    const order = await venue.order(venue.server, await venue.table(), [
      [dish, 1],
    ]);
    await venue.goOffline();
    await venue.add(venue.server, order.id, [[dish, 2]]);
    await venue.pay(venue.computer, order.id);
    await finish();
    const [conflict, ...others] = await venue.conflicts();
    expect(others).toEqual([]);
    expect(conflict.kind).toBe('LATE_ITEMS');
    expect(await venue.get(venue.server, order.id)).toMatchObject({
      status: 'PAID',
      total: 10_000,
    });
    expect((await venue.get(venue.server, conflict.orderId ?? 0)).total).toBe(
      20_000,
    );
    expect(await venue.saleQty(venue.server, dish)).toBe(7);
  });

  it('both add dishes to one order: all of them are in it', async () => {
    const dish = await venue.dish(10_000, 10);
    const order = await venue.order(venue.server, await venue.table(), [
      [dish, 1],
    ]);
    await venue.goOffline();
    await venue.add(venue.server, order.id, [[dish, 2]]);
    await venue.add(venue.computer, order.id, [[dish, 3]]);
    await finish();
    expect(await kinds()).toEqual([]);
    expect((await venue.get(venue.server, order.id)).total).toBe(60_000);
    expect(await venue.saleQty(venue.server, dish)).toBe(4);
  });

  it('a dish taken off on both sides', async () => {
    const dish = await venue.dish(10_000, 10);
    const order = await venue.order(venue.server, await venue.table(), [
      [dish, 5],
    ]);
    const [line] = order.items;
    await venue.goOffline();
    await venue.server.call(
      'POST',
      `/orders/${order.id}/items/${line.id}/cancel`,
      { quantity: 1, reason: 'ошибка' },
    );
    await venue.computer.call(
      'POST',
      `/orders/${order.id}/items/${line.id}/cancel`,
      { quantity: 2, reason: 'ошибка' },
    );
    await finish();
    expect(await kinds()).toEqual([]);
    expect((await venue.get(venue.server, order.id)).total).toBe(20_000);
    expect(await venue.saleQty(venue.server, dish)).toBe(8);
  });

  it('taken off there, paid with it here: the bill is right', async () => {
    const dish = await venue.dish(10_000, 10);
    const order = await venue.order(venue.server, await venue.table(), [
      [dish, 5],
    ]);
    const [line] = order.items;
    await venue.goOffline();
    await venue.server.call(
      'POST',
      `/orders/${order.id}/items/${line.id}/cancel`,
      { quantity: 2, reason: 'ошибка' },
    );
    await venue.pay(venue.computer, order.id);
    await finish();
    expect(await venue.get(venue.server, order.id)).toMatchObject({
      status: 'PAID',
      total: 50_000,
    });
    expect(await venue.saleQty(venue.server, dish)).toBe(5);
  });

  it('a whole dish taken off an order that was paid there', async () => {
    const dish = await venue.dish(10_000, 10);
    const order = await venue.order(venue.server, await venue.table(), [
      [dish, 2],
    ]);
    await venue.goOffline();
    await venue.pay(venue.server, order.id);
    await venue.computer.call(
      'POST',
      `/orders/${order.id}/items/${order.items[0].id}/cancel`,
      { quantity: 2, reason: 'ошибка' },
    );
    await finish();
    expect(await kinds()).toEqual(['CHANGE_AFTER_CLOSE']);
    expect((await venue.get(venue.server, order.id)).total).toBe(20_000);
    expect(await venue.saleQty(venue.server, dish)).toBe(8);
  });

  it('orders joined here, while there the first was paid', async () => {
    const dish = await venue.dish(10_000, 20);
    const [a, b] = [
      await venue.order(venue.server, await venue.table(), [[dish, 1]]),
      await venue.order(venue.server, await venue.table(), [[dish, 2]]),
    ];
    await venue.goOffline();
    await venue.pay(venue.server, a.id);
    await venue.computer.call('POST', `/orders/${a.id}/merge`, {
      targetOrderId: b.id,
    });
    await venue.pay(venue.computer, b.id);
    // The guests paid for the dish of the first order twice: told, not hidden.
    venue.reported.add(b.id);
    await finish();
    expect(await kinds()).toEqual(['CHANGE_AFTER_CLOSE', 'TOTAL_MISMATCH']);
    expect((await venue.get(venue.server, a.id)).status).toBe('PAID');
    expect((await venue.get(venue.server, a.id)).total).toBe(10_000);
    const joined = await venue.get(venue.server, b.id);
    expect(joined).toMatchObject({ status: 'PAID', total: 30_000 });
  });

  it('an order moved to a table that was taken there', async () => {
    const dish = await venue.dish(10_000);
    const table = await venue.table();
    const order = await venue.order(venue.server, await venue.table(), [
      [dish, 1],
    ]);
    await venue.goOffline();
    await venue.order(venue.server, table, [[dish, 1]]);
    await venue.computer.call('POST', `/orders/${order.id}/move`, {
      tableId: table,
    });
    await finish();
    expect(await kinds()).toEqual(['TABLE_TWO_ORDERS']);
  });

  it('a dish and a table deleted there, still sold here', async () => {
    const [dish, table] = [await venue.dish(10_000), await venue.table()];
    await venue.goOffline();
    await venue.server.call('DELETE', `/dishes/${dish}`);
    await venue.server.call('DELETE', `/tables/${table}`);
    const order = await venue.order(venue.computer, table, [[dish, 1]]);
    await venue.pay(venue.computer, order.id);
    await finish();
    expect(await kinds()).toEqual([]);
    expect((await venue.get(venue.server, order.id)).status).toBe('PAID');
    expect(
      await venue.server.sql(`SELECT is_active FROM dishes WHERE id = $1`, [
        dish,
      ]),
    ).toEqual([{ is_active: false }]);
  });
});
