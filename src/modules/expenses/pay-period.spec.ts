import { PaySchedule } from '../../common/constants/enums';
import {
  addMonths,
  defaultPeriod,
  payday,
  type PayTerms,
  rateFor,
} from './pay-period';

const daily: PayTerms = {
  schedule: PaySchedule.Daily,
  periodDays: null,
  rate: 100_000,
};
const every20: PayTerms = {
  schedule: PaySchedule.Days,
  periodDays: 20,
  rate: 2_000_000,
};
const monthly: PayTerms = {
  schedule: PaySchedule.Monthly,
  periodDays: null,
  rate: 3_000_000,
};

describe('pay periods', () => {
  it('adds months keeping the day, clamped to a shorter month', () => {
    expect(addMonths('2026-12-15', 1)).toBe('2027-01-15');
    expect(addMonths('2027-01-31', 1)).toBe('2027-02-28');
    expect(addMonths('2028-01-31', 1)).toBe('2028-02-29');
    expect(addMonths('2026-12-01', 0)).toBe('2026-12-01');
  });

  it('finds the payday of a period', () => {
    expect(payday(daily, '2026-12-07')).toBe('2026-12-07');
    expect(payday(every20, '2026-12-01')).toBe('2026-12-20');
    expect(payday(monthly, '2026-12-01')).toBe('2026-12-31');
    expect(payday(monthly, '2026-12-15')).toBe('2027-01-14');
  });

  it('pays a daily wage for every unpaid day up to today', () => {
    expect(defaultPeriod(daily, '2026-12-04', '2026-12-07')).toEqual({
      from: '2026-12-04',
      to: '2026-12-07',
    });
    // Already paid for today: the next period is tomorrow.
    expect(defaultPeriod(daily, '2026-12-08', '2026-12-07')).toEqual({
      from: '2026-12-08',
      to: '2026-12-08',
    });
  });

  it('takes one whole period otherwise, early or late', () => {
    expect(defaultPeriod(every20, '2026-12-01', '2026-12-07')).toEqual({
      from: '2026-12-01',
      to: '2026-12-20',
    });
    expect(defaultPeriod(monthly, '2026-10-01', '2026-12-07')).toEqual({
      from: '2026-10-01',
      to: '2026-10-31',
    });
  });

  it('splits the rate by days', () => {
    expect(rateFor(daily, { from: '2026-12-04', to: '2026-12-07' })).toBe(
      400_000,
    );
    expect(rateFor(every20, { from: '2026-12-01', to: '2026-12-20' })).toBe(
      2_000_000,
    );
    expect(rateFor(every20, { from: '2026-12-01', to: '2026-12-10' })).toBe(
      1_000_000,
    );
    expect(rateFor(every20, { from: '2026-12-01', to: '2026-12-07' })).toBe(
      700_000,
    );
  });

  it('counts whole months, then the rest as days of a 30-day month', () => {
    expect(rateFor(monthly, { from: '2026-12-01', to: '2026-12-31' })).toBe(
      3_000_000,
    );
    expect(rateFor(monthly, { from: '2027-02-01', to: '2027-02-28' })).toBe(
      3_000_000,
    );
    expect(rateFor(monthly, { from: '2026-12-01', to: '2026-12-15' })).toBe(
      1_500_000,
    );
    expect(rateFor(monthly, { from: '2026-12-01', to: '2027-01-15' })).toBe(
      4_500_000,
    );
    expect(rateFor(monthly, { from: '2026-12-15', to: '2027-01-14' })).toBe(
      3_000_000,
    );
  });

  it('earns nothing without a rate or for an empty period', () => {
    expect(
      rateFor(
        { ...monthly, rate: 0 },
        { from: '2026-12-01', to: '2026-12-31' },
      ),
    ).toBe(0);
    expect(rateFor(daily, { from: '2026-12-08', to: '2026-12-07' })).toBe(0);
  });
});
