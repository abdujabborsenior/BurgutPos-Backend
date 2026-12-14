import {
  Body,
  ConflictException,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { Public } from '../../../common/decorators/public.decorator';
import { ChangesQueryDto, CommitBatchDto } from '../dto/sync.dto';
import type { SyncDevice } from '../entities/sync-device.entity';
import { SyncDevicesRepository } from '../repo/sync-devices.repository';
import { SyncMergeRepository } from '../repo/sync-merge.repository';
import type { BatchResult, DeviceHello, FeedPage } from '../wire';
import { partOf, streamLines } from './batches';
import { CurrentDevice, DeviceGuard } from './device.guard';
import { OfflineMergeService } from './offline-merge.service';
import { SyncFeedService } from './sync-feed.service';

/** For the linked computers: following the database and sending offline work. */
@ApiExcludeController()
@Controller('sync/feed')
@Public()
@UseGuards(DeviceGuard)
export class SyncFeedController {
  constructor(
    private readonly feed: SyncFeedService,
    private readonly merging: OfflineMergeService,
    private readonly devices: SyncDevicesRepository,
    private readonly batches: SyncMergeRepository,
  ) {}

  @Get('hello')
  async hello(@CurrentDevice() device: SyncDevice): Promise<DeviceHello> {
    await this.devices.seen(device.no, null);
    return this.feed.hello(device.no);
  }

  @Get('changes')
  async changes(
    @CurrentDevice() device: SyncDevice,
    @Query() query: ChangesQueryDto,
    @Res({ passthrough: true }) response: Response,
  ): Promise<FeedPage> {
    // Asking for the next page means the previous one is in the copy.
    await this.devices.seen(device.no, query.cursor);
    let gone = false;
    response.on('close', () => (gone = true));
    return this.feed.changes(
      query.epoch,
      query.cursor,
      (query.wait ?? 0) * 1000,
      () => gone,
    );
  }

  @Get('digest')
  digest() {
    return this.feed.digest();
  }

  @Get('snapshot')
  snapshot(@Res() response: Response): Promise<void> {
    return streamLines(this.feed.snapshot(), response);
  }

  @Put('batches/:id/parts/:part')
  @HttpCode(HttpStatus.NO_CONTENT)
  async savePart(
    @CurrentDevice() device: SyncDevice,
    @Param('id', ParseUUIDPipe) batchId: string,
    @Param('part', ParseIntPipe) part: number,
    @Req() request: Request,
  ): Promise<void> {
    await this.batches.savePart(
      device.no,
      batchId,
      part,
      partOf(request, part),
    );
  }

  @Post('batches/:id/commit')
  @HttpCode(HttpStatus.OK)
  async commit(
    @CurrentDevice() device: SyncDevice,
    @Param('id', ParseUUIDPipe) batchId: string,
    @Body() dto: CommitBatchDto,
  ): Promise<BatchResult> {
    const result = await this.merging.merge(device.no, batchId, dto);
    if (result.status === 'incomplete')
      throw new ConflictException({
        message: 'Some parts are missing',
        code: 'BATCH_INCOMPLETE',
      });
    return result;
  }
}
