import { Permission } from '../../common/constants/permissions';
import type { AuthUser } from '../../common/types/auth-user';
import { ownsOrder, seesOrderMoney, withoutMoney } from './order-money';

const employee = (id: number, over: Partial<AuthUser> = {}): AuthUser => ({
  id,
  fullName: `Employee ${id}`,
  login: `user${id}`,
  isSuperadmin: false,
  roleId: 1,
  roleName: 'Официант',
  permissions: [Permission.PosAccess, Permission.OrdersPreview],
  sessionId: 'session',
  ...over,
});

describe('order money', () => {
  const order = { waiterId: 7, createdById: 3 };

  it('shows the sum to the waiter of the table', () => {
    expect(seesOrderMoney(order, employee(7))).toBe(true);
  });

  it('hides it from a colleague, even from the one who opened the order', () => {
    expect(seesOrderMoney(order, employee(8))).toBe(false);
    expect(seesOrderMoney(order, employee(3))).toBe(false);
  });

  it('hides it from the cashier and the administrator too', () => {
    const manager = employee(9, {
      permissions: [
        Permission.PosAccess,
        Permission.OrdersManageAll,
        Permission.AdminManage,
        Permission.ReportsView,
      ],
    });
    expect(seesOrderMoney(order, manager)).toBe(false);
  });

  it('shows every sum to the superadmin', () => {
    const boss = employee(1, { isSuperadmin: true, permissions: [] });
    expect(seesOrderMoney(order, boss)).toBe(true);
    expect(ownsOrder(order, boss)).toBe(false);
  });

  it('gives an order without a waiter to whoever opened it', () => {
    const unassigned = { waiterId: null, createdById: 3 };
    expect(ownsOrder(unassigned, employee(3))).toBe(true);
    expect(ownsOrder(unassigned, employee(7))).toBe(false);
    expect(ownsOrder({ waiterId: null, createdById: null }, employee(7))).toBe(
      false,
    );
  });

  it('takes every sum off the row and leaves the rest', () => {
    const row = {
      id: 5,
      itemsCount: 4,
      subtotal: 100,
      discountAmount: 10,
      serviceAmount: 9,
      deliveryFee: 0,
      total: 99,
    };
    expect(withoutMoney(row)).toEqual({
      id: 5,
      itemsCount: 4,
      subtotal: null,
      discountAmount: null,
      serviceAmount: null,
      deliveryFee: null,
      total: null,
    });
  });
});
