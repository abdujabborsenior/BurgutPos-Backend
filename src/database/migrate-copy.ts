import { DataSource } from 'typeorm';
import type { DatabaseConfig } from '../config/configuration';
import { buildDataSourceOptions } from './typeorm.options';

/**
 * A connection on which the triggers stay silent: what is written over it is
 * not taken for work done on this computer.
 */
export const silentConnection = (db: DatabaseConfig): DataSource =>
  new DataSource({
    ...buildDataSourceOptions(db),
    extra: { max: 1, options: '-c session_replication_role=replica' },
  });

/**
 * A desktop computer's copy gets a new structure before the application opens
 * it. Rows a migration rewrites are not the computer's work: the server runs
 * the same migration and tells everyone about them.
 */
export async function migrateCopy(db: DatabaseConfig): Promise<void> {
  const source = silentConnection(db);
  await source.initialize();
  try {
    await source.runMigrations();
  } finally {
    await source.destroy();
  }
}
