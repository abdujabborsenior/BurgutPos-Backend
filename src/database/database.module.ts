import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import type { DatabaseConfig, SyncConfig } from '../config/configuration';
import { migrateCopy } from './migrate-copy';
import { TransactionService } from './transaction/transaction.service';
import { buildDataSourceOptions } from './typeorm.options';

@Global()
@Module({
  imports: [
    TypeOrmModule.forRootAsync({
      inject: [ConfigService],
      useFactory: async (config: ConfigService) => {
        const db = config.getOrThrow<DatabaseConfig>('db');
        const isCopy = config.getOrThrow<SyncConfig>('sync').role === 'device';
        if (isCopy && db.migrationsRun) await migrateCopy(db);
        return {
          ...buildDataSourceOptions(db),
          migrationsRun: db.migrationsRun && !isCopy,
          retryAttempts: 5,
          retryDelay: 2000,
        };
      },
    }),
  ],
  providers: [TransactionService],
  exports: [TransactionService],
})
export class DatabaseModule {}
