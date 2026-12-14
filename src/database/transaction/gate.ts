/**
 * Advisory-lock namespace of the database as a whole ("BP" in the high
 * bytes). The change log seals commits under key 2 of the same namespace —
 * see the OfflineSync migration.
 */
export const LOCK_NAMESPACE = 1_112_559_444;

/**
 * The gate: every transaction holds it shared, a merge of offline work (and
 * taking back local changes) holds it alone. Taken first in a transaction,
 * always — so a merge touching half the tables can never deadlock with a
 * cashier's payment.
 */
export const GATE_LOCK = 1;
