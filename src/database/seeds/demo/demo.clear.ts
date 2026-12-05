/**
 * Removes the demo data and everything created while testing with it:
 * orders, payments, shifts, cash operations, menu, stock, halls and tables,
 * printers, payment methods, staff (the superadmin stays), roles, settings,
 * the sign-in history and «Журнал событий». Dish pictures and the logo are
 * deleted from the storage too.
 *
 * Afterwards the system is exactly a fresh installation: default roles
 * (Администратор, Кассир, Официант), default payment methods, default
 * settings and the superadmin from .env.
 *
 *   npm run demo:clear              — only shows what would be removed
 *   npm run demo:clear -- --yes     — removes it
 *   npm run demo:clear:prod -- --yes   (on the server, after `npm run build`)
 */
import 'dotenv/config';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DataSource } from 'typeorm';
import { AppModule } from '../../../app.module';
import { ImageStorageService } from '../../../modules/media/image-storage.service';
import { SeedService } from '../../../modules/seed/seed.service';

const logger = new Logger('DemoClear');
const say = (message: string) => process.stdout.write(`[demo] ${message}\n`);

/** Everything the restaurant works with — wiped in one statement. */
const TABLES = [
  'table_drafts',
  'expenses',
  'audit_events',
  'login_events',
  'order_prints',
  'payments',
  'order_items',
  'orders',
  'order_counters',
  'cash_operations',
  'shifts',
  'stock_movements',
  'stock_receipts',
  'dish_ingredients',
  'dishes',
  'dish_categories',
  'ingredients',
  'dining_tables',
  'halls',
  'printers',
  'payment_methods',
];

async function run(): Promise<void> {
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn'],
  });
  try {
    const db = app.get(DataSource);
    const [counts] = await db.query<Record<string, number>[]>(
      `SELECT (SELECT COUNT(*) FROM orders)::int AS "заказов",
              (SELECT COUNT(*) FROM shifts)::int AS "смен",
              (SELECT COUNT(*) FROM dishes)::int AS "блюд",
              (SELECT COUNT(*) FROM ingredients)::int AS "ингредиентов",
              (SELECT COUNT(*) FROM halls)::int AS "залов",
              (SELECT COUNT(*) FROM dining_tables)::int AS "столов",
              (SELECT COUNT(*) FROM users WHERE NOT is_superadmin)::int AS "сотрудников",
              (SELECT COUNT(*) FROM roles)::int AS "ролей",
              (SELECT COUNT(*) FROM audit_events)::int AS "событий журнала"`,
    );
    const summary = Object.entries(counts)
      .map(([label, count]) => `${label}: ${count}`)
      .join(', ');

    if (!process.argv.includes('--yes')) {
      say(`Будет удалено — ${summary}.`);
      say(
        'Суперадмин из .env останется, роли, способы оплаты и настройки вернутся к заводским.',
      );
      say('Чтобы удалить, запустите ещё раз с флагом --yes.');
      return;
    }

    const images = (
      await db.query<{ url: string }[]>(
        `SELECT image_url AS url FROM dishes WHERE image_url IS NOT NULL
         UNION ALL
         SELECT logo_url FROM app_settings WHERE logo_url IS NOT NULL`,
      )
    ).map((row) => row.url);

    await db.transaction(async (manager) => {
      await manager.query(`TRUNCATE ${TABLES.join(', ')} RESTART IDENTITY`);
      // Sessions and sign-ins of the removed staff go with them (cascade).
      await manager.query(`DELETE FROM users WHERE NOT is_superadmin`);
      await manager.query(`UPDATE users SET role_id = NULL`);
      await manager.query(`DELETE FROM roles`);
      await manager.query(`DELETE FROM app_settings`);
      for (const table of ['users', 'roles']) {
        await manager.query(
          `SELECT setval(pg_get_serial_sequence($1, 'id'), COALESCE((SELECT MAX(id) FROM ${table}), 0) + 1, false)`,
          [table],
        );
      }
    });

    const storage = app.get(ImageStorageService);
    for (const url of images) {
      await storage
        .remove(url)
        .catch((error: unknown) =>
          logger.warn(
            `Не удалось удалить файл ${url}: ${error instanceof Error ? error.message : String(error)}`,
          ),
        );
    }

    // Back to a fresh installation: settings row, default roles and payment
    // methods, the superadmin synchronised with .env.
    await app.get(SeedService).onApplicationBootstrap();
    say(`Демо-данные удалены — ${summary}.`);
    say(
      'Система как после установки: роли, способы оплаты и настройки по умолчанию.',
    );
  } finally {
    await app.close();
  }
}

run().catch((error: unknown) => {
  logger.error(
    error instanceof Error ? (error.stack ?? error.message) : String(error),
  );
  process.exitCode = 1;
});
