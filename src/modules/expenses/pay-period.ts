import Decimal from 'decimal.js';
import { PaySchedule } from '../../common/constants/enums';
import { addDays, daysBetween } from '../../common/utils/dates';

/**
 * An employee's pay terms: how often they are paid and the fixed part of the
 * pay for one such period (a day, N days or a month). The waiter's share
 * comes on top of it and is counted from the orders, not from here.
 */
export interface PayTerms {
  schedule: PaySchedule;
  /** «Раз в N дней» only. */
  periodDays: number | null;
  /** Fixed pay for one period; 0 — only the waiter's share. */
  rate: number;
}

export interface DateRange {
  from: string;
  to: string;
}

/** A month is counted as 30 days when a monthly rate is split by days. */
const DAYS_IN_MONTH = 30;

/** Calendar months added to a YYYY-MM-DD key; the 31st becomes the last day of a shorter month. */
export function addMonths(dateKey: string, months: number): string {
  const [year, month, day] = dateKey.split('-').map(Number);
  const target = new Date(Date.UTC(year, month - 1 + months, 1));
  const lastDay = new Date(
    Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0),
  ).getUTCDate();
  target.setUTCDate(Math.min(day, lastDay));
  return target.toISOString().slice(0, 10);
}

/** Days in [from, to], both ends included. */
export const daysIn = (range: DateRange) =>
  daysBetween(range.from, range.to) + 1;

/**
 * The payday of the period that starts on `from` — its last day: the same
 * day for a daily wage, day N for «раз в N дней», the eve of the same date
 * next month for a monthly salary (1 Dec → 31 Dec, 15 Dec → 14 Jan).
 */
export function payday(terms: PayTerms, from: string): string {
  switch (terms.schedule) {
    case PaySchedule.Daily:
      return from;
    case PaySchedule.Days:
      return addDays(from, Math.max(terms.periodDays ?? 1, 1) - 1);
    case PaySchedule.Monthly:
      return addDays(addMonths(from, 1), -1);
  }
}

/**
 * The period a payout made today covers by default. A daily wage takes every
 * unpaid day up to today at once (nobody is paid «for yesterday» and «for
 * today» separately); the others take one whole period, even when it ends in
 * the future (an advance) or ended long ago (an overdue payday).
 */
export function defaultPeriod(
  terms: PayTerms,
  from: string,
  today: string,
): DateRange {
  if (terms.schedule === PaySchedule.Daily) {
    return { from, to: from > today ? from : today };
  }
  return { from, to: payday(terms, from) };
}

/**
 * The fixed part of the pay earned over `range`: the rate times the number of
 * periods in it, a part of a period counted by its days (a monthly salary:
 * whole months, then the rest as days of a 30-day month). Rounded to whole
 * sums — nobody is paid in tiyins.
 */
export function rateFor(terms: PayTerms, range: DateRange): number {
  if (!terms.rate || range.to < range.from) return 0;
  const rate = new Decimal(terms.rate);
  let earned: Decimal;
  switch (terms.schedule) {
    case PaySchedule.Daily:
      earned = rate.times(daysIn(range));
      break;
    case PaySchedule.Days:
      earned = rate
        .times(daysIn(range))
        .div(Math.max(terms.periodDays ?? 1, 1));
      break;
    case PaySchedule.Monthly: {
      let months = 0;
      while (addDays(addMonths(range.from, months + 1), -1) <= range.to) {
        months += 1;
      }
      const restFrom = addMonths(range.from, months);
      const rest =
        restFrom > range.to ? 0 : daysIn({ from: restFrom, to: range.to });
      earned = rate.times(months).plus(rate.times(rest).div(DAYS_IN_MONTH));
      break;
    }
  }
  return earned.toDecimalPlaces(0).toNumber();
}
