import { DiscountType, OrderType } from '../../common/constants/enums';
import {
  addMoney,
  compare,
  money,
  percentOf,
  shareOf,
  subMoney,
} from '../../common/utils/money';

export interface OrderTotalsInput {
  subtotal: number;
  /**
   * The part of the subtotal the service charge applies to — lines eaten in
   * the hall. Lines added in «С собой» mode are left out. Defaults to the
   * whole subtotal.
   */
  serviceableSubtotal?: number;
  discountType: DiscountType | null;
  discountValue: number;
  servicePercent: number;
  deliveryFee: number;
}

/**
 * The service charge an order of `type` gets: the hall's own percent for a
 * table (0 included) wins over the general setting.
 */
export function serviceChargePercent(
  type: OrderType,
  table: { hall: { servicePercent: number | null } } | null,
  settings: {
    serviceChargeOrderTypes: OrderType[];
    serviceChargePercent: number;
  },
): number {
  return (
    table?.hall.servicePercent ??
    (settings.serviceChargeOrderTypes.includes(type)
      ? settings.serviceChargePercent
      : 0)
  );
}

export interface OrderTotals {
  subtotal: number;
  discountAmount: number;
  serviceAmount: number;
  total: number;
}

/**
 * The single place where order money is computed.
 *   discount = % of subtotal, or a fixed amount capped by subtotal
 *   service  = % of (subtotal − discount), counted only on the share of
 *              lines eaten in the hall (the discount is spread over all
 *              lines in proportion, so «С собой» lines carry their part)
 *   total    = subtotal − discount + service + delivery fee
 */
export function calculateOrderTotals(input: OrderTotalsInput): OrderTotals {
  const subtotal = money(input.subtotal);
  let discountAmount = 0;
  if (input.discountType === DiscountType.Percent) {
    discountAmount = percentOf(
      subtotal,
      Math.min(Math.max(input.discountValue, 0), 100),
    );
  } else if (input.discountType === DiscountType.Amount) {
    discountAmount = money(
      Math.min(Math.max(input.discountValue, 0), subtotal),
    );
  }
  const base = subMoney(subtotal, discountAmount);
  const serviceAmount = percentOf(
    serviceBase(base, subtotal, input.serviceableSubtotal),
    Math.max(input.servicePercent, 0),
  );
  const total = addMoney(
    addMoney(base, serviceAmount),
    Math.max(input.deliveryFee, 0),
  );
  return { subtotal, discountAmount, serviceAmount, total };
}

/** (subtotal − discount) × serviceable / subtotal — exact when all lines are served. */
function serviceBase(
  base: number,
  subtotal: number,
  serviceable: number | undefined,
): number {
  if (serviceable === undefined || compare(serviceable, subtotal) >= 0) {
    return base;
  }
  if (serviceable <= 0 || subtotal <= 0) return 0;
  return shareOf(base, serviceable, subtotal);
}
