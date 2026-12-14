import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import {
  connect,
  createServer,
  type AddressInfo,
  type Server,
  type Socket,
} from 'node:net';
import { DataSource } from 'typeorm';
import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/configure-app';
import { SYNC_TABLES } from '../../src/modules/sync/sync.constants';

/**
 * A server and a desktop computer, each with a database of its own, and the
 * line between them that can be cut. The databases are created in the cluster
 * given by TEST_DB_PORT (a superuser without a password on 127.0.0.1) and
 * dropped first if they are there: never point it at real data.
 */
export const TEST_DB_PORT = Number(process.env.TEST_DB_PORT ?? 0);
export const CONTROL_KEY = 'test-control-key-test-control-key-0000';
const ADMIN = { login: 'boss', password: 'boss-password' };

const pg = (database: string) =>
  new DataSource({
    type: 'postgres',
    host: '127.0.0.1',
    port: TEST_DB_PORT,
    username: 'postgres',
    database,
    // One connection: a SET of one query holds for the next.
    poolSize: 1,
  });

export async function freshDatabase(name: string): Promise<void> {
  const client = pg('postgres');
  await client.initialize();
  await client.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
  await client.query(`CREATE DATABASE "${name}"`);
  await client.destroy();
}

export const sleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly body: { message?: string; code?: string },
  ) {
    super(`${status} ${body.code ?? ''} ${body.message ?? ''}`);
  }
}

export class Backend {
  token = '';
  readonly db: DataSource;

  private constructor(
    readonly app: NestExpressApplication,
    readonly port: number,
    database: string,
  ) {
    this.db = pg(database);
  }

  static async start(
    database: string,
    device?: { upstreamPort: number },
  ): Promise<Backend> {
    // The rest of the environment is set in env.ts.
    Object.assign(process.env, {
      DB_NAME: database,
      JWT_ACCESS_SECRET: `secret-of-${database}-`.padEnd(40, 'x'),
      SYNC_ROLE: device ? 'device' : 'server',
      SYNC_UPSTREAM_URL: device
        ? `http://127.0.0.1:${device.upstreamPort}`
        : '',
      SYNC_CONTROL_KEY: device ? CONTROL_KEY : '',
    });
    const app = await NestFactory.create<NestExpressApplication>(AppModule, {
      logger: process.env.TEST_LOG ? ['log', 'error', 'warn'] : ['error'],
    });
    configureApp(app);
    await app.listen(0, '127.0.0.1');
    const { port } = app.getHttpServer().address() as AddressInfo;
    const backend = new Backend(app, port, database);
    await backend.db.initialize();
    return backend;
  }

  async stop(): Promise<void> {
    await this.db.destroy();
    await this.app.close();
  }

  async call<T = Record<string, never>>(
    method: string,
    path: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ): Promise<T> {
    const { data } = await this.raw<T>(method, path, body, headers);
    return data;
  }

