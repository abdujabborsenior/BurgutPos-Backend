import { sleep, TEST_DB_PORT, Venue } from './harness';

const suite = TEST_DB_PORT ? describe : describe.skip;

interface Shift {
  id: number;
  status: string;
  expectedCash: number;
}

const day = (daysAgo: number) =>
  new Date(Date.now() - daysAgo * 86_400_000 + 5 * 3_600_000)
    .toISOString()
    .slice(0, 10);

suite('shifts, expenses and broken connections', () => {
  const venue = new Venue();
  let employeeId = 0;

  beforeAll(async () => {
    await venue.build('money');
    const role = await venue.server.call<{ id: number }>('POST', '/roles', {
      name: 'Без прав',
      permissions: [],
    });
    ({ id: employeeId } = await venue.server.call<{ id: number }>(
      'POST',
      '/users',
      {
        fullName: 'Али Валиев',
        login: 'ali',
        password: 'ali-password',
        roleId: role.id,
      },
    ));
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
  const shifts = () =>
    venue.server.sql<Shift>(
      `SELECT id, status, expected_cash::float AS "expectedCash" FROM shifts ORDER BY id`,
    );
  const close = (at: Venue['server'], cash: number) =>
    at.call<Shift>('POST', '/shifts/current/close', { closingCash: cash });

  it('sales here go into the shift that was closed there', async () => {
    const dish = await venue.dish(10_000);
    await venue.goOffline();
    const [{ id }] = await shifts();
    await close(venue.server, 100_000);
    const first = await venue.order(venue.computer, null, [[dish, 1]]);
    await venue.pay(venue.computer, first.id);
    const second = await venue.order(venue.computer, null, [[dish, 2]]);
    await venue.pay(venue.computer, second.id);
    await finish();
    expect(await kinds()).toEqual(['SHIFT_RECOUNTED']);
    expect(await shifts()).toEqual([
      { id, status: 'CLOSED', expectedCash: 130_000 },
    ]);
  });

  it('a shift opened on both sides is one shift', async () => {
    const dish = await venue.dish(10_000);
    await venue.goOffline();
    await venue.server.call('POST', '/shifts/open', { openingCash: 50_000 });
    const here = await venue.computer.call<Shift>('POST', '/shifts/open', {
      openingCash: 70_000,
    });
    expect(here.id).toBeGreaterThan(50_000_000);
    const order = await venue.order(venue.computer, null, [[dish, 3]]);
    await venue.pay(venue.computer, order.id);
    await venue.computer.call('POST', '/shifts/current/cash-operations', {
      type: 'IN',
      amount: 5_000,
      comment: 'размен',
    });
    await finish();
    expect(await kinds()).toEqual(['SHIFT_OPENED_TWICE']);
    const open = (await shifts()).filter(({ status }) => status === 'OPEN');
    expect(open).toHaveLength(1);
    expect(open[0].id).toBeLessThan(50_000_000);
    const { cash } = await venue.server.call<{ cash: { expected: number } }>(
      'GET',
      '/shifts/current',
    );
    expect(cash.expected).toBe(85_000);
  });

  it('closed on both sides: the first count stands', async () => {
    await venue.goOffline();
    await close(venue.server, 85_000);
    await close(venue.computer, 80_000);
    await finish();
    expect(await kinds()).toEqual(['SHIFT_CLOSED_TWICE']);
    expect(
      await venue.server.sql(
        `SELECT closing_cash::float AS cash FROM shifts ORDER BY closed_at DESC LIMIT 1`,
      ),
    ).toEqual([{ cash: 85_000 }]);
  });

  it('a shift lived through here alone comes over whole', async () => {
    const dish = await venue.dish(10_000);
    await venue.goOffline();
    await venue.computer.call('POST', '/shifts/open', { openingCash: 0 });
    const order = await venue.order(venue.computer, null, [[dish, 4]]);
    await venue.pay(venue.computer, order.id);
    const closed = await close(venue.computer, 40_000);
    await venue.computer.call('POST', '/shifts/open', { openingCash: 10_000 });
    await finish();
    expect(await kinds()).toEqual([]);
    const all = await shifts();
    expect(all.find(({ id }) => id === closed.id)).toMatchObject({
      status: 'CLOSED',
      expectedCash: 40_000,
    });
    expect(all.filter(({ status }) => status === 'OPEN')).toHaveLength(1);
  });

  it('expenses and receipts of goods made here', async () => {
    const dish = await venue.dish(10_000, 5);
    await venue.goOffline();
    await venue.server.call('POST', '/stock/receipts', {
      items: [
        {
          itemType: 'DISH',
          dishId: dish,
          location: 'SALE',
          quantity: 3,
          purchasePrice: 5_000,
        },
      ],
    });
    await venue.computer.call('POST', '/stock/receipts', {
      items: [
        {
          itemType: 'DISH',
          dishId: dish,
          location: 'SALE',
          quantity: 2,
          purchasePrice: 6_000,
        },
      ],
    });
    const expense = await venue.computer.call<{ id: number }>(
      'POST',
      '/expenses/company',
      {
        amount: 3_000,
        methodId: venue.cashId,
        employeeId,
        comment: 'хлеб',
      },
    );
    const goods = await venue.computer.call<{ id: number }>(
      'POST',
      '/expenses/company/goods',
      {
        employeeId,
        comment: 'персоналу',
        items: [{ itemType: 'DISH', itemId: dish, quantity: 1 }],
      },
    );
    await venue.computer.call('POST', `/expenses/${goods.id}/cancel`, {
      reason: 'ошибка',
    });
    await finish();
    expect(await kinds()).toEqual([]);
    expect(await venue.saleQty(venue.server, dish)).toBe(10);
    expect(
      await venue.server.sql(
        `SELECT amount::float AS amount FROM expenses WHERE id = $1 AND cancelled_at IS NULL`,
        [expense.id],
      ),
    ).toEqual([{ amount: 3_000 }]);
  });

  it('a salary paid out on both sides is told', async () => {
    const payout = (at: Venue['server'], from: number, to: number) =>
      at.call('POST', '/expenses/salary', {
        employeeId,
        periodFrom: day(from),
        periodTo: day(to),
        amount: 3_000,
        methodId: venue.cashId,
      });
    await venue.goOffline();
    await payout(venue.server, 5, 2);
    await payout(venue.computer, 4, 1);
    await finish();
    expect(await kinds()).toEqual(['SALARY_PAID_TWICE']);
  });

  it('one click that reached both sides is one order', async () => {
    const dish = await venue.dish(10_000, 10);
    const table = await venue.table();
    await venue.goOffline();
    // The server did it, the answer was lost; the computer did it again.
    const key = 'click-0000-0001';
    const there = await venue.order(venue.server, table, [[dish, 1]], key);
    const here = await venue.order(venue.computer, table, [[dish, 1]], key);
    await venue.add(venue.computer, here.id, [[dish, 2]]);
    await venue.pay(venue.computer, here.id);
    await finish();
    expect(await kinds()).toEqual([]);
    expect(await venue.get(venue.server, there.id)).toMatchObject({
      status: 'PAID',
      total: 30_000,
    });
    await expect(venue.get(venue.server, here.id)).rejects.toMatchObject({
      status: 404,
    });
    expect(await venue.saleQty(venue.server, dish)).toBe(7);
  });

  it('a payment that reached both sides is one payment', async () => {
    const dish = await venue.dish(10_000);
    const order = await venue.order(venue.server, await venue.table(), [
      [dish, 1],
    ]);
    await venue.goOffline();
    const key = 'click-0000-0002';
    await venue.pay(venue.server, order.id, venue.cashId, key);
    await venue.pay(venue.computer, order.id, venue.cashId, key);
    await finish();
    expect(await kinds()).toEqual([]);
    expect(
      await venue.server.sql(
        `SELECT count(*)::int AS n FROM payments WHERE order_id = $1`,
        [order.id],
      ),
    ).toEqual([{ n: 1 }]);
  });

  it('the line breaks after the server has merged: nothing twice', async () => {
    const dish = await venue.dish(10_000, 20);
    const table = await venue.table();
    await venue.goOffline();
    const there = await venue.order(venue.server, table, [[dish, 1]]);
    await venue.pay(venue.server, there.id);
    const order = await venue.order(venue.computer, table, [[dish, 2]]);

    venue.line.restore();
    venue.line.cutAfter('/commit');
    // It is sent, merged there, and the answer never comes.
    const merged = async () =>
      (await venue.server.sql(`SELECT 1 FROM orders WHERE id = $1`, [order.id]))
        .length > 0;
    while (!(await merged())) await sleep(50);
    await venue.phase('offline');
    await venue.add(venue.computer, order.id, [[dish, 3]]);
    await venue.pay(venue.computer, order.id);
    await finish();
    expect(await kinds()).toEqual([]);
    expect(await venue.get(venue.server, order.id)).toMatchObject({
      status: 'PAID',
      total: 50_000,
    });
    expect(await venue.saleQty(venue.server, dish)).toBe(14);
  });

  it('breaks again after the merge, with a second shift folded in', async () => {
    const dish = await venue.dish(10_000, 20);
    await venue.inStep();
    await close(venue.server, 0);
    await venue.goOffline();
    await venue.server.call('POST', '/shifts/open', { openingCash: 0 });
    await venue.computer.call('POST', '/shifts/open', { openingCash: 0 });
    const order = await venue.order(venue.computer, null, [[dish, 1]]);
    venue.line.restore();
    venue.line.cutAfter('/commit');
    const merged = async () =>
      (await venue.server.sql(`SELECT 1 FROM orders WHERE id = $1`, [order.id]))
        .length > 0;
    while (!(await merged())) await sleep(50);
    await venue.phase('offline');
    // The payment names the shift that does not exist on the server.
    await venue.pay(venue.computer, order.id);
    await finish();
    expect(await kinds()).toEqual(['SHIFT_OPENED_TWICE']);
    expect((await venue.get(venue.server, order.id)).status).toBe('PAID');
  });

  it('a hundred orders: the computer stands still for a moment only', async () => {
    const dishes = [
      await venue.dish(10_000, 1000),
      await venue.dish(20_000, 1000),
    ];
    const table = await venue.table();
    await venue.goOffline();
    for (let i = 0; i < 100; i += 1) {
      const order = await venue.order(venue.computer, table, [
        [dishes[0], 1],
        [dishes[1], 2],
      ]);
      await venue.add(venue.computer, order.id, [[dishes[0], 1]]);
      await venue.pay(venue.computer, order.id);
    }
    const started = Date.now();
    venue.line.restore();
    await venue.phase('pushing', 120);
    const held = Date.now();
    await venue.phase('online', 120);
    console.log(
      `sent in ${held - started} ms while working, held for ${Date.now() - held} ms`,
    );
    expect(Date.now() - held).toBeLessThan(5_000);
    await finish();
    expect(await kinds()).toEqual([]);
    expect(await venue.saleQty(venue.server, dishes[0])).toBe(800);
  });
});
