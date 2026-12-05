import {
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
} from 'typeorm';
import { moneyColumn } from '../../../database/decimal.transformer';
import { DiningTable } from '../../halls/entities/dining-table.entity';
import { User } from '../../users/entities/user.entity';

/**
 * «Стол занят — оформляется заказ»: an employee is putting together a new
 * order for this table and has not sent it yet. The lines themselves stay on
 * that employee's screen; this row only tells the hall board (and the other
 * terminals) that the table is taken.
 *
 * It lives while the screen keeps sending heartbeats; a row older than
 * TABLE_DRAFT_TTL_MS is treated as absent. The row goes away when the order
 * is created, the lines are cleared or the screen is closed.
 */
@Entity('table_drafts')
export class TableDraft {
  @PrimaryColumn({ type: 'int' })
  tableId: number;

  @ManyToOne(() => DiningTable, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'table_id' })
  table: DiningTable;

  @Index('ix_table_drafts_user')
  @Column({ type: 'int' })
  userId: number;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user: User;

  @Column({ type: 'int', default: 0 })
  itemsCount: number;

  /** What the order would come to (lines + service charge), for the board. */
  @Column(moneyColumn)
  total: number;

  @Column({ type: 'timestamptz' })
  startedAt: Date;

  @Column({ type: 'timestamptz' })
  heartbeatAt: Date;
}
