import type { Dict } from '../t';
import core from './core';
import operations from './operations';
import sales from './sales';
import sync from './sync';

/**
 * Uzbek (Latin) for every Russian text the API sends to people, one shard per
 * area. `npm run i18n:check` reports missing, unused and conflicting entries.
 */
const dictionary: Dict = { ...core, ...operations, ...sales, ...sync };

export default dictionary;
