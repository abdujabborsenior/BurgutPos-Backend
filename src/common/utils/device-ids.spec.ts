import {
  deviceIdBase,
  formatId,
  idCell,
  isOwnId,
  MAX_DEVICE_NO,
} from './device-ids';

describe('ids of the computers', () => {
  it('gives every computer a block of its own', () => {
    expect(isOwnId(1, deviceIdBase(1) + 1)).toBe(true);
    expect(isOwnId(1, deviceIdBase(2) + 1)).toBe(false);
    expect(isOwnId(2, deviceIdBase(1) + 1)).toBe(false);
    expect(isOwnId(1, 41)).toBe(false);
  });

  it('fits the last block into an integer column', () => {
    expect(deviceIdBase(MAX_DEVICE_NO + 1)).toBeLessThanOrEqual(2_147_483_647);
  });

  it('shows ids made offline with the letter of the computer', () => {
    expect(formatId(41)).toBe('41');
    expect(formatId(deviceIdBase(1) + 3)).toBe('A-3');
    expect(formatId(deviceIdBase(2) + 120)).toBe('B-120');
    expect(idCell(41)).toBe(41);
    expect(idCell(deviceIdBase(1) + 3)).toBe('A-3');
  });
});