  async raw<T>(
    method: string,
    path: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ): Promise<{ data: T; headers: Headers }> {
    const response = await fetch(`http://127.0.0.1:${this.port}/api${path}`, {
      method,
      headers: {
        ...(this.token ? { authorization: `Bearer ${this.token}` } : {}),
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        ...headers,
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    const data = (text ? JSON.parse(text) : null) as T;
    if (!response.ok) throw new ApiError(response.status, data as object);
    return { data, headers: response.headers };
  }

  async signIn(login = ADMIN.login, password = ADMIN.password): Promise<void> {
    this.token = '';
    const { accessToken } = await this.call<{ accessToken: string }>(
      'POST',
      '/auth/login',
      { login, password },
    );
    this.token = accessToken;
  }

  local<T = EngineStatus>(
    method: string,
    path: string,
    body?: unknown,
  ): Promise<T> {
    return this.call<T>(method, `/sync/local/${path}`, body, {
      'x-control-key': CONTROL_KEY,
    });
  }

  async sql<T = Record<string, unknown>>(
    text: string,
    values: unknown[] = [],
  ): Promise<T[]> {
    return this.db.query<T[]>(text, values);
  }
}

export interface EngineStatus {
  phase: string;
  leader: number | null;
  followers: number;
  base: { epoch: string; cursor: string };
  version: number;
  ready: boolean;
  pending: number;
  actions: number;
  trouble: string | null;
  clockSkewMs: number;
}

/** The internet between the computer and the server. */
export class Line {
  private readonly server: Server;
  private readonly sockets = new Set<Socket>();
  private mode: 'up' | 'refused' | 'silent' = 'up';
  /** Called with everything the computer sends; true — cut here. */
  private trap: ((chunk: Buffer) => boolean) | null = null;
  port = 0;

  constructor(private readonly target: () => number) {
    this.server = createServer((socket) => this.accept(socket));
  }

  async open(): Promise<void> {
    await new Promise<void>((resolve) =>
      this.server.listen(0, '127.0.0.1', resolve),
    );
    this.port = (this.server.address() as AddressInfo).port;
  }

  get isUp(): boolean {
    return this.mode === 'up';
  }

  /** The router is off: nothing answers, nothing is even refused. */
  pull(): void {
    this.mode = 'silent';
  }

  refuse(): void {
    this.mode = 'refused';
    for (const socket of this.sockets) socket.destroy();
  }

  restore(): void {
    this.trap = null;
    if (this.mode === 'up') return;
    this.mode = 'up';
    // What hung on the dead line does not come back to life.
    for (const socket of this.sockets) socket.destroy();
  }

  /**
   * Lets the request that contains `text` through and breaks the line before
   * its answer comes back.
   */
  cutAfter(text: string): void {
    this.trap = (chunk) => chunk.includes(text);
  }

  close(): void {
    this.refuse();
    this.server.close();
  }

  private accept(near: Socket): void {
    this.sockets.add(near);
    near.on('close', () => this.sockets.delete(near));
    near.on('error', () => undefined);
    if (this.mode === 'refused') {
      near.destroy();
      return;
    }
    const far = connect(this.target(), '127.0.0.1');
    this.sockets.add(far);
    let muted = false;
    near.on('data', (chunk) => {
      if (this.mode !== 'up') return;
      if (this.trap?.(chunk)) {
        muted = true;
        this.trap = null;
        far.write(chunk);
        setTimeout(() => this.refuse(), 1_500);
        return;
      }
      far.write(chunk);
    });
    far.on('data', (chunk) => {
      if (this.mode === 'up' && !muted) near.write(chunk);
    });
    far.on('error', () => undefined);
    far.on('close', () => {
      this.sockets.delete(far);
      if (this.mode === 'up') near.destroy();
    });
    near.on('close', () => far.destroy());
  }
}

export interface Order {
  id: number;
  number: number;
  status: string;
  total: number;
  subtotal: number;
  table: { id: number; name: string } | null;
  items: {
    id: number;
    dishId: number;
    quantity: number;
    total: number;
    status: string;
  }[];
}

export interface Conflict {
  id: number;
  kind: string;
  title: string;
  text: string;
  advice: string | null;
  orderId: number | null;
}

/** A desktop computer, and its line to the server. */
export class Till {
  deviceNo = 0;

  private constructor(
    private readonly server: Backend,
    readonly line: Line,
    readonly backend: Backend,
    /** The restaurant's own network, through which the others see it. */
    readonly lan: Line,
  ) {}

  static async start(server: Backend, database: string): Promise<Till> {
    await freshDatabase(database);
    const line = new Line(() => server.port);
    await line.open();
    const backend = await Backend.start(database, { upstreamPort: line.port });
    const lan = new Line(() => backend.port);
    await lan.open();
    return new Till(server, line, backend, lan);
  }

  async stop(): Promise<void> {
    this.line.close();
    this.lan.close();
    await this.backend.stop();
  }

  async link(name = 'Касса', previousNo?: number): Promise<void> {
    const { deviceNo, token } = await this.server.call<{
      deviceNo: number;
      token: string;
    }>('POST', '/sync/devices', { name, previousNo });
    this.deviceNo = deviceNo;
    await this.backend.local('POST', 'link', { deviceNo, token });
    await this.phase('online');
  }

  status(): Promise<EngineStatus> {
    return this.backend.local('GET', 'status');
  }

  async phase(wanted: string, seconds = 60): Promise<EngineStatus> {
    const until = Date.now() + seconds * 1000;
    let status = await this.status();
    while (status.phase !== wanted) {
      if (Date.now() > until)
        throw new Error(
          `The computer is "${status.phase}" (${status.trouble}), not "${wanted}"`,
        );
      await sleep(100);
      status = await this.status();
    }
    return status;
  }

  /** The copy has everything the server has. */
  async inStep(): Promise<void> {
    await this.phase('online');
    const until = Date.now() + 20_000;
    for (;;) {
      const [there] = await this.server.sql<{ last: string }>(
        `SELECT COALESCE(MAX(commit_seq), 0) AS last FROM sync_tx`,
      );
      const [here] = await this.backend.sql<{ cursor: string }>(
        `SELECT cursor FROM sync_replica`,
      );
      if (here?.cursor === there.last) return;
      if (Date.now() > until)
        throw new Error(`The copy is at ${here?.cursor} of ${there.last}`);
      await sleep(50);
    }
  }

  async goOffline(): Promise<void> {
    await this.inStep();
    this.line.refuse();
    await this.backend.local('POST', 'suspect');
    await this.phase('offline');
    if (!this.backend.token) await this.backend.signIn();
  }

  async comeBack(): Promise<void> {
    this.line.restore();
    await this.phase('online', 120);
    await this.inStep();
  }

  /** What the desktop program says when it has found the other computers. */
  async leadBy(leader: Till | null): Promise<void> {
    await this.backend.local('POST', 'leader', {
      deviceNo: leader?.deviceNo ?? null,
      url: leader ? `http://127.0.0.1:${leader.lan.port}` : null,
    });
  }

  /** Works together with `leader` and has everything it has. */
  async follow(leader: Till): Promise<void> {
    await this.leadBy(leader);
    await this.holds(leader);
  }

  /** The copy has everything the leader's has. */
  async holds(leader: Till): Promise<void> {
    await this.phase('joined');
    const until = Date.now() + 20_000;
    for (;;) {
      const [there] = await leader.backend.sql<{ log: string; last: string }>(
        `SELECT log_id AS log, (SELECT COALESCE(MAX(commit_seq), 0) FROM sync_tx) AS last FROM sync_state`,
      );
      const [here] = await this.backend.sql<{ log: string; last: string }>(
        `SELECT leader_log AS log, leader_seq AS last FROM sync_replica`,
      );
      if (here.log === there.log && here.last === there.last) return;
      if (Date.now() > until)
        throw new Error(`The copy is at ${here.last} of ${there.last}`);
      await sleep(50);
    }
  }
}

/** A small restaurant on the server, and a computer linked to it. */
export class Venue {
  server!: Backend;
  /** The first computer; `addTill` brings more. */
  till!: Till;
  private readonly others: Till[] = [];
  hallId = 0;
  cashId = 0;
  cardId = 0;
  categoryId = 0;
  private tables = 0;
  private dishes = 0;

  async build(suffix: string): Promise<void> {
    const name = `burgut_test_server_${suffix}`;
    await freshDatabase(name);
    this.server = await Backend.start(name);
    this.till = await Till.start(this.server, `burgut_test_pc_${suffix}`);
    await this.server.signIn();

    const methods = await this.server.call<
      { id: number; type: string }[] | { items: { id: number; type: string }[] }
    >('GET', '/payment-methods');
    const list = Array.isArray(methods) ? methods : methods.items;
    this.cashId = list.find((method) => method.type === 'CASH')?.id ?? 0;
    this.cardId = list.find((method) => method.type !== 'CASH')?.id ?? 0;
    const hall = await this.server.call<{ id: number }>('POST', '/halls', {
      name: 'Зал',
    });
    this.hallId = hall.id;
    const category = await this.server.call<{ id: number }>(
      'POST',
      '/dish-categories',
      { name: 'Блюда' },
    );
    this.categoryId = category.id;
    await this.server.call('POST', '/shifts/open', { openingCash: 100_000 });
  }

  async addTill(suffix: string, name: string): Promise<Till> {
    const till = await Till.start(this.server, `burgut_test_pc_${suffix}`);
    this.others.push(till);
    await till.link(name);
    return till;
  }

  async destroy(): Promise<void> {
    for (const till of this.others) await till.stop();
    await this.till?.stop();
    await this.server?.stop();
  }

  // ─────────────────────────── The first computer ───────────────────────────

  get computer(): Backend {
    return this.till.backend;
  }

  get line(): Line {
    return this.till.line;
  }

  get deviceNo(): number {
    return this.till.deviceNo;
  }

  link = (previousNo?: number) => this.till.link('Касса', previousNo);
  phase = (wanted: string, seconds?: number) =>
    this.till.phase(wanted, seconds);
  inStep = () => this.till.inStep();
  goOffline = () => this.till.goOffline();
  comeBack = () => this.till.comeBack();

  // ───────────────────────────── The restaurant ─────────────────────────────

  async table(): Promise<number> {
    this.tables += 1;
    const { id } = await this.server.call<{ id: number }>('POST', '/tables', {
      hallId: this.hallId,
      name: `Стол ${this.tables}`,
    });
    return id;
  }

  async dish(price: number, stock?: number): Promise<number> {
    this.dishes += 1;
    const { id } = await this.server.call<{ id: number }>('POST', '/dishes', {
      name: `Блюдо ${this.dishes}`,
      categoryId: this.categoryId,
      price,
      trackStock: stock !== undefined,
    });
    if (stock !== undefined)
      await this.server.call('POST', '/stock/receipts', {
        items: [
          {
            itemType: 'DISH',
            dishId: id,
            location: 'SALE',
            quantity: stock,
            purchasePrice: price / 2,
          },
        ],
      });
    return id;
  }

  async order(
    at: Backend,
    tableId: number | null,
    lines: [dishId: number, quantity: number][],
    key?: string,
  ): Promise<Order> {
    const { order } = await at.call<{ order: Order }>(
      'POST',
      '/orders',
      {
        type: tableId === null ? 'TAKEAWAY' : 'TABLE',
        ...(tableId === null ? {} : { tableId }),
        items: lines.map(([dishId, quantity]) => ({ dishId, quantity })),
      },
      key ? { 'x-request-key': key } : {},
    );
    return order;
  }

  async add(
    at: Backend,
    orderId: number,
    lines: [dishId: number, quantity: number][],
    key?: string,
  ): Promise<Order> {
    const { order } = await at.call<{ order: Order }>(
      'POST',
      `/orders/${orderId}/items`,
      { items: lines.map(([dishId, quantity]) => ({ dishId, quantity })) },
      key ? { 'x-request-key': key } : {},
    );
    return order;
  }

  async pay(
    at: Backend,
    orderId: number,
    methodId = this.cashId,
    key?: string,
  ): Promise<Order> {
    const { total } = await this.get(at, orderId);
    return at.call<Order>(
      'POST',
      `/orders/${orderId}/pay`,
      { payments: [{ methodId, amount: total }] },
      key ? { 'x-request-key': key } : {},
    );
  }

  get(at: Backend, orderId: number): Promise<Order> {
    return at.call<Order>('GET', `/orders/${orderId}`);
  }

  async saleQty(at: Backend, dishId: number): Promise<number> {
    const [row] = await at.sql<{ q: string }>(
      `SELECT sale_qty AS q FROM dishes WHERE id = $1`,
      [dishId],
    );
    return Number(row.q);
  }

  async conflicts(): Promise<Conflict[]> {
    const { items } = await this.server.call<{ items: Conflict[] }>(
      'GET',
      '/sync/conflicts?limit=100',
    );
    return items;
  }

  async forgetConflicts(): Promise<void> {
    for (const { id } of await this.conflicts())
      await this.server.call('POST', `/sync/conflicts/${id}/resolve`);
  }

  // ───────────────────────────── What must hold ─────────────────────────────

  /** The databases hold the same rows, every column of every table. */
  async expectSame(...tills: Till[]): Promise<void> {
    for (const till of tills.length ? tills : [this.till]) {
      await till.inStep();
      await this.expectEqual(this.server, till.backend);
      expect(
        await till.backend.sql(`SELECT count(*)::int AS n FROM sync_log`),
      ).toEqual([{ n: 0 }]);
    }
  }

  async expectEqual(one: Backend, other: Backend): Promise<void> {
    for (const { name, local = [] } of SYNC_TABLES) {
      const rows = (at: Backend) =>
        at.sql<{ r: string }>(
          `SELECT (to_jsonb(t) - $1::text[] - 'updated_at')::text AS r FROM "${name}" t ORDER BY id::text`,
          [local],
        );
      const [there, here] = [await rows(one), await rows(other)];
      expect({ table: name, rows: here.map(({ r }) => r) }).toEqual({
        table: name,
        rows: there.map(({ r }) => r),
      });
    }
  }

  /** Orders whose bill and lines differ for a reason a person was told. */
  readonly reported = new Set<number>();

  /** The books agree: stock with its movements, orders with their lines. */
  async expectSound(at = this.server): Promise<void> {
    const wrong = await at.sql<{ id: number; what: string }>(
      `SELECT 'stock' AS what, d.id, d.sale_qty + d.warehouse_qty AS has,
              COALESCE((SELECT SUM(quantity) FROM stock_movements m WHERE m.dish_id = d.id), 0) AS moved
         FROM dishes d
        WHERE d.track_stock AND d.sale_qty + d.warehouse_qty
              <> COALESCE((SELECT SUM(quantity) FROM stock_movements m WHERE m.dish_id = d.id), 0)
       UNION ALL
       SELECT 'order', o.id, o.subtotal,
              COALESCE((SELECT SUM(total) FROM order_items i WHERE i.order_id = o.id AND i.status = 'ACTIVE'), 0)
         FROM orders o
        WHERE o.status IN ('OPEN', 'PAID') AND o.subtotal
              <> COALESCE((SELECT SUM(total) FROM order_items i WHERE i.order_id = o.id AND i.status = 'ACTIVE'), 0)
       UNION ALL
       SELECT 'paid', o.id, o.total,
              COALESCE((SELECT SUM(amount) FROM payments p WHERE p.order_id = o.id), 0)
         FROM orders o
        WHERE o.status = 'PAID' AND o.total
              <> COALESCE((SELECT SUM(amount) FROM payments p WHERE p.order_id = o.id), 0)`,
    );
    expect(wrong.filter(({ id }) => !this.reported.has(id))).toEqual([]);
  }
}
