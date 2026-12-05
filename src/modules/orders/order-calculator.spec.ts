import { DiscountType, OrderType } from '../../common/constants/enums';
import { calculateOrderTotals, serviceChargePercent } from './order-calculator';

describe('calculateOrderTotals', () => {
  const base = {
    discountType: null,
    discountValue: 0,
    servicePercent: 0,
    deliveryFee: 0,
  };

  it('returns the subtotal when there is nothing else', () => {
    expect(calculateOrderTotals({ ...base, subtotal: 132000 })).toEqual({
      subtotal: 132000,
      discountAmount: 0,
      serviceAmount: 0,
      total: 132000,
    });
  });

  it('applies the service charge after the discount', () => {
    const totals = calculateOrderTotals({
      ...base,
      subtotal: 157500,
      discountType: DiscountType.Percent,
      discountValue: 10,
      servicePercent: 10,
    });
    expect(totals.discountAmount).toBe(15750);
    expect(totals.serviceAmount).toBe(14175);
    expect(totals.total).toBe(155925);
  });

  it('caps a fixed discount by the subtotal and a percent discount at 100%', () => {
    expect(
      calculateOrderTotals({
        ...base,
        subtotal: 10000,
        discountType: DiscountType.Amount,
        discountValue: 50000,
      }).total,
    ).toBe(0);
    expect(
      calculateOrderTotals({
        ...base,
        subtotal: 10000,
        discountType: DiscountType.Percent,
        discountValue: 150,
      }).discountAmount,
    ).toBe(10000);
  });

  it('adds the delivery fee without charging service on it', () => {
    const totals = calculateOrderTotals({
      ...base,
      subtotal: 18000,
      servicePercent: 10,
      deliveryFee: 15000,
    });
    expect(totals.serviceAmount).toBe(1800);
    expect(totals.total).toBe(34800);
  });

  it('rounds half-up to two decimals without float drift', () => {
    const totals = calculateOrderTotals({
      ...base,
      subtotal: 0.1 + 0.2,
      servicePercent: 12.5,
    });
    expect(totals.subtotal).toBe(0.3);
    expect(totals.serviceAmount).toBe(0.04);
    expect(totals.total).toBe(0.34);
  });

  describe('«С собой» lines', () => {
    it('counts the service charge only on lines eaten in the hall', () => {
      // Coca-Cola 16 000 с собой + Ўрама қийма 18 000 в зале, 10 %.
      const totals = calculateOrderTotals({
        ...base,
        subtotal: 34000,
        serviceableSubtotal: 18000,
        servicePercent: 10,
      });
      expect(totals.serviceAmount).toBe(1800);
      expect(totals.total).toBe(35800);
    });

    it('charges no service when every line is taken away', () => {
      const totals = calculateOrderTotals({
        ...base,
        subtotal: 34000,
        serviceableSubtotal: 0,
        servicePercent: 10,
      });
      expect(totals.serviceAmount).toBe(0);
      expect(totals.total).toBe(34000);
    });

    it('spreads the discount over all lines before the service charge', () => {
      // 10 % off 40 000 → 36 000; hall share 30 000 / 40 000 → 27 000 → 2 700.
      const totals = calculateOrderTotals({
        ...base,
        subtotal: 40000,
        serviceableSubtotal: 30000,
        discountType: DiscountType.Percent,
        discountValue: 10,
        servicePercent: 10,
      });
      expect(totals.discountAmount).toBe(4000);
      expect(totals.serviceAmount).toBe(2700);
      expect(totals.total).toBe(38700);
    });
  });

  describe('serviceChargePercent', () => {
    const settings = {
      serviceChargeOrderTypes: [OrderType.Table, OrderType.Hall],
      serviceChargePercent: 10,
    };

    it("prefers the hall's own percent, 0 included", () => {
      expect(
        serviceChargePercent(
          OrderType.Table,
          { hall: { servicePercent: 0 } },
          settings,
        ),
      ).toBe(0);
      expect(
        serviceChargePercent(
          OrderType.Table,
          { hall: { servicePercent: null } },
          settings,
        ),
      ).toBe(10);
    });

    it('applies the setting only to the chosen order types', () => {
      expect(serviceChargePercent(OrderType.Takeaway, null, settings)).toBe(0);
      expect(serviceChargePercent(OrderType.Hall, null, settings)).toBe(10);
    });
  });
});
