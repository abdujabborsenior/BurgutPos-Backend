import type { QueryRunner } from 'typeorm';
import { rowJson } from '../digest';
import { RECENT_DAYS, SYNC_TABLES } from '../sync.constants';

const ROWS = 500;

export interface TableRows {
  table: string;
  /** A JSON array of rows, as Postgres wrote them. */
  rows: string;
  count: number;
}

/** Every table of a copy, piece by piece, as the open transaction sees it. */
export async function* dumpTables(
  runner: QueryRunner,
): AsyncGenerator<TableRows> {
  for (const table of SYNC_TABLES) {
    const where = table.recent
      ? `WHERE created_at > now() - interval '${RECENT_DAYS} days'`
      : '';
    await runner.query(
      `DECLARE copy_cursor NO SCROLL CURSOR FOR
         SELECT ${rowJson(table)}::text AS r FROM "${table.name}" t ${where}`,
    );
    for (;;) {
      const rows = (await runner.query(`FETCH ${ROWS} FROM copy_cursor`)) as {
        r: string;
      }[];
      if (!rows.length) break;
      yield {
        table: table.name,
        rows: `[${rows.map((row) => row.r).join(',')}]`,
        count: rows.length,
      };
    }
    await runner.query(`CLOSE copy_cursor`);
  }
}

/** Runs `work` on one connection that sees the database at one instant. */
export async function* atOneInstant<T>(
  runner: QueryRunner,
  work: (runner: QueryRunner) => AsyncGenerator<T>,
): AsyncGenerator<T> {
  await runner.connect();
  let finished = false;
  try {
    await runner.query(
      `BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY`,
    );
    yield* work(runner);
    await runner.query(`COMMIT`);
    finished = true;
  } finally {
    // Also when the reader stopped asking in the middle.
    if (!finished) await runner.query(`ROLLBACK`).catch(() => undefined);
    await runner.release();
  }
}
