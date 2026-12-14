import type { AuthUser } from '../../common/types/auth-user';

/**
 * «Чужой стол — чужой счёт» (owner's decision, 2026-12-14): what an order
 * costs is shown to the employee it belongs to and to the superadmin. All the
 * others — the cashier and the administrator included — see that the table is
 * taken and by whom, never the sum. The sum is not sent at all: hidden only
 * on the screen, it would still be there for anyone who looks at the answer.
 *
 * The exception is the order opened for work (`getForViewer`): whoever takes
 * the payment has to know how much to take.
 */

export interface OrderOwner {
  waiterId: number | null;
  createdById: number | null;
}

/** Their own order: they are its waiter or, when it has none, they opened it. */
export function ownsOrder(order: OrderOwner, actor: AuthUser): boolean {
  return (
    order.waiterId === actor.id ||
    (order.waiterId === null && order.createdById === actor.id)
  );
}

export function seesOrderMoney(order: OrderOwner, actor: AuthUser): boolean {
  return actor.isSuperadmin || ownsOrder(order, actor);
}

/** The money an order row carries; any of them gives the bill away. */
export interface OrderMoney {
  subtotal: number;
  discountAmount: number;
  serviceAmount: number;
  deliveryFee: number;
  total: number;
}

/** The row as a colleague sees it: `null` — there is a sum, but not for them. */
export function withoutMoney<T extends OrderMoney>(
  view: T,
): Omit<T, keyof OrderMoney> & Record<keyof OrderMoney, null> {
  return {
    ...view,
    subtotal: null,
    discountAmount: null,
    serviceAmount: null,
    deliveryFee: null,
    total: null,
  };
}
