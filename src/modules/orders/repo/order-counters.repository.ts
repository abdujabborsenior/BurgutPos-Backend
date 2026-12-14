import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { DEVICE_NUMBER_STEP } from '../../../common/utils/order-number';
import { BaseRepository } from '../../../database/base.repository';
import { OrderCounter } from '../entities/order-counter.entity';

@Injectable()
export class OrderCountersRepository extends BaseRepository<OrderCounter> {
  constructor(dataSource: DataSource) {
    super(dataSource, OrderCounter);
  }

  /**
   * Draws the next order number of `day` (YYYY-MM-DD). One atomic upsert: the
   * counter row stays locked until the caller's transaction ends, so two
   * terminals can never get the same number and a rolled-back order does not
   * burn one.
   *
   * On a desktop computer (`sync_replica` has its row) the count starts from
   * the computer's own block — A-1, A-2, … — and goes on from the numbers it
   * has already given that day, whatever happened to the counter.
   */
  async next(day: string): Promise<number> {
    const [row] = await this.query<{ last_number: number }>(
      `INSERT INTO order_counters (day, last_number)
       SELECT $1::date, COALESCE((
         SELECT GREATEST(base, (SELECT MAX(number) FROM orders
                                 WHERE business_date = $1::date
                                   AND number > base AND number < base + ${DEVICE_NUMBER_STEP}))
           FROM (SELECT device_no * ${DEVICE_NUMBER_STEP} AS base FROM sync_replica) own
       ), 0) + 1
       ON CONFLICT (day) DO UPDATE SET last_number = order_counters.last_number + 1
       RETURNING last_number`,
      [day],
    );
    return Number(row.last_number);
  }
}
