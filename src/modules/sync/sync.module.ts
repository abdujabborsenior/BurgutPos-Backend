import { Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { OrdersModule } from '../orders/orders.module';
import { ShiftsModule } from '../shifts/shifts.module';
import { StockModule } from '../stock/stock.module';
import { DeviceEngine } from './device/device-engine.service';
import { LocalController } from './device/local.controller';
import { LocalWrites } from './device/local-writes';
import { OfflineWritesMiddleware } from './device/offline-writes.middleware';
import { IslandController } from './island/island.controller';
import { IslandSessions } from './island/island-sessions';
import { IslandService } from './island/island.service';
import { ReplicaService } from './device/replica.service';
import { UpstreamClient } from './device/upstream.client';
import { SyncConflictsRepository } from './repo/sync-conflicts.repository';
import { SyncDevicesRepository } from './repo/sync-devices.repository';
import { SyncFeedRepository } from './repo/sync-feed.repository';
import { SyncIslandRepository } from './repo/sync-island.repository';
import { SyncMarksRepository } from './repo/sync-marks.repository';
import { SyncMergeRepository } from './repo/sync-merge.repository';
import { SyncReplicaRepository } from './repo/sync-replica.repository';
import { CatalogueKeeper } from './server/catalogue-keeper';
import { CommitHeaderInterceptor } from './server/commit-header.interceptor';
import { OfflineMergeService } from './server/offline-merge.service';
import { SyncConflictsService } from './server/sync-conflicts.service';
import { SyncDevicesService } from './server/sync-devices.service';
import { SyncFeedController } from './server/sync-feed.controller';
import { SyncFeedService } from './server/sync-feed.service';
import { SyncController } from './server/sync.controller';

/**
 * Work without the internet. `server/` is the main database's side, `device/`
 * a desktop computer's: one backend, the side is chosen by SYNC_ROLE.
 * `island/` — computers without the internet that work together.
 */
@Module({
  imports: [OrdersModule, ShiftsModule, StockModule],
  controllers: [
    SyncController,
    SyncFeedController,
    LocalController,
    IslandController,
  ],
  providers: [
    SyncFeedRepository,
    SyncDevicesRepository,
    SyncConflictsRepository,
    SyncMergeRepository,
    SyncMarksRepository,
    SyncReplicaRepository,
    SyncIslandRepository,
    SyncFeedService,
    SyncDevicesService,
    SyncConflictsService,
    OfflineMergeService,
    CatalogueKeeper,
    DeviceEngine,
    ReplicaService,
    UpstreamClient,
    LocalWrites,
    IslandSessions,
    IslandService,
    OfflineWritesMiddleware,
    { provide: APP_INTERCEPTOR, useClass: CommitHeaderInterceptor },
  ],
})
export class SyncModule {}
