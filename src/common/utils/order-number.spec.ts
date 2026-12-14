import {
  deviceLetter,
  formatOrderNumber,
  orderNumberCell,
  parseDeviceOrderNumber,
} from './order-number';

describe('order numbers', () => {
  it('shows the server count as it is', () => {
    expect(formatOrderNumber(1)).toBe('1');
    expect(formatOrderNumber(412)).toBe('412');
  });

  it('puts the letter of the computer before its own count', () => {
    expect(formatOrderNumber(10_001)).toBe('A-1');
    expect(formatOrderNumber(20_012)).toBe('B-12');
    expect(formatOrderNumber(270_005)).toBe('AA-5');
  });

  it('letters run on after Z', () => {
    expect([1, 26, 27, 52, 53].map(deviceLetter)).toEqual([
      'A',
      'Z',
      'AA',
      'AZ',
      'BA',
    ]);
  });

  it('reads «A-12» in a search, and leaves ordinary numbers alone', () => {
    for (const text of ['B-12', 'b12', 'B 12', ' b-12 '])
      expect(parseDeviceOrderNumber(text)).toBe(20_012);
    expect(parseDeviceOrderNumber('AA-5')).toBe(270_005);
    for (const text of ['412', 'Али', 'A-0', 'ABC-1', ''])
      expect(parseDeviceOrderNumber(text)).toBeNull();
  });

  it('stays a number in a spreadsheet unless it has a letter', () => {
    expect(orderNumberCell(412)).toBe(412);
    expect(orderNumberCell(20_012)).toBe('B-12');
  });
});
