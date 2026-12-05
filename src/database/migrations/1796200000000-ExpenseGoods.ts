import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * «Расход компании» товаром: besides money, an employee may take goods from
 * the stock (ingredients, goods of the menu kept on stock).
 *  - `expenses.is_goods` and `expense_items` (what, from where, how much,
 *    at what cost);
 *  - stock movement types EXPENSE / EXPENSE_RETURN, so the stock history
 *    names them instead of passing them off as write-offs.
 */
export class ExpenseGoods1796200000000 implements MigrationInterface {
  name = 'ExpenseGoods1796200000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TYPE "public"."stock_movement_type" ADD VALUE IF NOT EXISTS 'EXPENSE'`,
    );
    await queryRunner.query(
      `ALTER TYPE "public"."stock_movement_type" ADD VALUE IF NOT EXISTS 'EXPENSE_RETURN'`,
    );
    await queryRunner.query(
      `ALTER TABLE "expenses" ADD "is_goods" boolean NOT NULL DEFAULT false`,
    );
    await queryRunner.query(
      `ALTER TABLE "expenses" DROP CONSTRAINT "chk_expenses_amount"`,
    );
    await queryRunner.query(
      `ALTER TABLE "expenses" ADD CONSTRAINT "chk_expenses_amount" CHECK ("amount" > 0 OR ("is_goods" AND "amount" >= 0))`,
    );
    await queryRunner.query(
      `ALTER TABLE "expenses" DROP CONSTRAINT "chk_expenses_kind"`,
    );
    await queryRunner.query(
      `ALTER TABLE "expenses" ADD CONSTRAINT "chk_expenses_kind" CHECK (("kind" = 'COMPANY' AND "employee_id" IS NOT NULL AND "order_id" IS NULL
     AND (("is_goods" AND "method_id" IS NULL) OR (NOT "is_goods" AND "method_id" IS NOT NULL)))
   OR ("kind" = 'STAFF' AND NOT "is_goods" AND "method_id" IS NULL AND "employee_id" IS NOT NULL AND "order_id" IS NOT NULL)
   OR ("kind" = 'OWNER' AND NOT "is_goods" AND "method_id" IS NOT NULL AND "order_id" IS NOT NULL))`,
    );
    await queryRunner.query(
      `CREATE TABLE "expense_items" ("id" SERIAL NOT NULL, "expense_id" integer NOT NULL, "item_type" "public"."stock_item_type" NOT NULL, "dish_id" integer, "ingredient_id" integer, "location" "public"."stock_location", "name" character varying(150) NOT NULL, "unit" character varying(10) NOT NULL, "quantity" numeric(14,3) NOT NULL DEFAULT '0', "unit_cost" numeric(14,2) NOT NULL DEFAULT '0', "total" numeric(14,2) NOT NULL DEFAULT '0', CONSTRAINT "chk_expense_items_item" CHECK (("item_type" = 'DISH' AND "dish_id" IS NOT NULL AND "ingredient_id" IS NULL AND "location" IS NOT NULL)
   OR ("item_type" = 'INGREDIENT' AND "ingredient_id" IS NOT NULL AND "dish_id" IS NULL AND "location" IS NULL)), CONSTRAINT "chk_expense_items_quantity" CHECK ("quantity" > 0), CONSTRAINT "PK_6fd381fa4fa54678572a7aa534d" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_expense_items_expense" ON "expense_items" ("expense_id") `,
    );
    await queryRunner.query(
      `ALTER TABLE "expense_items" ADD CONSTRAINT "FK_0ce51d6048f5679b3c53194ba06" FOREIGN KEY ("expense_id") REFERENCES "expenses"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "expense_items" ADD CONSTRAINT "FK_27fdec59c48402e3f897e03c858" FOREIGN KEY ("dish_id") REFERENCES "dishes"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "expense_items" ADD CONSTRAINT "FK_8b33ec0720c0e8066c307ff1414" FOREIGN KEY ("ingredient_id") REFERENCES "ingredients"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const [{ count }] = (await queryRunner.query(
      `SELECT (SELECT COUNT(*) FROM "expenses" WHERE "is_goods")
            + (SELECT COUNT(*) FROM "stock_movements" WHERE "type" IN ('EXPENSE', 'EXPENSE_RETURN')) AS count`,
    )) as { count: string }[];
    if (Number(count) > 0) {
      // Dropping them would silently rewrite the stock and the expenses.
      throw new Error(
        `Нельзя откатить: есть расходы товаром или их движения склада (${count})`,
      );
    }
    await queryRunner.query(`DROP TABLE "expense_items"`);
    await queryRunner.query(
      `ALTER TABLE "expenses" DROP CONSTRAINT "chk_expenses_kind"`,
    );
    await queryRunner.query(
      `ALTER TABLE "expenses" ADD CONSTRAINT "chk_expenses_kind" CHECK (("kind" = 'COMPANY' AND "method_id" IS NOT NULL AND "employee_id" IS NOT NULL AND "order_id" IS NULL)
   OR ("kind" = 'STAFF' AND "method_id" IS NULL AND "employee_id" IS NOT NULL AND "order_id" IS NOT NULL)
   OR ("kind" = 'OWNER' AND "method_id" IS NOT NULL AND "order_id" IS NOT NULL))`,
    );
    await queryRunner.query(
      `ALTER TABLE "expenses" DROP CONSTRAINT "chk_expenses_amount"`,
    );
    await queryRunner.query(
      `ALTER TABLE "expenses" ADD CONSTRAINT "chk_expenses_amount" CHECK ("amount" > 0)`,
    );
    await queryRunner.query(`ALTER TABLE "expenses" DROP COLUMN "is_goods"`);
    await queryRunner.query(
      `ALTER TYPE "public"."stock_movement_type" RENAME TO "stock_movement_type_old"`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."stock_movement_type" AS ENUM('RECEIPT', 'RECEIPT_CANCEL', 'SALE', 'SALE_RETURN', 'TRANSFER', 'WRITE_OFF', 'ADJUSTMENT')`,
    );
    await queryRunner.query(
      `ALTER TABLE "stock_movements" ALTER COLUMN "type" TYPE "public"."stock_movement_type" USING "type"::"text"::"public"."stock_movement_type"`,
    );
    await queryRunner.query(`DROP TYPE "public"."stock_movement_type_old"`);
  }
}
