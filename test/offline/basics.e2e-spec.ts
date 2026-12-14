import { ApiError, TEST_DB_PORT, Venue } from './harness';

const suite = TEST_DB_PORT ? describe : describe.skip;

suite('a computer without the internet', () => {
  const venue = new Venue();

  beforeAll(async () => {
    await venue.build('basics');
    await venue.link();
  });
  // A failed test must not take the next ones with it.
  afterEach(() => venue.line.restore());
  afterAll(() => venue.destroy());

  it('takes a full copy when it is linked', async () => {
    await venue.expectSame();
  });

  it('follows what others do', async () => {
    const dish = await venue.dish(20_000, 10);
    const order = await venue.order(venue.server, await venue.table(), [
      [dish, 2],
    ]);
    await venue.pay(venue.server, order.id);
    await venue.expectSame();
  });

  it('tells how far the log goes, and waits for it', async () => {
    const { headers } = await venue.server.raw(
      'POST',
      '/orders',
      {
        type: 'TAKEAWAY',
        items: [{ dishId: await venue.dish(5_000), quantity: 1 }],
      },
      { 'x-sync-device': '1' },
    );
    const seq = headers.get('x-sync-seq');
    expect(seq).toMatch(/^\d+$/);
    expect(
      await venue.computer.local('GET', `reached?seq=${seq}&wait=2000`),
    ).toEqual({ reached: true });
  });

  it('refuses to write on the copy while the server is there', async () => {
    await expect(
      venue.computer.call('POST', '/auth/login', { login: 'x', password: 'y' }),
    ).rejects.toMatchObject({ status: 503, body: { code: 'NOT_HERE' } });
  });

  it('works on alone and brings its work back', async () => {
    const dish = await venue.dish(30_000, 10);
    const table = await venue.table();
    const before = await venue.order(venue.server, await venue.table(), [
      [dish, 1],
    ]);
    await venue.goOffline();

    const order = await venue.order(venue.computer, table, [[dish, 2]]);
    expect(order.number).toBe(venue.deviceNo * 10_000 + 1);
    expect(order.id).toBeGreaterThan(50_000_000);
    await venue.add(venue.computer, order.id, [[dish, 1]]);
    await venue.add(venue.computer, before.id, [[dish, 1]]);
    const paid = await venue.pay(venue.computer, order.id);
    expect(paid.status).toBe('PAID');
    const { items } = await venue.computer.call<{ items: { id: number }[] }>(
      'GET',
      `/orders?search=A-1`,
    );
    expect(items.map(({ id }) => id)).toEqual([order.id]);
    expect((await venue.computer.local('GET', 'status')).phase).toBe('offline');

    await venue.comeBack();
    const there = await venue.get(venue.server, order.id);
    expect(there).toMatchObject({
      number: order.number,
      status: 'PAID',
      total: paid.total,
    });
    expect((await venue.get(venue.server, before.id)).items).toHaveLength(2);
    expect(await venue.saleQty(venue.server, dish)).toBe(5);
    expect(await venue.conflicts()).toEqual([]);
    await venue.expectSame();
    await venue.expectSound();
  });

  it('keeps the menu and the settings on the server', async () => {
    const dish = await venue.dish(10_000);
    await venue.goOffline();
    for (const [method, path, body] of [
      ['PATCH', `/dishes/${dish}`, { price: 1 }],
      ['POST', '/halls', { name: 'Новый' }],
      ['PATCH', '/settings', { name: 'x' }],
      ['POST', '/users', {}],
      ['POST', '/sync/devices', { name: 'x' }],
    ] as const) {
      const refused = await venue.computer
        .call(method, path, body)
        .catch((error: ApiError) => error);
      expect(refused).toMatchObject({
        status: 409,
        body: { code: 'OFFLINE_READONLY' },
      });
    }
    await venue.computer.call('PATCH', `/dishes/${dish}/availability`, {
      isAvailable: false,
    });
    await venue.comeBack();
    expect(
      await venue.server.sql(`SELECT is_available FROM dishes WHERE id = $1`, [
        dish,
      ]),
    ).toEqual([{ is_available: false }]);
    await venue.expectSame();
  });

  it('goes on after a line that went dead without a word', async () => {
    const dish = await venue.dish(10_000);
    await venue.inStep();
    venue.line.pull();
    await venue.phase('offline', 30);
    const order = await venue.order(venue.computer, null, [[dish, 1]]);
    await venue.comeBack();
    expect((await venue.get(venue.server, order.id)).total).toBe(10_000);
    await venue.expectSame();
  });
});
