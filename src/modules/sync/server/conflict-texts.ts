import {
  formatQuantity,
  formatSum,
  ORDER_STATUS_LABELS,
} from '../../../common/constants/labels';
import type { OrderStatus } from '../../../common/constants/enums';
import { t } from '../../../common/i18n/t';
import { formatDateKey } from '../../../common/utils/dates';
import { formatOrderNumber } from '../../../common/utils/order-number';
import {
  ConflictKind,
  type SyncConflict,
} from '../entities/sync-conflict.entity';

export interface ConflictText {
  title: string;
  /** What happened and what was done about it. */
  text: string;
  /** What a person should check; null — nothing, it is for information. */
  advice: string | null;
}

type Facts = Record<string, unknown>;
interface Line {
  name: string;
  quantity: unknown;
  total: unknown;
}

const number = (value: unknown) => formatOrderNumber(Number(value ?? 0));
const sum = (value: unknown) => formatSum(Number(value ?? 0));
const name = (value: unknown) =>
  typeof value === 'string' && value ? value : '—';
const facts = (value: unknown) => (value ?? {}) as Facts;

const dishes = (value: unknown) =>
  ((value ?? []) as Line[])
    .map((line) => `${line.name} × ${formatQuantity(Number(line.quantity))}`)
    .join(', ');

const payments = (value: unknown) =>
  ((value ?? []) as { method: string; amount: number }[])
    .map((payment) => `${payment.method} ${sum(payment.amount)}`)
    .join(', ');

/** The change that came too late for a closed order, in words. */
function lateAction({ action, items }: Facts): string {
  switch (action) {
    case 'cancel_item':
      return t('отменить блюда: {items}', { items: dishes(items) });
    case 'discount':
      return t('изменить скидку');
    case 'cancel':
      return t('отменить заказ');
    case 'merge':
      return t('объединить с другим заказом');
    case 'reopen':
      return t('восстановить заказ');
    default:
      return t('изменить заказ');
  }
}

