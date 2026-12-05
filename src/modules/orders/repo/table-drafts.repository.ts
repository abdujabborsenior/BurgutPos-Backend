import { Injectable } from '@nestjs/common';
import { DataSource, MoreThan } from 'typeorm';
import { BaseRepository } from '../../../database/base.repository';
import { TableDraft } from '../entities/table-draft.entity';

/** Advisory-lock namespace for «стол занят» (the second key is the table id). */
const TABLE_LOCK_NAMESPACE = 7_301;

@Injectable()
export class TableDraftsRepository extends BaseRepository<TableDraft> {
  constructor(dataSource: DataSource) {
    super(dataSource, TableDraft);
  }

  /**
   * Serialises everything that puts something on one table — a draft, a new
   * order, a move — until the transaction ends. Must run inside one.
   */
  async lockTable(tableId: number): Promise<void> {
    await this.query(`SELECT pg_advisory_xact_lock($1, $2)`, [
      TABLE_LOCK_NAMESPACE,
      tableId,
    ]);
  }

  find(tableId: number): Promise<TableDraft | null> {
    return this.repo.findOne({ where: { tableId } });
  }

  async save(row: Omit<TableDraft, 'table' | 'user'>): Promise<void> {
    await this.repo.upsert(row, ['tableId']);
  }

  async remove(tableId: number, userId?: number): Promise<boolean> {
    const result = await this.repo.delete(
      userId === undefined ? { tableId } : { tableId, userId },
    );
    return (result.affected ?? 0) > 0;
  }

  /** Drafts with a heartbeat after `since`, with who is placing the order. */
  findLive(since: Date): Promise<TableDraft[]> {
    return this.repo
      .createQueryBuilder('d')
      .leftJoin('d.user', 'u')
      .addSelect(['u.id', 'u.fullName'])
      .where({ heartbeatAt: MoreThan(since) })
      .getMany();
  }
}
