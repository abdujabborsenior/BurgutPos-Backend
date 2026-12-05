import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Two things for the order screen:
 *  - `order_items.takeaway` — a line added in «С собой» mode: no service
 *    charge is counted on it, the kitchen packs it;
 *  - `table_drafts` — «Стол занят — оформляется заказ»: a table someone is
 *    putting a new order together for shows as taken on the hall board.
 */
export class TakeawayLinesAndTableDrafts1796000000000 implements MigrationInterface {
  name = 'TakeawayLinesAndTableDrafts1796000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "order_items" ADD "takeaway" boolean NOT NULL DEFAULT false`,
    );
    await queryRunner.query(
      `CREATE TABLE "table_drafts" ("table_id" integer NOT NULL, "user_id" integer NOT NULL, "items_count" integer NOT NULL DEFAULT '0', "total" numeric(14,2) NOT NULL DEFAULT '0', "started_at" TIMESTAMP WITH TIME ZONE NOT NULL, "heartbeat_at" TIMESTAMP WITH TIME ZONE NOT NULL, CONSTRAINT "PK_69edca33422704059b74a5a416d" PRIMARY KEY ("table_id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_table_drafts_user" ON "table_drafts" ("user_id") `,
    );
    await queryRunner.query(
      `ALTER TABLE "table_drafts" ADD CONSTRAINT "FK_69edca33422704059b74a5a416d" FOREIGN KEY ("table_id") REFERENCES "dining_tables"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "table_drafts" ADD CONSTRAINT "FK_aea1a56756219b9cf8d2459812a" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "table_drafts"`);
    await queryRunner.query(`ALTER TABLE "order_items" DROP COLUMN "takeaway"`);
  }
}