/** One conflict in the language of the request. */
export function describeConflict(conflict: SyncConflict): ConflictText {
  const d = conflict.details;
  const here = facts(d.here);
  const there = facts(d.there);
  switch (conflict.kind) {
    case ConflictKind.TableTwoOrders:
      return {
        title: t('Два заказа за одним столом'),
        text: t(
          'Стол {table}: заказы #{other} и #{number} открыты на разных компьютерах. Сохранены оба',
          {
            table: name(d.table),
            other: number(d.otherNumber),
            number: number(d.number),
          },
        ),
        advice: t(
          'Если это одни и те же гости, объедините заказы; если заказ введён дважды, отмените лишний',
        ),
      };
    case ConflictKind.OrderClosedTwice:
      return {
        title: t('Заказ закрыт дважды'),
        text: t(
          'Заказ #{number} закрыт на двух компьютерах. Учтена первая оплата: {total}, {by}. Вторая не учтена: {payments}, {otherBy}',
          {
            number: number(d.number),
            total: sum(here.total),
            by: name(here.by),
            payments: payments(d.payments) || sum(there.total),
            otherBy: name(there.by),
          },
        ),
        advice: t(
          'Проверьте, не взяли ли деньги дважды: лишнее верните гостю или внесите в кассу',
        ),
      };
    case ConflictKind.PaidAfterCancel:
      return {
        title: t('Отменённый заказ оплачен'),
        text: t(
          'Заказ #{number} отменил(а) {by}, а на другом компьютере его оплатили: {total}, {otherBy}. Учтена оплата',
          {
            number: number(d.number),
            by: name(here.by),
            total: sum(there.total),
            otherBy: name(there.by),
          },
        ),
        advice: t('Если заказ отменили правильно, восстановите и отмените его'),
      };
    case ConflictKind.LateItems:
      return {
        title: t('Блюда добавлены в закрытый заказ'),
        text: t(
          'Заказ #{number} уже был закрыт на другом компьютере, когда в него добавили: {items}. Для этих блюд открыт заказ #{late}, {total}',
          {
            number: number(d.number),
            items: dishes(d.items),
            late: number(d.lateNumber),
            total: sum(d.total),
          },
        ),
        advice: t('Возьмите оплату за новый заказ или отмените его'),
      };
    case ConflictKind.ChangeAfterClose:
      return {
        title: t('Изменение закрытого заказа'),
        text: t(
          'Заказ #{number} ({status}) закрыли на одном компьютере, а на другом хотели {action}. Изменение не внесено',
          {
            number: number(d.number),
            status: ORDER_STATUS_LABELS[d.status as OrderStatus] ?? '—',
            action: lateAction(d),
          },
        ),
        advice: t('Если изменение нужно, восстановите заказ и внесите его'),
      };
    case ConflictKind.TotalMismatch:
      return {
        title: t('Сумма заказа не сходится с блюдами'),
        text: t(
          'Заказ #{number}: оплачено блюд на {paid}, в заказе блюд на {lines}',
          {
            number: number(d.number),
            paid: sum(d.paid),
            lines: sum(d.lines),
          },
        ),
        advice: t('Откройте заказ и проверьте список блюд'),
      };
    case ConflictKind.ShiftOpenedTwice:
      return {
        title: t('Смена открыта дважды'),
        text: t(
          'На двух компьютерах открыли по смене. Осталась одна: открыл(а) {by}, в кассе {cash}. Продажи второй ({otherBy}, в кассе {otherCash}) вошли в неё',
          {
            by: name(here.openedBy),
            cash: sum(here.openingCash),
            otherBy: name(there.openedBy),
            otherCash: sum(there.openingCash),
          },
        ),
        advice: t(
          'Если во второй кассе были свои деньги, внесите их приходом в кассу',
        ),
      };
    case ConflictKind.ShiftClosedTwice:
      return d.folded
        ? {
            title: t('Закрытие смены не учтено'),
            text: t(
              'На одном компьютере закрыли смену ({by}, в кассе {cash}), но остальные ещё работают в ней. Смена открыта',
              { by: name(there.closedBy), cash: sum(there.closingCash) },
            ),
            advice: t('Закройте смену в конце дня, как обычно'),
          }
        : {
            title: t('Смена закрыта дважды'),
            text: t(
              'Смену закрыли на двух компьютерах. Учтён первый пересчёт кассы: {cash}, {by}. Второй: {otherCash}, {otherBy}',
              {
                cash: sum(here.closingCash),
                by: name(here.closedBy),
                otherCash: sum(there.closingCash),
                otherBy: name(there.closedBy),
              },
            ),
            advice: t('Сверьте деньги в кассе с отчётом по смене'),
          };
    case ConflictKind.ShiftRecounted: {
      const before = facts(d.before);
      const after = facts(d.after);
      return {
        title: t('Закрытая смена пересчитана'),
        text: t(
          'После закрытия смены пришли продажи другого компьютера. Выручка: было {revenue}, стало {newRevenue}. В кассе должно быть: было {cash}, стало {newCash}',
          {
            revenue: sum(before.revenue),
            newRevenue: sum(after.revenue),
            cash: sum(before.expectedCash),
            newCash: sum(after.expectedCash),
          },
        ),
        advice: null,
      };
    }
    case ConflictKind.SalaryPaidTwice:
      return {
        title: t('Зарплата выдана дважды'),
        text: t(
          '{employee}: {amount} за {from} — {to} и {otherAmount} за {otherFrom} — {otherTo}. Выплаты сделаны на разных компьютерах',
          {
            employee: name(d.employee),
            amount: sum(d.amount),
            from: formatDateKey(String(d.from)),
            to: formatDateKey(String(d.to)),
            otherAmount: sum(d.otherAmount),
            otherFrom: formatDateKey(String(d.otherFrom)),
            otherTo: formatDateKey(String(d.otherTo)),
          },
        ),
        advice: t('Если деньги выдали один раз, отмените лишнюю выплату'),
      };
    case ConflictKind.NotApplied:
      return {
        title: t('Действие не удалось перенести'),
        text: t(
          'Одно действие этого компьютера не записалось на сервер. Его данные сохранены',
        ),
        advice: t('Сообщите разработчику и проверьте заказы этого времени'),
      };
  }
}
