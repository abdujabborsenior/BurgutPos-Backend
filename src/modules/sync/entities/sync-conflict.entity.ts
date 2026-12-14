import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { User } from '../../users/entities/user.entity';
import { SyncDevice } from './sync-device.entity';

/** What two computers did differently while they could not see each other. */
export const ConflictKind = {
  /** Two open orders at one table: both are kept. */
  TableTwoOrders: 'TABLE_TWO_ORDERS',
  /** The order was closed twice: the first payment stands, the second is listed here. */
  OrderClosedTwice: 'ORDER_CLOSED_TWICE',
  /** Cancelled on one computer, paid on the other: the payment stands. */
  PaidAfterCancel: 'PAID_AFTER_CANCEL',
  /** Dishes added to an order another computer had closed: they are a new order. */
  LateItems: 'LATE_ITEMS',
  /** A change of an order that was closed by then (a cancelled dish, a discount). */
  ChangeAfterClose: 'CHANGE_AFTER_CLOSE',
  /** The paid sum and the dishes of the order disagree. */
  TotalMismatch: 'TOTAL_MISMATCH',
  /** Both computers opened a shift: one is kept, the sales are in it. */
  ShiftOpenedTwice: 'SHIFT_OPENED_TWICE',
  /** Both computers closed the shift: the first count stands. */
  ShiftClosedTwice: 'SHIFT_CLOSED_TWICE',
  /** Sales of a closed shift arrived later: its figures were counted again. */
  ShiftRecounted: 'SHIFT_RECOUNTED',
  /** The same days were paid out to an employee on two computers. */
  SalaryPaidTwice: 'SALARY_PAID_TWICE',
  /** Something that could not be written at all; the raw data is kept here. */
  NotApplied: 'NOT_APPLIED',
} as const;

export type ConflictKind = (typeof ConflictKind)[keyof typeof ConflictKind];

@Entity('sync_conflicts')
@Index('ix_sync_conflicts_open', ['createdAt'], {
  where: '"resolved_at" IS NULL',
})
export class SyncConflict {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ type: 'varchar', length: 40 })
  kind: ConflictKind;

  @Column({ type: 'int', nullable: true })
  deviceNo: number | null;

  @ManyToOne(() => SyncDevice, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'device_no' })
  device: SyncDevice | null;

  /** The order / shift to look at now (after the merge). */
  @Column({ type: 'int', nullable: true })
  orderId: number | null;

  @Column({ type: 'int', nullable: true })
  shiftId: number | null;

  @Column({ type: 'jsonb', default: () => "'{}'" })
  details: Record<string, unknown>;

  /** When it was done on the computer. */
  @Column({ type: 'timestamptz' })
  happenedAt: Date;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @Column({ type: 'timestamptz', nullable: true })
  resolvedAt: Date | null;

  @Column({ type: 'int', nullable: true })
  resolvedById: number | null;

  @ManyToOne(() => User, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'resolved_by_id' })
  resolvedBy: User | null;
}
