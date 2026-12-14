import {
  ApiError,
  type Backend,
  sleep,
  TEST_DB_PORT,
  type Till,
  Venue,
} from './harness';

const suite = TEST_DB_PORT ? describe : describe.skip;

const SEED = Number(process.env.STORM_SEED ?? 7);
const STEPS = Number(process.env.STORM_STEPS ?? 260);

/** Numbers that look random and are the same for the same seed. */
function dice(seed: number): (limit: number) => number {
  let state = seed;
  return (limit) => {
    state = (Math.imul(state, 1_103_515_245) + 12_345) & 0x7fffffff;
    return (state >>> 8) % limit;
  };
}

/**
 * Three computers, the internet and the restaurant's own network coming and
 * going, people working wherever they can. Afterwards everything has to be on
 * the server once, the books have to agree, and the copies with the server.
 */
suite(`a bad day (${SEED})`, () => {
  const venue = new Venue();
  const roll = dice(SEED);
  const any = <T>(list: readonly T[]): T => list[roll(list.length)];
  let tills: Till[];
  const tables: number[] = [];
  const dishes: number[] = [];
  const STOCK = 5_000;

  beforeAll(async () => {
    await venue.build('storm');
    await venue.link();
    tills = [
      venue.till,
      await venue.addTill('storm_b', 'Бар'),
      await venue.addTill('storm_c', 'Зал'),
    ];
    for (let n = 0; n < 6; n += 1) tables.push(await venue.table());
    for (let n = 1; n <= 4; n += 1)
      dishes.push(await venue.dish(n * 5_000, STOCK));
    // Everybody signs in once on the copy, so that there is a token for it.
    for (const till of tills) {
      await till.goOffline();
      await till.comeBack();
    }
  });
  afterAll(() => venue.destroy());

  /** What the desktop program decides about the others it sees in the network. */
  const arrange = async () => {
    const seen = await Promise.all(
      tills.map(async (till) => ({
        till,
        status: await till.status(),
        // A cable pulled out is pulled out in both directions.
        wired: till.lan.isUp,
      })),
    );
    for (const { till, status, wired } of seen) {
      const others = seen.filter(
        (other) =>
          other.wired &&
          (other.status.phase === 'offline' || other.till === till),
      );
      const best = others.sort(
        (one, two) =>
          Number(
            BigInt(two.status.base.cursor) - BigInt(one.status.base.cursor),
          ) ||
          Number(two.status.followers > 0) - Number(one.status.followers > 0) ||
          one.till.deviceNo - two.till.deviceNo,
      )[0];
      const away = status.phase === 'offline' || status.phase === 'joined';
      await till.leadBy(
        wired && away && best && best.till !== till ? best.till : null,
      );
    }
  };

  /** Where the screens of this computer work now; null — nowhere at the moment. */
  const placeOf = async (till: Till): Promise<Backend | null> => {
    const { phase, leader } = await till.status();
    if (phase === 'online') return venue.server;
    if (phase === 'offline') return till.backend;
    if (phase !== 'joined') return null;
    const led = tills.find(({ deviceNo }) => deviceNo === leader);
    return led?.lan.isUp ? led.backend : null;
  };

  it('loses nothing and writes nothing twice', async () => {
    const opened: string[] = [];
    const refusals = new Map<string, number>();
    let portions = 0;

    const act = async (at: Backend): Promise<void> => {
      const orders = await at.sql<{ id: number }>(
        `SELECT id FROM orders WHERE status = 'OPEN' ORDER BY id DESC LIMIT 12`,
      );
      const order = orders.length ? any(orders).id : 0;
      const kind = roll(100);
      if (!order || kind < 35) {
        const name = `guest-${opened.length}-${kind}`;
        const table = roll(3) ? any(tables) : null;
        const quantity = 1 + roll(3);
        await at.call('POST', '/orders', {
          type: table ? 'TABLE' : 'TAKEAWAY',
          ...(table ? { tableId: table } : {}),
          customerName: name,
          items: [{ dishId: any(dishes), quantity }],
        });
        opened.push(name);
        portions += quantity;
      } else if (kind < 60) {
        await venue.add(at, order, [[any(dishes), 1 + roll(2)]]);
      } else if (kind < 85) {
        await venue.pay(at, order, roll(2) ? venue.cashId : venue.cardId);
      } else if (kind < 90) {
        await at.call('POST', `/orders/${order}/cancel`, { reason: 'ушли' });
      } else if (kind < 94) {
        const { items } = await venue.get(at, order);
        const line = items.find(({ status }) => status === 'ACTIVE');
        if (line)
          await at.call('POST', `/orders/${order}/items/${line.id}/cancel`, {
            quantity: 1,
            reason: 'ошибка',
          });
      } else if (kind < 97) {
        await at.call('POST', `/orders/${order}/move`, {
          tableId: any(tables),
        });
      } else {
        await at.call('POST', `/orders/${order}/merge`, {
          targetOrderId: any(orders).id,
        });
      }
    };

    for (let step = 0; step < STEPS; step += 1) {
      if (roll(10) === 0) {
        const till = any(tills);
        switch (roll(6)) {
          case 0:
          case 1:
            till.line.refuse();
            await till.backend.local('POST', 'suspect');
            break;
          case 2:
            for (const { line } of tills) line.refuse();
            break;
          case 3:
            till.line.restore();
            break;
          case 4:
            till.lan.refuse();
            break;
          default:
            for (const { lan } of tills) lan.restore();
        }
        await arrange();
        await sleep(200 * roll(16));
      }
      if (step % 5 === 0) await arrange();
      const place = await placeOf(any(tills));
      if (!place) continue;
      await act(place).catch((error: unknown) => {
        if (!(error instanceof ApiError)) throw error;
        // An order closed meanwhile, a table that is taken: a person sees it.
        const code = `${error.status} ${error.body.code ?? error.body.message}`;
        refusals.set(code, (refusals.get(code) ?? 0) + 1);
        if (error.status >= 500 && error.body.code !== 'NOT_HERE') throw error;
      });
    }

    for (const till of tills) {
      till.lan.restore();
      till.line.restore();
    }
    await Promise.all(tills.map((till) => till.comeBack()));
    const conflicts = await venue.conflicts();
    if (process.env.TEST_LOG)
      console.log({
        opened: opened.length,
        portions,
        refusals: Object.fromEntries(refusals),
        conflicts: conflicts.map(({ kind }) => kind),
      });

    const names = await venue.server.sql<{ name: string }>(
      `SELECT customer_name AS name FROM orders WHERE customer_name LIKE 'guest-%'`,
    );
    // The late dishes of a closed order keep the guest's name: never fewer.
    const there = new Set(names.map(({ name }) => name));
    expect(opened.filter((name) => !there.has(name))).toEqual([]);
    expect(there.size).toBe(opened.length);
    expect(
      await venue.server.sql(
        `SELECT details FROM sync_conflicts WHERE kind = 'NOT_APPLIED'`,
      ),
    ).toEqual([]);
    for (const { kind, orderId } of conflicts)
      if (kind === 'TOTAL_MISMATCH' && orderId) venue.reported.add(orderId);
    await venue.expectSound();
    await venue.expectSame(...tills);
  }, 600_000);
});
