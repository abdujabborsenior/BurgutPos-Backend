/**
 * Order numbers people see. The server counts 1, 2, 3 … every business day.
 * A desktop computer working without the internet counts its own orders and
 * writes them with its letter — A-12, B-12 — so two computers that do not see
 * each other never print the same number. In the database it is one integer:
 * computer number × 10 000 + its own count.
 */
export const DEVICE_NUMBER_STEP = 10_000;

/** For a spreadsheet: a number stays a number, «A-12» is a text. */
export const orderNumberCell = (value: number): number | string =>
  value <= DEVICE_NUMBER_STEP ? value : formatOrderNumber(value);

/** A, B, … Z, AA, AB … for computer 1, 2, … */
export function deviceLetter(deviceNo: number): string {
  let rest = deviceNo;
  let letters = '';
  while (rest > 0) {
    rest -= 1;
    letters = String.fromCharCode(65 + (rest % 26)) + letters;
    rest = Math.floor(rest / 26);
  }
  return letters;
}

export function formatOrderNumber(value: number): string {
  if (value <= DEVICE_NUMBER_STEP) return String(value);
  const deviceNo = Math.floor(value / DEVICE_NUMBER_STEP);
  return `${deviceLetter(deviceNo)}-${value % DEVICE_NUMBER_STEP}`;
}

/** «A-12» or «a12» typed into a search; null — it is something else. */
export function parseDeviceOrderNumber(text: string): number | null {
  const match = /^([A-Za-z]{1,2})\s*-?\s*(\d{1,4})$/.exec(text.trim());
  if (!match) return null;
  const count = Number(match[2]);
  if (count < 1 || count >= DEVICE_NUMBER_STEP) return null;
  let deviceNo = 0;
  for (const letter of match[1].toUpperCase())
    deviceNo = deviceNo * 26 + (letter.charCodeAt(0) - 64);
  return deviceNo * DEVICE_NUMBER_STEP + count;
}
