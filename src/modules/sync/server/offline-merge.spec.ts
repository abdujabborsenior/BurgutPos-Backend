import type { Row } from '../repo/sync-merge.repository';
import { changedColumns, type RowChange, toStep } from './merge-session';
import { judge, pairUp, unseen } from './offline-merge.service';

const order = (status: string, reopened = 0, rest: Row = {}): Row => ({
  id: 7,
  status,
  reopen_count: reopened,
  ...rest,
});

const change = (before: Row | null, after: Row | null): RowChange => ({
  table: 'orders',
  id: '7',
  before,
  after,
});

describe('judge: an order changed on both sides', () => {
  it('an order opened here alone is new', () => {
    expect(judge(null, change(null, order('OPEN')))).toBe('new');
  });

  it('nobody touched it on the server: everything goes in', () => {
    expect(judge(order('OPEN'), change(order('OPEN'), order('PAID')))).toBe(
      'apply',
    );
    expect(
      judge(order('PAID', 1), change(order('PAID', 1), order('OPEN', 2))),
    ).toBe('apply');
  });

  it('closed and reopened on the server meanwhile: still the same order', () => {
    expect(judge(order('OPEN', 1), change(order('OPEN'), order('OPEN')))).toBe(
      'apply',
    );
  });

  it('a change of an order closed on the server comes too late', () => {
    expect(judge(order('PAID'), change(order('OPEN'), order('OPEN')))).toBe(
      'closed',
    );
  });

  it('closed on both sides: the first one stands', () => {
    expect(judge(order('PAID'), change(order('OPEN'), order('PAID')))).toBe(
      'reject',
    );
  });

  it('cancelled on the server, paid here: money wins', () => {
    expect(
      judge(order('CANCELLED'), change(order('OPEN'), order('PAID'))),
    ).toBe('override');
  });

  it('paid on the server, cancelled here: money wins again', () => {
    expect(
      judge(order('PAID'), change(order('OPEN'), order('CANCELLED'))),
    ).toBe('reject');
  });

  it('cancelled on both sides is one cancellation', () => {
    expect(
      judge(order('CANCELLED'), change(order('OPEN'), order('CANCELLED'))),
    ).toBe('same');
  });
});

describe('pairUp: one click done on both sides', () => {
  it('puts the rows side by side, table by table', () => {
    expect(
      pairUp(
        [
          { table: 'orders', id: '5' },
          { table: 'order_items', id: '11' },
          { table: 'order_items', id: '12' },
        ],
        [
          { table: 'orders', id: '50000001' },
          { table: 'order_items', id: '50000001' },
          { table: 'order_items', id: '50000002' },
        ],
      ),
    ).toEqual([
      { table: 'orders', from: '50000001', to: '5' },
      { table: 'order_items', from: '50000001', to: '11' },
      { table: 'order_items', from: '50000002', to: '12' },
    ]);
  });

  it('different work is not the same click', () => {
    expect(
      pairUp(
        [{ table: 'orders', id: '5' }],
        [
          { table: 'orders', id: '50000001' },
          { table: 'payments', id: '50000001' },
        ],
      ),
    ).toBeNull();
    expect(
      pairUp(
        [{ table: 'orders', id: '5' }],
        [{ table: 'payments', id: '50000001' }],
      ),
    ).toBeNull();
  });
});

describe('toStep: one action', () => {
  const at = '2026-12-12T10:00:00.000Z';

  it('keeps the row before the first write and after the last one', () => {
    const step = toStep({
      seq: '1',
      key: 'k',
      at,
      changes: [
        { t: 'orders', k: '1', b: null, a: '{"id":1,"total":0}' },
        {
          t: 'orders',
          k: '1',
          b: '{"id":1,"total":0}',
          a: '{"id":1,"total":500}',
        },
      ],
    });
    expect(step).toEqual({
      key: 'k',
      at: new Date(at),
      changes: [
        {
          table: 'orders',
          id: '1',
          before: null,
          after: { id: 1, total: 500 },
        },
      ],
    });
  });

  it('a row made and removed again never existed', () => {
    const { changes } = toStep({
      seq: '2',
      key: null,
      at,
      changes: [
        { t: 'orders', k: '1', b: null, a: '{"id":1}' },
        { t: 'orders', k: '1', b: '{"id":1}', a: null },
      ],
    });
    expect(changes).toEqual([]);
  });

  it('knows which columns changed', () => {
    expect(
      changedColumns(
        change(order('OPEN', 0, { tags: ['a'] }), {
          ...order('PAID'),
          tags: ['a'],
        }),
      ),
    ).toEqual(['status']);
  });
});

describe('unseen: an action is merged once, whoever brings it', () => {
  const action = (seq: string) => ({ seq, at: '', key: null, changes: [] });
  const part = (...seqs: string[]) => ({ transactions: seqs.map(action) });
  const left = (parts: { transactions: { seq: string }[] }[]) =>
    parts.map(({ transactions }) => transactions.map(({ seq }) => seq));

  it('leaves out what is here already', () => {
    const { parts, last } = unseen([part('3', '4'), part('5', '8')], 4n);
    expect(left(parts)).toEqual([[], ['5', '8']]);
    expect(last).toBe('8');
  });

  it('nothing new', () => {
    expect(unseen([part('3', '4')], 4n).last).toBeNull();
  });

  it('counts beyond what a number holds exactly', () => {
    const { parts, last } = unseen(
      [part('9007199254740992', '9007199254740993')],
      9007199254740992n,
    );
    expect(left(parts)).toEqual([['9007199254740993']]);
    expect(last).toBe('9007199254740993');
  });
});
