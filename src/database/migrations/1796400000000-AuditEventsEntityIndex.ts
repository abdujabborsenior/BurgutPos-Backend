import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * «История сервиса» reads the journal by record (`entity_type`, `entity_id`)
 * every time an order's history is opened; without an index that is a scan
 * of the whole, ever-growing journal.
 */
export class AuditEventsEntityIndex1796400000000 implements MigrationInterface {
  name = 'AuditEventsEntityIndex1796400000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE INDEX "ix_audit_events_entity" ON "audit_events" ("entity_type", "entity_id")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "public"."ix_audit_events_entity"`);
  }
}
