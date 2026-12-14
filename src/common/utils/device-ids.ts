import { deviceLetter } from './order-number';

/**
 * Ids. A computer working alone must create rows nobody else can create at
 * the same moment, so each one has a block of its own, far above anything the
 * server's own sequences reach. Rows keep their id when they come to the
 * server: every reference between them stays valid, and a receipt printed
 * offline names the same order afterwards.
 */
export const FIRST_DEVICE_ID = 50_000_000;
export const DEVICE_ID_BLOCK = 5_000_000;
const MAX_INT = 2_147_483_647;
export const MAX_DEVICE_NO = Math.floor(
  (MAX_INT - FIRST_DEVICE_ID) / DEVICE_ID_BLOCK,
);

/** The first id of a computer's block (its sequences start right after it). */
export const deviceIdBase = (deviceNo: number): number =>
  FIRST_DEVICE_ID + (deviceNo - 1) * DEVICE_ID_BLOCK;

export const isOwnId = (deviceNo: number, id: number): boolean =>
  id > deviceIdBase(deviceNo) && id < deviceIdBase(deviceNo) + DEVICE_ID_BLOCK;

/** For a spreadsheet: see `orderNumberCell`. */
export const idCell = (id: number): number | string =>
  id < FIRST_DEVICE_ID ? id : formatId(id);

/** A number people read — «Смена №41», or «Смена №A-3» made offline. */
export function formatId(id: number): string {
  if (id < FIRST_DEVICE_ID) return String(id);
  const deviceNo = Math.floor((id - FIRST_DEVICE_ID) / DEVICE_ID_BLOCK) + 1;
  return `${deviceLetter(deviceNo)}-${id - deviceIdBase(deviceNo)}`;
}
