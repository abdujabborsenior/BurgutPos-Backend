import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The role editor now has the 27 permissions of the reference POS.
 *
 *  • Every stored role is translated to the new keys so nobody loses what
 *    they could do: «Управление меню» / «Столы и залы» → «Администрирование»,
 *    «Управление сменой» → «Смены» + «Финансы», «Перенос» → «Сменить стол» +
 *    «Сменить тип заказа», POS access keeps printing the bill and peeking at
 *    other orders («Печать чека», «Просмотр заказа»).
 *  • Orders get the «блокировка стола» columns.
 *  • New table `audit_events` — «Журнал событий».
 *
 * The mapping is spelled out here (not imported) so the migration keeps
 * meaning exactly this even after the catalog changes again.
 */
const UP_MAP: Record<string, string[]> = {
  'dashboard.view': ['dashboard.view'],
  'pos.access': ['pos.access', 'orders.print', 'orders.preview'],
  'orders.create': ['orders.create', 'orders.edit'],
  'orders.serve': ['waiter.earnings'],
  'orders.manage_all': ['orders.manage_all', 'tables.unlock'],
  'orders.cancel_items': ['orders.cancel_items'],
  'orders.cancel': ['orders.cancel'],
  'orders.transfer': ['orders.transfer', 'orders.change_type'],
  'orders.discount': ['orders.discount'],
  'orders.pay': ['orders.pay'],
  'orders.reopen': ['orders.reopen'],
  'shifts.view': [],
  'shifts.manage': ['shifts.manage', 'finance.manage'],
  'menu.view': [],
  'menu.manage': ['admin.manage'],
  'stock.view': ['stock.manage'],
  'stock.manage': ['stock.manage'],
  'reports.view': ['reports.view'],
  'team.view': ['audit.view'],
  'team.manage': [
    'admin.manage',
    'roles.manage',
    'audit.view',
    'management.access',
  ],
  'halls.manage': ['admin.manage'],
  'settings.manage': ['settings.manage'],
};

const NEW_ORDER = [
  'pos.access',
  'orders.create',
  'orders.manage_all',
  'orders.preview',
  'tables.unlock',
  'orders.transfer',
  'orders.cancel',
  'orders.change_type',
  'orders.print',
  'orders.pay',
  'orders.reopen',
  'orders.discount',
  'orders.cancel_items',
  'orders.edit',
  'admin.manage',
  'dashboard.view',
  'reports.view',
  'shifts.manage',
  'audit.view',
  'settings.manage',
  'finance.manage',
  'stock.manage',
  'roles.manage',
  'management.access',
  'waiter.earnings',
  'stock.quantities',
  'dashboard.only',
];

/** Best-effort way back for `down` (the old catalog was coarser). */
const DOWN_MAP: Record<string, string[]> = {
  'pos.access': ['pos.access'],
  'orders.create': ['orders.create', 'orders.serve'],
  'orders.edit': ['orders.create'],
  'orders.manage_all': ['orders.manage_all'],
  'orders.cancel_items': ['orders.cancel_items'],
  'orders.cancel': ['orders.cancel'],
  'orders.transfer': ['orders.transfer'],
  'orders.change_type': ['orders.transfer'],
  'orders.discount': ['orders.discount'],
  'orders.pay': ['orders.pay'],
  'orders.reopen': ['orders.reopen'],
  'admin.manage': [
    'menu.view',
    'menu.manage',
    'halls.manage',
    'team.view',
    'team.manage',
  ],
  'dashboard.view': ['dashboard.view'],
  'dashboard.only': ['dashboard.view'],
  'reports.view': ['reports.view'],
  'shifts.manage': ['shifts.view', 'shifts.manage'],
  'finance.manage': ['shifts.view', 'shifts.manage'],
  'audit.view': ['team.view'],
  'roles.manage': ['team.view', 'team.manage'],
  'settings.manage': ['settings.manage'],
  'stock.manage': ['stock.view', 'stock.manage'],
  'stock.quantities': ['stock.view', 'stock.manage'],
};

/** Every order action — each implies «Столы» (pos.access). */
const ORDER_ACTIONS = NEW_ORDER.slice(1, 14);

function translate(old: string[]): string[] {
  const result = new Set<string>();
  for (const key of old) for (const next of UP_MAP[key] ?? []) result.add(next);
  if (ORDER_ACTIONS.some((key) => result.has(key))) result.add('pos.access');
  return NEW_ORDER.filter((key) => result.has(key));
}

export class PermissionsCatalogV21795900000000 implements MigrationInterface {
  name = 'PermissionsCatalogV21795900000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const roles = (await queryRunner.query(
      `SELECT id, permissions FROM roles`,
    )) as { id: number; permissions: string[] }[];
    for (const role of roles) {
      // Already on the new catalog (e.g. created by a newer seed) — keep it.
      if (role.permissions.every((key) => NEW_ORDER.includes(key))) continue;
      await queryRunner.query(
        `UPDATE roles SET permissions = $1 WHERE id = $2`,
        [translate(role.permissions), role.id],
      );
    }

    await queryRunner.query(
      `ALTER TABLE "orders" ADD "locked_by_id" integer, ADD "locked_at" TIMESTAMP WITH TIME ZONE`,
    );
    await queryRunner.query(
      `ALTER TABLE "orders" ADD CONSTRAINT "FK_57bdeee188a1351083f19ddc4f3" FOREIGN KEY ("locked_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );

    await queryRunner.query(
      `CREATE TABLE "audit_events" (
         "id" SERIAL NOT NULL,
         "actor_id" integer,
         "actor_name" character varying(128) NOT NULL,
         "action" character varying(48) NOT NULL,
         "entity_type" character varying(32),
         "entity_id" integer,
         "summary" character varying(1000) NOT NULL,
         "details" jsonb,
         "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
         CONSTRAINT "PK_910f64d901a5c3e9878f0d4a407" PRIMARY KEY ("id")
       )`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_audit_events_created" ON "audit_events" ("created_at")`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_audit_events_actor" ON "audit_events" ("actor_id")`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_audit_events_action" ON "audit_events" ("action")`,
    );
    await queryRunner.query(
      `ALTER TABLE "audit_events" ADD CONSTRAINT "FK_04c7c044146c6632491a370fc04" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "audit_events"`);
    await queryRunner.query(
      `ALTER TABLE "orders" DROP CONSTRAINT "FK_57bdeee188a1351083f19ddc4f3"`,
    );
    await queryRunner.query(
      `ALTER TABLE "orders" DROP COLUMN "locked_at", DROP COLUMN "locked_by_id"`,
    );
    const roles = (await queryRunner.query(
      `SELECT id, permissions FROM roles`,
    )) as { id: number; permissions: string[] }[];
    for (const role of roles) {
      const result = new Set<string>();
      for (const key of role.permissions)
        for (const old of DOWN_MAP[key] ?? []) result.add(old);
      await queryRunner.query(
        `UPDATE roles SET permissions = $1 WHERE id = $2`,
        [[...result], role.id],
      );
    }
  }
}
