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
import { DeviceEngine } from '../device/device-engine.service';
import { LocalWrites } from '../device/local-writes';
import { IslandHelloDto, IslandLogQueryDto } from '../dto/island.dto';
import { CommitBatchDto } from '../dto/sync.dto';
import { SyncMergeRepository } from '../repo/sync-merge.repository';
import { partOf, streamLines } from '../server/batches';
import { OfflineMergeService } from '../server/offline-merge.service';
import type { BatchResult, IslandPage } from '../wire';
import { assertLeading, IslandGuard, PeerNo } from './island.guard';
import { IslandService } from './island.service';

/**
 * For the other computers of the restaurant while there is no internet: they
 * work on this computer's copy, bring it what they did alone, and follow its
 * log (see `IslandHello`).
 */
@ApiExcludeController()
@Controller('sync/island')
@Public()
export class IslandController {
  constructor(
    private readonly island: IslandService,
    private readonly merging: OfflineMergeService,
    private readonly batches: SyncMergeRepository,
    private readonly engine: DeviceEngine,
    private readonly writes: LocalWrites,
  ) {}

  @Get('health')
  health(): { status: 'ok' } {
    return { status: 'ok' };
  }

  @Post('hello')
  @HttpCode(HttpStatus.OK)
  hello(@Body() words: IslandHelloDto) {
    return this.island.hello(words);
  }

  @Get('log')
  @UseGuards(IslandGuard)
  log(
    @Query() { after, wait }: IslandLogQueryDto,
    @Res({ passthrough: true }) response: Response,
  ): Promise<IslandPage> {
    let gone = false;
    response.on('close', () => (gone = true));
    return this.island.log(after, (wait ?? 0) * 1000, () => gone);
  }

  @Get('clone')
  @UseGuards(IslandGuard)
  clone(@Res() response: Response): Promise<void> {
    return streamLines(this.island.clone(), response);
  }

  @Put('batches/:id/parts/:part')
  @UseGuards(IslandGuard)
  @HttpCode(HttpStatus.NO_CONTENT)
  async savePart(
    @PeerNo() peerNo: number,
    @Param('id', ParseUUIDPipe) batchId: string,
    @Param('part', ParseIntPipe) part: number,
    @Req() request: Request,
  ): Promise<void> {
    await this.batches.savePart(peerNo, batchId, part, partOf(request, part));
  }

  @Post('batches/:id/commit')
  @UseGuards(IslandGuard)
  @HttpCode(HttpStatus.OK)
  async commit(
    @PeerNo() peerNo: number,
    @Param('id', ParseUUIDPipe) batchId: string,
    @Body() dto: CommitBatchDto,
  ): Promise<BatchResult> {
    // Counted as a person's action: this computer does not leave for the
    // server before it is finished.
    assertLeading(this.engine);
    const finished = this.writes.begin();
    try {
      const result = await this.merging.merge(peerNo, batchId, dto);
      if (result.status === 'incomplete')
        throw new ConflictException({
          message: 'Some parts are missing',
          code: 'BATCH_INCOMPLETE',
        });
      return result;
    } finally {
      finished();
    }
  }
}
