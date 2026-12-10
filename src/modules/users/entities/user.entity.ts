import { DEFAULT_WAITER_PERCENT } from '../../../common/constants/permissions';
import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { PaySchedule } from '../../../common/constants/enums';
import {
  moneyColumn,
  percentColumn,
} from '../../../database/decimal.transformer';
import { Role } from '../../roles/entities/role.entity';

@Entity('users')
// Case-insensitive uniqueness is enforced by a functional index created in a
// migration (lower(login)); TypeORM must not try to manage it.
@Index('uq_users_login_lower', { synchronize: false })
@Check(
  'chk_users_waiter_percent',
  `"waiter_percent" >= 0 AND "waiter_percent" <= 100`,
)
// «Раз в N дней» carries its N (2–90); the other schedules carry none.
@Check(
  'chk_users_pay_period',
  `("pay_schedule" = 'DAYS') = ("pay_period_days" IS NOT NULL)
   AND ("pay_period_days" IS NULL OR "pay_period_days" BETWEEN 2 AND 90)`,
)
@Check('chk_users_pay_rate', `"pay_rate" >= 0`)
export class User {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ type: 'varchar', length: 120 })
  fullName: string;

  @Column({ type: 'varchar', length: 64 })
  login: string;

  @Column({ type: 'varchar', length: 100, select: false })
  passwordHash: string;

  @Column({ type: 'varchar', length: 32, nullable: true })
  phone: string | null;

  @Index('ix_users_role')
  @Column({ type: 'int', nullable: true })
  roleId: number | null;

  @ManyToOne(() => Role, { nullable: true, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'role_id' })
  role: Role | null;

  /**
   * The waiter's share, % of their dine-in sales without the service charge.
   * Personal; changed by the superadmin only. Paying an order snapshots it
   * into `orders.waiter_percent`, so a later change never rewrites history.
   */
  @Column({ ...percentColumn, default: DEFAULT_WAITER_PERCENT })
  waiterPercent: number;

  /**
   * Pay terms (superadmin only): how often the employee is paid and the
   * fixed pay for one such period — a day, `payPeriodDays` days or a month.
   * Meals («Расход сотрудника») accumulate until the payout closes them.
   */
  @Column({
    type: 'enum',
    enum: PaySchedule,
    enumName: 'pay_schedule',
    default: PaySchedule.Daily,
  })
  paySchedule: PaySchedule;

  @Column({ type: 'int', nullable: true })
  payPeriodDays: number | null;

  @Column({ ...moneyColumn, default: 0 })
  payRate: number;

  /**
   * The first day pay is counted from until the first payout: meals booked
   * earlier were settled before this ledger existed and are never collected.
   */
  @Column({ type: 'date', default: () => 'CURRENT_DATE' })
  paySince: string;

  /** The system owner account; credentials are managed through .env only. */
  @Column({ type: 'boolean', default: false })
  isSuperadmin: boolean;

  @Column({ type: 'boolean', default: true })
  isActive: boolean;

  @Column({ type: 'timestamptz', nullable: true })
  lastLoginAt: Date | null;

  @Column({ type: 'int', nullable: true })
  createdById: number | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
