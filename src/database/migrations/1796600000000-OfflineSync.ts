import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Work without the internet. Every desktop computer keeps a full copy of the
 * database; this migration gives the database what is needed to keep the
 * copies and the server in step (the rules live in src/modules/sync):
 *
 *  - `sync_tx` / `sync_log`: the change log. Row triggers write what every
 *    transaction changed, with the row before and after. `commit_seq` is
 *    given at COMMIT under one lock, so it is the true order of commits: a
 *    reader that has seen number N has seen everything up to N.
 *  - `sync_devices`: the linked computers (only a hash of the token is kept).
 *  - `sync_batch_parts`: what a computer is sending after working without the
 *    internet, until the whole of it is here and merged.
 *  - `sync_marks`: how far the own log of every computer has been merged. An
 *    action is merged once, whoever brings it and however often: computers
 *    that worked together over the restaurant's network bring each other's.
 *  - `sync_renames`: a row made on a computer that lives here under another id.
 *  - `sync_actions`: the actions that came that way, by their keys: done again
 *    on another computer (the answer was lost), an action stays one.
 *  - `sync_conflicts`: where two computers did different things to the same
 *    order or shift — shown to the manager, nothing is dropped silently.
 *  - `sync_replica`: on a desktop computer only — who it is, how far its copy
 *    has come, and how far it follows the computer it works together with.
 *
 * `orders.parallel`: two computers without a connection may open an order for
 * the same table. Both are kept; the second one is «параллельный» and leaves
 * the one-open-order-per-table index alone. `orders.late_of_id`: dishes came to
 * an order another computer had closed; they are in this new one.
 *
 * The same schema is used on the server and on the computers: there is one
 * backend.
 */
const TABLES: [name: string, pk: string, skip?: string[]][] = [
  ['app_settings', 'id'],
  ['audit_events', 'id'],
  ['cash_operations', 'id'],
  ['dining_tables', 'id'],
  ['dish_categories', 'id'],
  ['dish_ingredients', 'id'],
  ['dishes', 'id'],
  ['expense_items', 'id'],
  ['expenses', 'id'],
  ['halls', 'id'],
  ['ingredients', 'id'],
  ['login_events', 'id'],
  ['order_items', 'id'],
  ['order_prints', 'id'],
  // «Блокировка стола» is a heartbeat of a live screen, not data.
  ['orders', 'id', ['locked_by_id', 'locked_at']],
  ['payment_methods', 'id'],
  ['payments', 'id'],
  ['printers', 'id'],
  ['roles', 'id'],
  ['sessions', 'id'],
  ['shifts', 'id'],
  ['stock_movements', 'id'],
  ['stock_receipts', 'id'],
  ['sync_actions', 'id'],
  ['sync_marks', 'id'],
  ['sync_renames', 'id'],
  ['users', 'id'],
];

