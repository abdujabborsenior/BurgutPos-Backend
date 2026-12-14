import {
  newNonce,
  seal,
  ISLAND_HEADER,
} from '../../src/modules/sync/island/island-seal';
import { deviceIdBase } from '../../src/common/utils/device-ids';
import { type Backend, sleep, TEST_DB_PORT, type Till, Venue } from './harness';

const suite = TEST_DB_PORT ? describe : describe.skip;

suite('computers together without the internet', () => {
  const venue = new Venue();
  let a: Till;
  let b: Till;

  beforeAll(async () => {
    await venue.build('island');
    await venue.link();
    a = venue.till;
    b = await venue.addTill('island_b', 'Бар');
  });
  afterEach(async () => {
    for (const till of [a, b]) {
      till.line.restore();
      till.lan.restore();
      await till.leadBy(null);
    }
    await venue.forgetConflicts();
  });
  afterAll(() => venue.destroy());

  const cut = async () => {
    await a.goOffline();
    await b.goOffline();
  };
  const finish = async () => {
    await Promise.all([a.comeBack(), b.comeBack()]);
    await venue.expectSame(a, b);
    await venue.expectSound();
  };
  const kinds = async () =>
    (await venue.conflicts()).map(({ kind }) => kind).sort();
  const sold = (at: Backend, dish: number) =>
    at.sql<{ status: string; quantity: number }>(
      `SELECT o.status, SUM(i.quantity)::float AS quantity
         FROM orders o JOIN order_items i ON i.order_id = o.id AND i.status = 'ACTIVE'
        WHERE i.dish_id = $1 GROUP BY o.id ORDER BY o.id`,
      [dish],
    );

  it('put together what each did alone, and go on at one of them', async () => {
    const dish = await venue.dish(10_000, 50);
    const [one, two] = [await venue.table(), await venue.table()];
    await cut();
    const here = await venue.order(a.backend, one, [[dish, 1]]);
    const there = await venue.order(b.backend, two, [[dish, 2]]);

    await b.follow(a);
    expect(await b.status()).toMatchObject({ leader: a.deviceNo });
    expect(await venue.get(a.backend, there.id)).toMatchObject({
      number: there.number,
    });
    await venue.expectEqual(a.backend, b.backend);
    await expect(
      venue.order(b.backend, null, [[dish, 1]]),
    ).rejects.toMatchObject({
      body: { code: 'NOT_HERE' },
    });

    // The screens of the second computer work at the first one now.
    await venue.add(a.backend, there.id, [[dish, 1]]);
    await venue.pay(a.backend, there.id);
    await b.holds(a);
    await venue.expectEqual(a.backend, b.backend);
    await venue.expectSound(a.backend);
    expect(await venue.saleQty(b.backend, dish)).toBe(46);

    await finish();
    expect(await kinds()).toEqual([]);
    expect(await venue.get(venue.server, there.id)).toMatchObject({
      status: 'PAID',
      total: 30_000,
      number: there.number,
    });
    expect((await venue.get(venue.server, here.id)).status).toBe('OPEN');
    expect(await venue.saleQty(venue.server, dish)).toBe(46);
  });

  it('the leader is switched off: the other one has everything and brings it', async () => {
    const dish = await venue.dish(10_000, 20);
    await cut();
    await b.follow(a);
    const order = await venue.order(a.backend, await newTable(), [[dish, 1]]);
    await b.holds(a);
    a.lan.refuse();
    await b.phase('offline', 30);
    await venue.add(b.backend, order.id, [[dish, 1]]);
    await venue.pay(b.backend, order.id);
    const alone = await venue.order(a.backend, null, [[dish, 3]]);

    await b.comeBack();
    expect(await venue.get(venue.server, order.id)).toMatchObject({
      status: 'PAID',
      total: 20_000,
    });
    await finish();
    expect((await venue.get(venue.server, alone.id)).total).toBe(30_000);
    expect(await venue.saleQty(venue.server, dish)).toBe(15);
    expect(await kinds()).toEqual([]);
  });

  it('a long evening, then both reach the server at the same moment', async () => {
    const dish = await venue.dish(1_000, 1_000);
    await cut();
    for (let n = 0; n < 70; n += 1) {
      await venue.order(b.backend, null, [[dish, 1]]);
      const { id } = await venue.order(a.backend, null, [[dish, 1]]);
      await venue.pay(a.backend, id);
    }
    await b.follow(a);
    for (let n = 0; n < 70; n += 1) {
      const { id } = await venue.order(a.backend, null, [[dish, 1]]);
      await venue.pay(a.backend, id);
    }
    await b.holds(a);
    await venue.expectEqual(a.backend, b.backend);
    await finish();
    expect(await sold(venue.server, dish)).toHaveLength(210);
    expect(await venue.saleQty(venue.server, dish)).toBe(790);
    expect(await kinds()).toEqual([]);
  }, 240_000);

  it('dishes for a bill paid at the other computer', async () => {
    const dish = await venue.dish(10_000, 20);
    const table = await venue.table();
    const order = await venue.order(venue.server, table, [[dish, 1]]);
    await cut();
    await venue.pay(a.backend, order.id);
    await venue.add(b.backend, order.id, [[dish, 2]]);
    await b.follow(a);

    const [late] = await a.backend.sql<{ id: number }>(
      `SELECT id FROM orders WHERE table_id = $1 AND status = 'OPEN'`,
      [table],
    );
    expect(late.id).toBeGreaterThan(deviceIdBase(a.deviceNo));
    await venue.add(a.backend, late.id, [[dish, 1]]);
    await venue.pay(a.backend, late.id);
    await b.holds(a);
    await venue.expectEqual(a.backend, b.backend);

    await finish();
    expect(await sold(venue.server, dish)).toEqual([
      { status: 'PAID', quantity: 1 },
      { status: 'PAID', quantity: 3 },
    ]);
    // One report, though both computers brought it.
    expect(await kinds()).toHaveLength(1);
  });

  it('dishes for the extra bill too, when that one is paid in turn', async () => {
    const dish = await venue.dish(10_000, 20);
    const table = await venue.table();
    const order = await venue.order(venue.server, table, [[dish, 1]]);
    const openHere = async () => {
      const [row] = await a.backend.sql<{ id: number }>(
        `SELECT id FROM orders WHERE table_id = $1 AND status = 'OPEN'`,
        [table],
      );
      return row.id;
    };
    await cut();
    await venue.pay(a.backend, order.id);
    await venue.add(b.backend, order.id, [[dish, 2]]);
    await b.follow(a);
    const extra = await openHere();

    // Apart again: one takes the money, the other one brings more.
    await b.leadBy(null);
    await b.phase('offline');
    await venue.pay(a.backend, extra);
    await venue.add(b.backend, extra, [[dish, 3]]);
    await b.follow(a);
    await venue.pay(a.backend, await openHere());
    await b.holds(a);
    await venue.expectEqual(a.backend, b.backend);

    await finish();
    expect(await sold(venue.server, dish)).toEqual([
      { status: 'PAID', quantity: 1 },
      { status: 'PAID', quantity: 2 },
      { status: 'PAID', quantity: 3 },
    ]);
    expect(await kinds()).toEqual(['LATE_ITEMS', 'LATE_ITEMS']);
  });

  it('the computer that has seen the server last leads', async () => {
    const dish = await venue.dish(10_000, 20);
    await a.goOffline();
    const early = await venue.order(a.backend, null, [[dish, 1]]);
    const later = await venue.order(venue.server, await venue.table(), [
      [dish, 2],
    ]);
    await b.goOffline();

    await b.leadBy(a);
    await sleep(2_500);
    expect((await b.status()).phase).toBe('offline');
    await b.leadBy(null);

    await a.follow(b);
    expect((await venue.get(a.backend, later.id)).total).toBe(20_000);
    expect((await venue.get(b.backend, early.id)).total).toBe(10_000);
    await venue.expectEqual(a.backend, b.backend);
    await venue.pay(b.backend, early.id);
    await a.holds(b);
    await finish();
    expect((await venue.get(venue.server, early.id)).status).toBe('PAID');
    expect(await venue.saleQty(venue.server, dish)).toBe(17);
    expect(await kinds()).toEqual([]);
  });

  it('a shift opened on each of them is one shift, told once', async () => {
    const dish = await venue.dish(10_000, 20);
    for (const { id } of await venue.server.sql<{ id: number }>(
      `SELECT id FROM orders WHERE status = 'OPEN'`,
    ))
      await venue.server.call('POST', `/orders/${id}/cancel`, {
        reason: 'тест',
      });
    await venue.server.call('POST', '/shifts/current/close', {
      closingCash: 0,
    });
    await cut();
    for (const { backend } of [a, b]) {
      await backend.call('POST', '/shifts/open', { openingCash: 1_000 });
      const { id } = await venue.order(backend, null, [[dish, 1]]);
      await venue.pay(backend, id);
    }
    await b.follow(a);
    const open = `SELECT count(*)::int AS n FROM shifts WHERE status = 'OPEN'`;
    expect(await a.backend.sql(open)).toEqual([{ n: 1 }]);
    await venue.expectEqual(a.backend, b.backend);
    await finish();
    expect(await venue.server.sql(open)).toEqual([{ n: 1 }]);
    expect(await kinds()).toEqual(['SHIFT_OPENED_TWICE']);
  });

  it('a click done again on the other computer is one click', async () => {
    const dish = await venue.dish(10_000, 20);
    await cut();
    await b.follow(a);
    await venue.order(a.backend, null, [[dish, 1]], 'click-the-others-have');
    await b.holds(a);
    a.lan.refuse();
    await b.phase('offline', 30);
    // The answer was lost on the way, so the program asks this computer.
    const again = await venue.order(
      b.backend,
      null,
      [[dish, 1]],
      'click-the-others-have',
    );
    await venue.pay(b.backend, again.id);
    await venue.order(a.backend, null, [[dish, 5]], 'click-only-a-has');
    await venue.order(b.backend, null, [[dish, 5]], 'click-only-a-has');

    await b.comeBack();
    await finish();
    expect(await sold(venue.server, dish)).toEqual(
      expect.arrayContaining([
        { status: 'PAID', quantity: 1 },
        { status: 'OPEN', quantity: 5 },
      ]),
    );
    expect(await sold(venue.server, dish)).toHaveLength(2);
    expect(await venue.saleQty(venue.server, dish)).toBe(14);
    expect(await kinds()).toEqual([]);
  });

  it('the internet is back: nobody falls back to a copy on the way', async () => {
    const dish = await venue.dish(10_000);
    await cut();
    await b.follow(a);
    const order = await venue.order(a.backend, null, [[dish, 1]]);
    const seen = new Set<string>();
    a.line.restore();
    b.line.restore();
    for (let phase = ''; phase !== 'online'; await sleep(20)) {
      ({ phase } = await b.status());
      seen.add(phase);
    }
    expect([...seen]).toEqual(['joined', 'online']);
    await finish();
    expect((await venue.get(venue.server, order.id)).total).toBe(10_000);
  });

  it('strangers are not let in', async () => {
    const ask = async (
      method: string,
      path: string,
      body?: unknown,
      header?: string,
    ) =>
      a.backend
        .call<object>(
          method,
          `/sync/island/${path}`,
          body,
          header ? { [ISLAND_HEADER]: header } : {},
        )
        .then(
          (answer) => answer,
          ({
            status,
            body: { code },
          }: {
            status: number;
            body: { code: string };
          }) => ({ status, code }),
        );
    const nonce = newNonce();
    const hello = (secret: string) => ({
      deviceNo: b.deviceNo,
      nonce,
      proof: seal(secret, 'hello', b.deviceNo, nonce),
    });
    const [{ secret }] = await a.backend.sql<{ secret: string }>(
      `SELECT island_secret AS secret FROM sync_replica`,
    );
    const online = { status: 409, code: 'NOT_LEADER' };
    expect(await ask('POST', 'hello', hello(secret))).toEqual(online);
    expect(await ask('GET', 'log?after=0')).toEqual(online);

    await a.goOffline();
    const unknown = { status: 401, code: 'ISLAND_UNKNOWN' };
    expect(await ask('POST', 'hello', hello('guessed'))).toEqual(unknown);
    expect(await ask('GET', 'log?after=0')).toEqual(unknown);
    expect(await ask('GET', 'clone')).toEqual(unknown);

    const { session } = (await ask('POST', 'hello', hello(secret))) as {
      session: string;
    };
    const url = '/api/sync/island/log?after=0';
    const header = `${session} 1 ${seal(secret, 'request', session, 1, 'GET', url)}`;
    expect(await ask('GET', 'clone', undefined, header)).toEqual(unknown);
    expect(await ask('GET', 'log?after=0', undefined, header)).toMatchObject({
      transactions: expect.any(Array) as unknown,
    });
    // Overheard and sent once more.
    expect(await ask('GET', 'log?after=0', undefined, header)).toEqual(unknown);
  });

  it('a computer that was removed is not one of them any more', async () => {
    await cut();
    const { deviceNo } = await venue.server.call<{ deviceNo: number }>(
      'POST',
      '/sync/devices',
      { name: 'Старый' },
    );
    await venue.server.call('DELETE', `/sync/devices/${deviceNo}`);
    // A saw the new secret, B did not: B has the old one.
    await a.comeBack();
    await a.goOffline();
    await a.leadBy(null);
    await b.leadBy(a);
    await sleep(2_500);
    expect((await b.status()).phase).toBe('offline');
    await finish();
  });

  /** Tables are made on the server, whatever the computers do. */
  async function newTable(): Promise<number> {
    const [{ id }] = await a.backend.sql<{ id: number }>(
      `SELECT t.id FROM dining_tables t
        WHERE NOT EXISTS (SELECT 1 FROM orders o WHERE o.table_id = t.id AND o.status = 'OPEN')
        ORDER BY t.id LIMIT 1`,
    );
    return id;
  }
});
