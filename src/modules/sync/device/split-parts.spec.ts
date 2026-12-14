import type { LocalTransaction } from '../wire';
import { splitParts } from './replica.service';

const action = (key: string, size = 10): LocalTransaction => ({
  seq: '1',
  key,
  at: '2026-12-12T10:00:00.000Z',
  changes: [{ t: 'orders', k: '1', b: null, a: 'x'.repeat(size) }],
});

describe('splitParts', () => {
  it('small work is one part', () => {
    expect(splitParts([action('a')], ['{}'])).toEqual([
      { transactions: [action('a')], items: ['{}'] },
    ]);
  });

  it('nothing to send is still one (empty) part', () => {
    expect(splitParts([], [])).toEqual([{ transactions: [] }]);
  });

  it('never splits an action and loses none', () => {
    const work = ['a', 'b', 'c', 'd'].map((key) => action(key, 100));
    const parts = splitParts(work, ['{"i":1}', '{"i":2}'], 250);
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.flatMap((part) => part.transactions)).toEqual(work);
    expect(parts.flatMap((part) => part.items ?? [])).toEqual([
      '{"i":1}',
      '{"i":2}',
    ]);
  });

  it('an action larger than a part goes alone', () => {
    const parts = splitParts(
      [action('a'), action('huge', 1_000), action('b')],
      [],
      300,
    );
    expect(
      parts.map((part) => part.transactions.map(({ key }) => key)),
    ).toEqual([['a'], ['huge'], ['b']]);
  });
});