export class OfflineSync1796600000000 implements MigrationInterface {
  name = 'OfflineSync1796600000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // ───────────────────────── the change log ─────────────────────────
    await queryRunner.query(`CREATE SEQUENCE "sync_tx_id_seq"`);
    await queryRunner.query(`CREATE SEQUENCE "sync_commit_seq"`);
    await queryRunner.query(
      `CREATE TABLE "sync_tx" (
         "id" bigint PRIMARY KEY,
         "commit_seq" bigint,
         "request_key" varchar(64),
         "device_no" integer,
         "created_at" timestamptz NOT NULL DEFAULT now(),
         "origin_log" uuid,
         "origin_seq" bigint,
         "carries" jsonb
       )`,
    );
    // On a computer: `origin_*` — the action was done on another computer,
    // under this number of its log; `carries` — another computer's work was
    // merged here in one go, and this is that work as it was done.
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_sync_tx_commit" ON "sync_tx" ("commit_seq")`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_sync_tx_request" ON "sync_tx" ("request_key") WHERE "request_key" IS NOT NULL`,
    );
    await queryRunner.query(
      `CREATE TABLE "sync_log" (
         "id" bigserial PRIMARY KEY,
         "tx_id" bigint NOT NULL REFERENCES "sync_tx" ("id") ON DELETE CASCADE,
         "tbl" varchar(40) NOT NULL,
         "op" char(1) NOT NULL,
         "pk" varchar(40) NOT NULL,
         "old" jsonb,
         "new" jsonb
       )`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_sync_log_tx" ON "sync_log" ("tx_id")`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_sync_log_deleted" ON "sync_log" ("tbl", "pk") WHERE "op" = 'D'`,
    );

    await queryRunner.query(
      `CREATE TABLE "sync_state" (
         "id" integer PRIMARY KEY DEFAULT 1 CHECK ("id" = 1),
         "epoch" uuid NOT NULL DEFAULT gen_random_uuid(),
         "pruned_seq" bigint NOT NULL DEFAULT 0,
         "log_id" uuid NOT NULL DEFAULT gen_random_uuid(),
         "island_secret" varchar(80) NOT NULL DEFAULT gen_random_uuid()::text || gen_random_uuid()::text
       )`,
    );
    await queryRunner.query(`INSERT INTO "sync_state" DEFAULT VALUES`);
    await queryRunner.query(
      `CREATE TABLE "sync_marks" (
         "id" uuid PRIMARY KEY,
         "device_no" integer NOT NULL,
         "seq" bigint NOT NULL,
         "updated_at" timestamptz NOT NULL DEFAULT now()
       )`,
    );
    await queryRunner.query(
      `CREATE TABLE "sync_renames" (
         "id" varchar(80) PRIMARY KEY,
         "target" varchar(40) NOT NULL,
         "created_at" timestamptz NOT NULL DEFAULT now()
       )`,
    );
    await queryRunner.query(
      `CREATE TABLE "sync_actions" (
         "id" varchar(64) PRIMARY KEY,
         "device_no" integer NOT NULL,
         "created" jsonb NOT NULL,
         "created_at" timestamptz NOT NULL DEFAULT now()
       )`,
    );

    // The transaction's own number, taken at its first logged change. Kept in
    // a transaction-local setting: a savepoint rolled back takes both with it.
    await queryRunner.query(
      `CREATE FUNCTION "sync_current_tx"() RETURNS bigint LANGUAGE plpgsql AS $fn$
       DECLARE
         held text := current_setting('sync.tx', true);
         tx bigint;
       BEGIN
         IF held IS NOT NULL AND held <> '' THEN RETURN held::bigint; END IF;
         tx := nextval('sync_tx_id_seq');
         PERFORM set_config('sync.tx', tx::text, true);
         INSERT INTO sync_tx (id, request_key, device_no)
         VALUES (
           tx,
           NULLIF(current_setting('sync.request_key', true), ''),
           NULLIF(current_setting('sync.device_no', true), '')::int
         );
         RETURN tx;
       END $fn$`,
    );
    await queryRunner.query(
      `CREATE FUNCTION "sync_capture"() RETURNS trigger LANGUAGE plpgsql AS $fn$
       DECLARE
         skip text[] := COALESCE(TG_ARGV[1], '{}')::text[];
         o jsonb;
         n jsonb;
       BEGIN
         IF TG_OP <> 'INSERT' THEN o := to_jsonb(OLD) - skip; END IF;
         IF TG_OP <> 'DELETE' THEN n := to_jsonb(NEW) - skip; END IF;
         IF TG_OP = 'UPDATE' AND (o - 'updated_at') = (n - 'updated_at') THEN
           RETURN NULL;
         END IF;
         INSERT INTO sync_log (tx_id, tbl, op, pk, old, new)
         VALUES (
           sync_current_tx(), TG_TABLE_NAME, left(TG_OP, 1),
           COALESCE(n, o) ->> TG_ARGV[0], o, n
         );
         RETURN NULL;
       END $fn$`,
    );
    // Runs at COMMIT. The lock is held until the commit is visible, so the
    // numbers appear to readers strictly in order, without gaps to miss.
    // Nothing else is locked after it: it cannot take part in a deadlock.
    await queryRunner.query(
      `CREATE FUNCTION "sync_seal_tx"() RETURNS trigger LANGUAGE plpgsql AS $fn$
       BEGIN
         PERFORM pg_advisory_xact_lock(1112559444, 2);
         UPDATE sync_tx SET commit_seq = nextval('sync_commit_seq') WHERE id = NEW.id;
         RETURN NULL;
       END $fn$`,
    );
    await queryRunner.query(
      `CREATE CONSTRAINT TRIGGER "sync_seal" AFTER INSERT ON "sync_tx"
         DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "sync_seal_tx"()`,
    );
    // TRUNCATE skips row triggers: the copies cannot follow it row by row, so
    // a new epoch tells them to take a fresh copy.
    await queryRunner.query(
      `CREATE FUNCTION "sync_truncated"() RETURNS trigger LANGUAGE plpgsql AS $fn$
       BEGIN
         UPDATE sync_state SET epoch = gen_random_uuid();
         RETURN NULL;
       END $fn$`,
    );
    for (const [table, pk, skip = []] of TABLES) {
      await queryRunner.query(
        `CREATE TRIGGER "sync_capture" AFTER INSERT OR UPDATE OR DELETE ON "${table}"
           FOR EACH ROW EXECUTE FUNCTION "sync_capture"('${pk}', '{${skip.join(',')}}')`,
      );
      await queryRunner.query(
        `CREATE TRIGGER "sync_truncated" AFTER TRUNCATE ON "${table}"
           FOR EACH STATEMENT EXECUTE FUNCTION "sync_truncated"()`,
      );
    }

    // ─────────────────────── applying the changes ───────────────────────
    // Writes one row as it was logged; a null row deletes. Columns the log
    // does not carry (a newer schema, the table lock) keep their value.
    await queryRunner.query(
      `CREATE FUNCTION "sync_put"(p_table text, p_pk text, p_id text, p_row jsonb)
         RETURNS void LANGUAGE plpgsql AS $fn$
       DECLARE
         cols text;
         sets text;
       BEGIN
         IF p_row IS NULL THEN
           EXECUTE format('DELETE FROM %I WHERE %I = %L', p_table, p_pk, p_id);
           RETURN;
         END IF;
         SELECT string_agg(quote_ident(attname), ', ' ORDER BY attnum),
                string_agg(format('%I = excluded.%I', attname, attname), ', ' ORDER BY attnum)
                  FILTER (WHERE attname <> p_pk)
           INTO cols, sets
           FROM pg_attribute
          WHERE attrelid = format('public.%I', p_table)::regclass
            AND attnum > 0 AND NOT attisdropped AND attgenerated = ''
            AND p_row ? attname;
         EXECUTE format(
           'INSERT INTO %I (%s) SELECT %s FROM jsonb_populate_record(NULL::%I, $1)
            ON CONFLICT (%I) DO UPDATE SET %s',
           p_table, cols, cols, p_table, p_pk, sets
         ) USING p_row;
       END $fn$`,
    );
    // Takes back everything this computer wrote since its copy last equalled
    // the server: newest first, each row as it was before the change.
    await queryRunner.query(
      `CREATE FUNCTION "sync_undo_local"() RETURNS integer LANGUAGE plpgsql AS $fn$
       DECLARE
         r record;
         undone integer := 0;
       BEGIN
         FOR r IN SELECT tbl, pk, old FROM sync_log ORDER BY id DESC LOOP
           PERFORM sync_put(r.tbl, 'id', r.pk, r.old);
           undone := undone + 1;
         END LOOP;
         -- Both by hand: this runs with foreign-key triggers switched off.
         DELETE FROM sync_log;
         DELETE FROM sync_tx;
         RETURN undone;
       END $fn$`,
    );

    // ──────────────────── devices, batches, conflicts ────────────────────
    await queryRunner.query(
      `CREATE TABLE "sync_devices" (
         "no" integer PRIMARY KEY,
         "name" varchar(120) NOT NULL,
         "token_hash" varchar(64) NOT NULL,
         "platform" varchar(32),
         "app_version" varchar(32),
         "registered_by_id" integer CONSTRAINT "FK_99ba12ddcd26bbe1c8d4aec4ba9" REFERENCES "users" ("id") ON DELETE SET NULL,
         "created_at" timestamptz NOT NULL DEFAULT now(),
         "last_seen_at" timestamptz,
         "last_cursor" bigint,
         "last_merge_at" timestamptz,
         "revoked_at" timestamptz
       )`,
    );
    await queryRunner.query(
      `CREATE TABLE "sync_batch_parts" (
         "device_no" integer NOT NULL,
         "batch_id" uuid NOT NULL,
         "part" integer NOT NULL,
         "body" text NOT NULL,
         "created_at" timestamptz NOT NULL DEFAULT now(),
         PRIMARY KEY ("device_no", "batch_id", "part")
       )`,
    );
    await queryRunner.query(
      `CREATE TABLE "sync_conflicts" (
         "id" serial PRIMARY KEY,
         "kind" varchar(40) NOT NULL,
         "device_no" integer CONSTRAINT "FK_b29c76791bad5cae1b168559593" REFERENCES "sync_devices" ("no") ON DELETE SET NULL,
         "order_id" integer,
         "shift_id" integer,
         "details" jsonb NOT NULL DEFAULT '{}',
         "happened_at" timestamptz NOT NULL,
         "created_at" timestamptz NOT NULL DEFAULT now(),
         "resolved_at" timestamptz,
         "resolved_by_id" integer CONSTRAINT "FK_41192642654f303d88c0a996fdf" REFERENCES "users" ("id") ON DELETE SET NULL
       )`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_sync_conflicts_open" ON "sync_conflicts" ("created_at") WHERE "resolved_at" IS NULL`,
    );
    await queryRunner.query(
      `CREATE TABLE "sync_replica" (
         "id" integer PRIMARY KEY DEFAULT 1 CHECK ("id" = 1),
         "device_no" integer NOT NULL,
         "epoch" uuid NOT NULL,
         "cursor" bigint NOT NULL,
         "snapshot_at" timestamptz NOT NULL,
         "synced_at" timestamptz NOT NULL,
         "merged_seq" bigint NOT NULL DEFAULT 0,
         "island_secret" varchar(80) NOT NULL,
         "leader_log" uuid,
         "leader_seq" bigint NOT NULL DEFAULT 0
       )`,
    );

    // ─────────────────── two open orders at one table ───────────────────
    await queryRunner.query(
      `ALTER TABLE "orders" ADD "parallel" boolean NOT NULL DEFAULT false, ADD "late_of_id" integer`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_orders_late_of" ON "orders" ("late_of_id") WHERE "late_of_id" IS NOT NULL`,
    );
    await queryRunner.query(`DROP INDEX "uq_orders_open_table"`);
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_orders_open_table" ON "orders" ("table_id")
         WHERE "status" = 'OPEN' AND "table_id" IS NOT NULL AND NOT "parallel"`,
    );
    // A parallel order is an open order at a taken table and nothing else:
    // closed or moved by a person, it becomes an ordinary one. A merge says
    // itself what the row is (`sync.device_no` is set there).
    await queryRunner.query(
      `CREATE FUNCTION "orders_parallel_reset"() RETURNS trigger LANGUAGE plpgsql AS $fn$
       BEGIN
         IF NEW.status <> 'OPEN' OR NEW.table_id IS NULL THEN
           NEW.parallel := false;
         ELSIF NEW.table_id IS DISTINCT FROM OLD.table_id
               AND COALESCE(current_setting('sync.device_no', true), '') = '' THEN
           NEW.parallel := false;
         END IF;
         RETURN NEW;
       END $fn$`,
    );
    await queryRunner.query(
      `CREATE TRIGGER "orders_parallel_reset" BEFORE UPDATE ON "orders"
         FOR EACH ROW WHEN (NEW.parallel) EXECUTE FUNCTION "orders_parallel_reset"()`,
    );
    // The main order left the table: the oldest parallel one takes its place,
    // so the index keeps refusing a third order there. The name matters:
    // triggers run in the order of their names, and the log (`sync_capture`)
    // has to hold the leaving order before the one that takes its place —
    // written the other way round, the copies would have two at the table.
    await queryRunner.query(
      `CREATE FUNCTION "orders_parallel_promote"() RETURNS trigger LANGUAGE plpgsql AS $fn$
       BEGIN
         UPDATE orders SET parallel = false
          WHERE id = (SELECT min(id) FROM orders
                       WHERE table_id = OLD.table_id AND status = 'OPEN' AND parallel)
            AND NOT EXISTS (SELECT 1 FROM orders
                             WHERE table_id = OLD.table_id AND status = 'OPEN' AND NOT parallel);
         RETURN NULL;
       END $fn$`,
    );
    await queryRunner.query(
      `CREATE TRIGGER "table_promote_parallel" AFTER UPDATE ON "orders"
         FOR EACH ROW
         WHEN (OLD.status = 'OPEN' AND OLD.table_id IS NOT NULL AND NOT OLD.parallel
               AND (NEW.status <> 'OPEN' OR NEW.table_id IS DISTINCT FROM OLD.table_id))
         EXECUTE FUNCTION "orders_parallel_promote"()`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP TRIGGER "table_promote_parallel" ON "orders"`,
    );
    await queryRunner.query(`DROP FUNCTION "orders_parallel_promote"()`);
    await queryRunner.query(`DROP TRIGGER "orders_parallel_reset" ON "orders"`);
    await queryRunner.query(`DROP FUNCTION "orders_parallel_reset"()`);
    await queryRunner.query(`DROP INDEX "uq_orders_open_table"`);
    // The old index cannot hold two open orders at one table: the parallel
    // ones leave the table (they stay open, as «Зал» orders).
    await queryRunner.query(
      `UPDATE "orders" SET "type" = 'HALL', "table_id" = NULL WHERE "parallel" AND "status" = 'OPEN'`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_orders_open_table" ON "orders" ("table_id")
         WHERE "status" = 'OPEN' AND "table_id" IS NOT NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "orders" DROP COLUMN "parallel", DROP COLUMN "late_of_id"`,
    );
    for (const [table] of TABLES) {
      await queryRunner.query(`DROP TRIGGER "sync_truncated" ON "${table}"`);
      await queryRunner.query(`DROP TRIGGER "sync_capture" ON "${table}"`);
    }
    for (const table of [
      'sync_replica',
      'sync_conflicts',
      'sync_batch_parts',
      'sync_devices',
      'sync_log',
      'sync_tx',
      'sync_actions',
      'sync_renames',
      'sync_marks',
      'sync_state',
    ]) {
      await queryRunner.query(`DROP TABLE "${table}"`);
    }
    for (const fn of [
      'sync_undo_local()',
      'sync_put(text, text, text, jsonb)',
      'sync_truncated()',
      'sync_seal_tx()',
      'sync_capture()',
      'sync_current_tx()',
    ]) {
      await queryRunner.query(`DROP FUNCTION ${fn}`);
    }
    await queryRunner.query(`DROP SEQUENCE "sync_commit_seq"`);
    await queryRunner.query(`DROP SEQUENCE "sync_tx_id_seq"`);
  }
}
