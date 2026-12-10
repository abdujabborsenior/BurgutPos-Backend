import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Staff pay: every employee gets pay terms (daily / every N days / monthly
 * and the fixed pay for one such period), and «Расходы» get the payout
 * itself — a SALARY expense for a period of days, which closes the meals the
 * employee ate up to the end of it (`expenses.settled_by_id`).
 *
 * Existing employees start the ledger today (`pay_since`): their earlier
 * meals were settled by hand, before this ledger existed, and are never
 * collected again.
 */
export class StaffPay1796500000000 implements MigrationInterface {
  name = 'StaffPay1796500000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Added in place: no table rewrite. Postgres cannot read the new value
    // until this transaction commits — the checks below compare it as text.
    await queryRunner.query(
      `ALTER TYPE "public"."expense_kind" ADD VALUE IF NOT EXISTS 'SALARY'`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."pay_schedule" AS ENUM('DAILY', 'DAYS', 'MONTHLY')`,
    );
    await queryRunner.query(
      `ALTER TABLE "users"
         ADD "pay_schedule" "public"."pay_schedule" NOT NULL DEFAULT 'DAILY',
         ADD "pay_period_days" integer,
         ADD "pay_rate" numeric(14,2) NOT NULL DEFAULT '0',
         ADD "pay_since" date NOT NULL DEFAULT ('now'::text)::date`,
    );
    // «Today» of the venue, not of the database server.
    await queryRunner.query(
      `UPDATE "users" SET "pay_since" = (now() AT TIME ZONE $1)::date`,
      [process.env.APP_TIMEZONE || 'Asia/Tashkent'],
    );
    await queryRunner.query(
      `ALTER TABLE "users" ADD CONSTRAINT "chk_users_pay_rate" CHECK ("pay_rate" >= 0)`,
    );
    await queryRunner.query(
      `ALTER TABLE "users" ADD CONSTRAINT "chk_users_pay_period" CHECK (("pay_schedule" = 'DAYS') = ("pay_period_days" IS NOT NULL)
   AND ("pay_period_days" IS NULL OR "pay_period_days" BETWEEN 2 AND 90))`,
    );

    await queryRunner.query(
      `ALTER TABLE "expenses"
         ADD "period_from" date,
         ADD "period_to" date,
         ADD "settled_by_id" integer`,
    );
    await queryRunner.query(
      `ALTER TABLE "expenses" DROP CONSTRAINT "chk_expenses_amount"`,
    );
    await queryRunner.query(
      `ALTER TABLE "expenses" ADD CONSTRAINT "chk_expenses_amount" CHECK ("amount" > 0 OR (("is_goods" OR "kind"::text = 'SALARY') AND "amount" >= 0))`,
    );
    await queryRunner.query(
      `ALTER TABLE "expenses" DROP CONSTRAINT "chk_expenses_kind"`,
    );
    await queryRunner.query(
      `ALTER TABLE "expenses" ADD CONSTRAINT "chk_expenses_kind" CHECK (("kind" = 'COMPANY' AND "employee_id" IS NOT NULL AND "order_id" IS NULL AND "settled_by_id" IS NULL
     AND (("is_goods" AND "method_id" IS NULL)
          OR (NOT "is_goods" AND "method_id" IS NOT NULL)))
   OR ("kind" = 'STAFF' AND NOT "is_goods" AND "method_id" IS NULL AND "employee_id" IS NOT NULL AND "order_id" IS NOT NULL
       AND "period_from" IS NULL)
   OR ("kind" = 'OWNER' AND NOT "is_goods" AND "method_id" IS NOT NULL AND "order_id" IS NOT NULL
       AND "period_from" IS NULL AND "settled_by_id" IS NULL)
   OR ("kind"::text = 'SALARY' AND NOT "is_goods" AND "method_id" IS NOT NULL AND "employee_id" IS NOT NULL
       AND "order_id" IS NULL AND "period_from" IS NOT NULL AND "settled_by_id" IS NULL))`,
    );
    await queryRunner.query(
      `ALTER TABLE "expenses" ADD CONSTRAINT "chk_expenses_period" CHECK (("period_from" IS NULL) = ("period_to" IS NULL) AND ("period_from" IS NULL OR "period_from" <= "period_to"))`,
    );
    await queryRunner.query(
      `ALTER TABLE "expenses" ADD CONSTRAINT "FK_d4438b0a12fc531d53f4c2b2f4d" FOREIGN KEY ("settled_by_id") REFERENCES "expenses"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_expenses_settled_by" ON "expenses" ("settled_by_id")`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_expenses_open_meals" ON "expenses" ("employee_id", "created_at") WHERE "kind" = 'STAFF' AND "settled_by_id" IS NULL AND "cancelled_at" IS NULL`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const [salary] = (await queryRunner.query(
      `SELECT COUNT(*)::int AS count FROM "expenses" WHERE "kind"::text = 'SALARY'`,
    )) as { count: number }[];
    if (salary.count > 0) {
      throw new Error(
        `Cannot revert StaffPay: ${salary.count} salary payout(s) exist — they would be lost`,
      );
    }
    await queryRunner.query(`DROP INDEX "public"."ix_expenses_open_meals"`);
    await queryRunner.query(`DROP INDEX "public"."ix_expenses_settled_by"`);
    await queryRunner.query(
      `ALTER TABLE "expenses" DROP CONSTRAINT "FK_d4438b0a12fc531d53f4c2b2f4d"`,
    );
    await queryRunner.query(
      `ALTER TABLE "expenses" DROP CONSTRAINT "chk_expenses_period"`,
    );
    await queryRunner.query(
      `ALTER TABLE "expenses" DROP CONSTRAINT "chk_expenses_kind"`,
    );
    await queryRunner.query(
      `ALTER TABLE "expenses" DROP CONSTRAINT "chk_expenses_amount"`,
    );
    await queryRunner.query(
      `ALTER TABLE "expenses" DROP COLUMN "settled_by_id", DROP COLUMN "period_to", DROP COLUMN "period_from"`,
    );
    // An enum value cannot be dropped: the type is rebuilt without it.
    await queryRunner.query(`DROP INDEX "public"."ix_expenses_kind_created"`);
    await queryRunner.query(
      `ALTER TYPE "public"."expense_kind" RENAME TO "expense_kind_old"`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."expense_kind" AS ENUM('COMPANY', 'STAFF', 'OWNER')`,
    );
    await queryRunner.query(
      `ALTER TABLE "expenses" ALTER COLUMN "kind" TYPE "public"."expense_kind" USING "kind"::"text"::"public"."expense_kind"`,
    );
    await queryRunner.query(`DROP TYPE "public"."expense_kind_old"`);
    await queryRunner.query(
      `CREATE INDEX "ix_expenses_kind_created" ON "expenses" ("kind", "created_at")`,
    );
    await queryRunner.query(
      `ALTER TABLE "expenses" ADD CONSTRAINT "chk_expenses_amount" CHECK ("amount" > 0 OR ("is_goods" AND "amount" >= 0))`,
    );
    await queryRunner.query(
      `ALTER TABLE "expenses" ADD CONSTRAINT "chk_expenses_kind" CHECK (("kind" = 'COMPANY' AND "employee_id" IS NOT NULL AND "order_id" IS NULL
     AND (("is_goods" AND "method_id" IS NULL) OR (NOT "is_goods" AND "method_id" IS NOT NULL)))
   OR ("kind" = 'STAFF' AND NOT "is_goods" AND "method_id" IS NULL AND "employee_id" IS NOT NULL AND "order_id" IS NOT NULL)
   OR ("kind" = 'OWNER' AND NOT "is_goods" AND "method_id" IS NOT NULL AND "order_id" IS NOT NULL))`,
    );
    await queryRunner.query(
      `ALTER TABLE "users" DROP CONSTRAINT "chk_users_pay_period"`,
    );
    await queryRunner.query(
      `ALTER TABLE "users" DROP CONSTRAINT "chk_users_pay_rate"`,
    );
    await queryRunner.query(
      `ALTER TABLE "users" DROP COLUMN "pay_since", DROP COLUMN "pay_rate", DROP COLUMN "pay_period_days", DROP COLUMN "pay_schedule"`,
    );
    await queryRunner.query(`DROP TYPE "public"."pay_schedule"`);
  }
}
