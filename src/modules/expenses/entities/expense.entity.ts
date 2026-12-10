import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { ExpenseKind } from '../../../common/constants/enums';
import { moneyColumn } from '../../../database/decimal.transformer';
import { Order } from '../../orders/entities/order.entity';
import { PaymentMethod } from '../../payment-methods/entities/payment-method.entity';
import { Shift } from '../../shifts/entities/shift.entity';
import { User } from '../../users/entities/user.entity';

/**
 * One «Расход». What each kind carries is fixed by a CHECK constraint:
 *  - COMPANY: who took money — how (method) and what for (comment) — or
 *             goods from the stock (`isGoods`, lines in `expense_items`,
 *             valued at cost; the drawer is not touched);
 *  - STAFF:   whose meal it was and the order with its dishes;
 *  - OWNER:   the order with its dishes and the cash method it was booked
 *             to; the boss himself is optional (he may have no account);
 *  - SALARY:  whose pay, for which days (`periodFrom`–`periodTo`) and how it
 *             was paid out. It closes the employee's meals booked up to the
 *             end of the period (`settledById` on the meal) — a payout of 0
 *             closes them without money changing hands.
 *
 * A COMPANY money expense may name the days it covers too («продукты на
 * неделю»); a meal never does — it is dated by when it was eaten.
 * A cash-method expense leaves the drawer: the shift's expected cash goes
 * down by it. Never deleted — a mistake is cancelled (with a reason) while
 * its shift is still open, so a counted drawer never changes afterwards.
 */
@Entity('expenses')
// Goods are valued at cost, which may be unknown (0); money never is.
// `"kind"::text` for SALARY: the value joined the enum in the same migration
// transaction, and Postgres refuses to read a new enum value before commit.
@Check(
  'chk_expenses_amount',
  `"amount" > 0 OR (("is_goods" OR "kind"::text = 'SALARY') AND "amount" >= 0)`,
)
@Check(
  'chk_expenses_kind',
  `("kind" = 'COMPANY' AND "employee_id" IS NOT NULL AND "order_id" IS NULL AND "settled_by_id" IS NULL
     AND (("is_goods" AND "method_id" IS NULL)
          OR (NOT "is_goods" AND "method_id" IS NOT NULL)))
   OR ("kind" = 'STAFF' AND NOT "is_goods" AND "method_id" IS NULL AND "employee_id" IS NOT NULL AND "order_id" IS NOT NULL
       AND "period_from" IS NULL)
   OR ("kind" = 'OWNER' AND NOT "is_goods" AND "method_id" IS NOT NULL AND "order_id" IS NOT NULL
       AND "period_from" IS NULL AND "settled_by_id" IS NULL)
   OR ("kind"::text = 'SALARY' AND NOT "is_goods" AND "method_id" IS NOT NULL AND "employee_id" IS NOT NULL
       AND "order_id" IS NULL AND "period_from" IS NOT NULL AND "settled_by_id" IS NULL)`,
)
@Check(
  'chk_expenses_period',
  `("period_from" IS NULL) = ("period_to" IS NULL) AND ("period_from" IS NULL OR "period_from" <= "period_to")`,
)
@Check(
  'chk_expenses_cancel',
  `("cancelled_at" IS NULL) = ("cancelled_by_id" IS NULL)`,
)
@Index('ix_expenses_kind_created', ['kind', 'createdAt'])
// The meals still waiting for a payout, per employee.
@Index('ix_expenses_open_meals', ['employeeId', 'createdAt'], {
  where: `"kind" = 'STAFF' AND "settled_by_id" IS NULL AND "cancelled_at" IS NULL`,
})
// An order is written off once.
@Index('uq_expenses_order', ['orderId'], {
  unique: true,
  where: `"order_id" IS NOT NULL`,
})
export class Expense {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ type: 'enum', enum: ExpenseKind, enumName: 'expense_kind' })
  kind: ExpenseKind;

  @Index('ix_expenses_shift')
  @Column({ type: 'int' })
  shiftId: number;

  @ManyToOne(() => Shift, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'shift_id' })
  shift: Shift;

  @Column(moneyColumn)
  amount: number;

  /** Расход компании товаром со склада (the lines are `expense_items`). */
  @Column({ type: 'boolean', default: false })
  isGoods: boolean;

  /** COMPANY: how the money was paid out; OWNER: the cash method of the sale. */
  @Column({ type: 'int', nullable: true })
  methodId: number | null;

  @ManyToOne(() => PaymentMethod, { nullable: true, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'method_id' })
  method: PaymentMethod | null;

  /** COMPANY: who took the money; STAFF / OWNER: who ate. */
  @Index('ix_expenses_employee')
  @Column({ type: 'int', nullable: true })
  employeeId: number | null;

  @ManyToOne(() => User, { nullable: true, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'employee_id' })
  employee: User | null;

  @Column({ type: 'int', nullable: true })
  orderId: number | null;

  @ManyToOne(() => Order, { nullable: true, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'order_id' })
  order: Order | null;

  @Column({ type: 'varchar', length: 500, nullable: true })
  comment: string | null;

  /** SALARY: the days paid for; COMPANY: the days the money covers (optional). */
  @Column({ type: 'date', nullable: true })
  periodFrom: string | null;

  @Column({ type: 'date', nullable: true })
  periodTo: string | null;

  /** STAFF: the payout that closed this meal; null — still accumulating. */
  @Index('ix_expenses_settled_by')
  @Column({ type: 'int', nullable: true })
  settledById: number | null;

  @ManyToOne(() => Expense, { nullable: true, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'settled_by_id' })
  settledBy: Expense | null;

  @Column({ type: 'int' })
  createdById: number;

  @ManyToOne(() => User, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'created_by_id' })
  createdBy: User;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @Column({ type: 'timestamptz', nullable: true })
  cancelledAt: Date | null;

  @Column({ type: 'int', nullable: true })
  cancelledById: number | null;

  @ManyToOne(() => User, { nullable: true, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'cancelled_by_id' })
  cancelledBy: User | null;

  @Column({ type: 'varchar', length: 500, nullable: true })
  cancelReason: string | null;
}
