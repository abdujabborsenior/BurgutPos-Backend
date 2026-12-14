import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * Runs before anything of the application is loaded. The project's .env names
 * the real database and the real picture storage: the tests run in a folder
 * of their own, where there is no .env to read.
 */
process.chdir(mkdtempSync(join(tmpdir(), 'burgut-test-')));
Object.assign(process.env, {
  NODE_ENV: 'test',
  HOST: '127.0.0.1',
  DB_HOST: '127.0.0.1',
  DB_PORT: process.env.TEST_DB_PORT ?? '1',
  DB_USERNAME: 'postgres',
  DB_PASSWORD: '',
  DB_NAME: 'burgut_test',
  DB_SSL: 'false',
  DB_LOGGING: 'false',
  DB_MIGRATIONS_RUN: 'true',
  DB_POOL_SIZE: '10',
  JWT_ACCESS_SECRET: 'x'.repeat(40),
  SUPERADMIN_LOGIN: 'boss',
  SUPERADMIN_PASSWORD: 'boss-password',
  STORAGE_DRIVER: 'local',
  UPLOAD_DIR: join(process.cwd(), 'uploads'),
  SYNC_ROLE: 'server',
  SYNC_UPSTREAM_URL: '',
  SYNC_CONTROL_KEY: '',
});
