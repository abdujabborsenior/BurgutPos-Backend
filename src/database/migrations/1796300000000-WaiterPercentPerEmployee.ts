import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The waiter's share becomes personal: every employee carries their own
 * `users.waiter_percent` (6 % by default, changed by the superadmin only),
 * and paying an order snapshots the percent of THAT order's waiter.
 *
 * Existing employees inherit the restaurant-wide percent they were paid at
 * until now, so nobody's earnings change on deploy. The global setting is
 * dropped afterwards: two sources for one figure is how they drift apart.
 */
export class WaiterPercentPerEmployee1796300000000 implements MigrationInterface {
  name = 'WaiterPercentPerEmployee1796300000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "users" ADD "waiter_percent" numeric(5,2) NOT NULL DEFAULT '6'`,
    );
    await queryRunner.query(
      `ALTER TABLE "users" ADD CONSTRAINT "chk_users_waiter_percent" CHECK ("waiter_percent" >= 0 AND "waiter_percent" <= 100)`,
    );
    await queryRunner.query(
      `UPDATE "users" u SET "waiter_percent" = s."waiter_commission_percent"
         FROM "app_settings" s
        WHERE NOT u."is_superadmin"`,
    );
    await queryRunner.query(
      `ALTER TABLE "app_settings" DROP COLUMN "waiter_commission_percent"`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "app_settings" ADD "waiter_commission_percent" numeric(5,2) NOT NULL DEFAULT '0'`,
    );
    // Back to one rate for everybody: the one most employees have.
    await queryRunner.query(
      `UPDATE "app_settings" SET "waiter_commission_percent" = COALESCE(
         (SELECT "waiter_percent" FROM "users" WHERE NOT "is_superadmin"
           GROUP BY "waiter_percent" ORDER BY COUNT(*) DESC, "waiter_percent" DESC LIMIT 1),
         6)`,
    );
    await queryRunner.query(
      `ALTER TABLE "users" DROP CONSTRAINT "chk_users_waiter_percent"`,
    );
    await queryRunner.query(`ALTER TABLE "users" DROP COLUMN "waiter_percent"`);
  }
}
