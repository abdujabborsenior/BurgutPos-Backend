import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * «Расходы» (the POS tab next to Столы / С собой / Доставка / Зал):
 *  - `expenses` — расход компании (money out, cash or card), расход
 *    сотрудника (an employee's meal) and расход шефа (the boss's meal);
 *  - order status `EXPENSE` — an employee's meal closed without payment:
 *    not revenue, its stock stays taken.
 *
 * `ADD VALUE` runs inside the migration's transaction (PostgreSQL 12+); the
 * new value is not used here, which is the only restriction.
 */
export class Expenses1796100000000 implements MigrationInterface {
  name = 'Expenses1796100000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TYPE "public"."order_status" ADD VALUE IF NOT EXISTS 'EXPENSE'`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."expense_kind" AS ENUM('COMPANY', 'STAFF', 'OWNER')`,
    );
    await queryRunner.query(
      `CREATE TABLE "expenses" ("id" SERIAL NOT NULL, "kind" "public"."expense_kind" NOT NULL, "shift_id" integer NOT NULL, "amount" numeric(14,2) NOT NULL DEFAULT '0', "method_id" integer, "employee_id" integer, "order_id" integer, "comment" character varying(500), "created_by_id" integer NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "cancelled_at" TIMESTAMP WITH TIME ZONE, "cancelled_by_id" integer, "cancel_reason" character varying(500), CONSTRAINT "chk_expenses_cancel" CHECK (("cancelled_at" IS NULL) = ("cancelled_by_id" IS NULL)), CONSTRAINT "chk_expenses_kind" CHECK (("kind" = 'COMPANY' AND "method_id" IS NOT NULL AND "employee_id" IS NOT NULL AND "order_id" IS NULL)
   OR ("kind" = 'STAFF' AND "method_id" IS NULL AND "employee_id" IS NOT NULL AND "order_id" IS NOT NULL)
   OR ("kind" = 'OWNER' AND "method_id" IS NOT NULL AND "order_id" IS NOT NULL)), CONSTRAINT "chk_expenses_amount" CHECK ("amount" > 0), CONSTRAINT "PK_94c3ceb17e3140abc9282c20610" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_expenses_shift" ON "expenses" ("shift_id") `,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_expenses_employee" ON "expenses" ("employee_id") `,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_expenses_order" ON "expenses" ("order_id") WHERE "order_id" IS NOT NULL`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_expenses_kind_created" ON "expenses" ("kind", "created_at") `,
    );
    await queryRunner.query(
      `ALTER TABLE "expenses" ADD CONSTRAINT "FK_b8220647a9e8ba971320a94d49a" FOREIGN KEY ("shift_id") REFERENCES "shifts"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "expenses" ADD CONSTRAINT "FK_3340852d084f35b8903e1189802" FOREIGN KEY ("method_id") REFERENCES "payment_methods"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "expenses" ADD CONSTRAINT "FK_2f4f5d1c1e4243899954c63b391" FOREIGN KEY ("employee_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "expenses" ADD CONSTRAINT "FK_a46cd290f79a57f75e4859366cf" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "expenses" ADD CONSTRAINT "FK_cb8a9ecdb628ea1befdbaf6e078" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "expenses" ADD CONSTRAINT "FK_e5fc04564c916f50005f295d76a" FOREIGN KEY ("cancelled_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const [{ count }] = (await queryRunner.query(
      `SELECT COUNT(*)::int AS count FROM "orders" WHERE "status" = 'EXPENSE'`,
    )) as { count: number }[];
    if (count > 0) {
      // PostgreSQL cannot drop an enum value that rows still hold, and
      // silently turning staff meals into something else would rewrite history.
      throw new Error(
        `Нельзя откатить: ${count} заказ(ов) со статусом EXPENSE («Расход сотрудника»)`,
      );
    }
    await queryRunner.query(`DROP TABLE "expenses"`);
    await queryRunner.query(`DROP TYPE "public"."expense_kind"`);

    // Rebuild order_status without EXPENSE; the indexes that compare the
    // column with a constant of the type have to be recreated around it.
    await queryRunner.query(`DROP INDEX "public"."ix_orders_status_type"`);
    await queryRunner.query(`DROP INDEX "public"."uq_orders_open_table"`);
    await queryRunner.query(
      `ALTER TYPE "public"."order_status" RENAME TO "order_status_old"`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."order_status" AS ENUM('OPEN', 'PAID', 'CANCELLED', 'MERGED')`,
    );
    await queryRunner.query(
      `ALTER TABLE "orders" ALTER COLUMN "status" DROP DEFAULT`,
    );
    await queryRunner.query(
      `ALTER TABLE "orders" ALTER COLUMN "status" TYPE "public"."order_status" USING "status"::"text"::"public"."order_status"`,
    );
    await queryRunner.query(
      `ALTER TABLE "orders" ALTER COLUMN "status" SET DEFAULT 'OPEN'`,
    );
    await queryRunner.query(`DROP TYPE "public"."order_status_old"`);
    await queryRunner.query(
      `CREATE INDEX "ix_orders_status_type" ON "orders" ("status", "type") `,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_orders_open_table" ON "orders" ("table_id") WHERE "status" = 'OPEN' AND "table_id" IS NOT NULL`,
    );
  }
}
