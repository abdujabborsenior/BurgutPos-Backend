import { DataSource } from 'typeorm';
import { loadConfig } from '../../src/config/configuration';
import { silentConnection } from '../../src/database/migrate-copy';
import { buildDataSourceOptions } from '../../src/database/typeorm.options';
import { ReplicaService } from '../../src/modules/sync/device/replica.service';
import { SyncFeedService } from '../../src/modules/sync/server/sync-feed.service';
import { CONTROL_KEY, freshDatabase, TEST_DB_PORT, Venue } from './harness';

const suite = TEST_DB_PORT ? describe : describe.skip;

suite('keeping the copy', () => {
  const venue = new Venue();

  beforeAll(async () => {
    await venue.build('upkeep');
    await venue.link();
  });
  afterEach(() => venue.line.restore());
  afterAll(() => venue.destroy());

  const snapshotAt = async () =>
    (
      await venue.computer.sql<{ at: Date }>(
        `SELECT snapshot_at AS at FROM sync_replica`,
      )
    )[0].at.getTime();

  it('takes a new copy when the server has forgotten that far back', async () => {
    const known = await venue.dish(10_000);
    await venue.inStep();
    const before = await snapshotAt();
    await venue.goOffline();
    await venue.dish(20_000);
    await venue.server.sql(
      `UPDATE sync_tx SET created_at = now() - interval '30 days'`,
    );
    await venue.server.app.get(SyncFeedService).prune();
    expect(await venue.server.sql(`SELECT 1 FROM sync_log`)).toEqual([]);
    const order = await venue.order(venue.computer, null, [[known, 1]]);
    await venue.comeBack();
    expect(await snapshotAt()).toBeGreaterThan(before);
    expect((await venue.get(venue.server, order.id)).number).toBe(order.number);
    await venue.expectSame();
  });

  it('takes a new copy when the tables were emptied', async () => {
    const before = await snapshotAt();
    await venue.server.sql(`TRUNCATE table_drafts, order_prints`);
    await venue.server.sql(`TRUNCATE audit_events`);
    await venue.dish(10_000);
    const until = Date.now() + 40_000;
    while ((await snapshotAt()) === before && Date.now() < until)
      await new Promise((resolve) => setTimeout(resolve, 100));
    expect(await snapshotAt()).toBeGreaterThan(before);
    await venue.expectSame();
  });

  it('notices a copy that is not like the server', async () => {
    const replica = venue.computer.app.get(ReplicaService);
    await venue.inStep();
    expect(await replica.matches()).toBe(true);
    await venue.computer.sql(`SET session_replication_role = 'replica'`);
    await venue.computer.sql(`UPDATE dishes SET price = price + 1`);
    await venue.computer.sql(`SET session_replication_role = 'origin'`);
    expect(await replica.matches()).toBe(false);
  });

  it('a removed computer keeps its work and sends it when linked again', async () => {
    const dish = await venue.dish(10_000);
    const before = venue.deviceNo;
    await venue.goOffline();
    const order = await venue.order(venue.computer, null, [[dish, 1]]);
    await venue.server.call('DELETE', `/sync/devices/${before}`);
    venue.line.restore();
    const status = await venue.phase('unlinked');
    expect(status).toMatchObject({ trouble: 'removed', actions: 1 });
    await venue.link(before);
    expect(venue.deviceNo).toBe(before);
    expect((await venue.get(venue.server, order.id)).number).toBe(order.number);
    await venue.inStep();
  });

  it('gives the next computer the next number', async () => {
    const { deviceNo } = await venue.server.call<{ deviceNo: number }>(
      'POST',
      '/sync/devices',
      { name: 'Вторая касса' },
    );
    expect(deviceNo).toBe(venue.deviceNo + 1);
  });

  it('lets nobody in without a token', async () => {
    const strangers: Record<string, string>[] = [
      {},
      { 'x-sync-device': '1' },
      { 'x-sync-device': '1', authorization: 'Device wrong' },
      { 'x-sync-device': 'x', authorization: 'Device wrong' },
    ];
    for (const headers of strangers)
      await expect(
        venue.server.call('GET', '/sync/feed/hello', undefined, headers),
      ).rejects.toMatchObject({
        status: 401,
        body: { code: 'DEVICE_UNKNOWN' },
      });
    // The computer's own switches do not exist on the server.
    await expect(venue.server.local('GET', 'status')).rejects.toMatchObject({
      status: 404,
    });
    await expect(
      venue.computer.call('GET', '/sync/local/status', undefined, {
        'x-control-key': 'wrong',
      }),
    ).rejects.toMatchObject({ status: 404 });
  });

  it('the program vouches for somebody signed in on the server', async () => {
    const [boss] = await venue.server.sql<{ id: number }>(
      `SELECT id FROM users WHERE is_superadmin`,
    );
    const vouched = {
      authorization: 'Bearer of-the-server',
      'x-vouched-user': String(boss.id),
      'x-control-key': CONTROL_KEY,
    };
    expect(
      await venue.computer.call('GET', '/printers/options', undefined, vouched),
    ).toEqual([]);
    for (const [backend, headers] of [
      [venue.server, vouched],
      [venue.computer, { ...vouched, 'x-control-key': 'wrong' }],
      [venue.computer, { ...vouched, 'x-vouched-user': '999999' }],
    ] as const)
      await expect(
        backend.call('GET', '/printers/options', undefined, headers),
      ).rejects.toMatchObject({ status: 401 });
  });

  it('what a migration rewrites in a copy is not work done here', async () => {
    const dish = await venue.dish(10_000);
    await venue.inStep();
    const migration = silentConnection({
      ...loadConfig().db,
      name: 'burgut_test_pc_upkeep',
    });
    await migration.initialize();
    await migration.query(`UPDATE dishes SET price = 7 WHERE id = $1`, [dish]);
    await migration.destroy();
    expect(await venue.computer.sql(`SELECT 1 FROM sync_log`)).toEqual([]);
  });

  it('the migration goes back and forth', async () => {
    await freshDatabase('burgut_test_migration');
    const source = new DataSource(
      buildDataSourceOptions({
        ...loadConfig().db,
        name: 'burgut_test_migration',
      }),
    );
    await source.initialize();
    try {
      await source.runMigrations();
      await source.undoLastMigration();
      await source.runMigrations();
      // The entities and the tables agree.
      const { upQueries } = await source.driver.createSchemaBuilder().log();
      expect(upQueries.map(({ query }) => query)).toEqual([]);
    } finally {
      await source.destroy();
    }
  });
});
