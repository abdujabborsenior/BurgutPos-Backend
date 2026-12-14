import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { Public } from '../../../common/decorators/public.decorator';
import {
  LeaderDto,
  LinkDto,
  ReachedQueryDto,
  StatusQueryDto,
} from '../dto/local.dto';
import { ControlKeyGuard } from './control-key.guard';
import { DeviceEngine } from './device-engine.service';
import type { EngineStatus } from './engine-status';

const STATUS_WAIT_MS = 25_000;

/** For the desktop program on this computer. */
@ApiExcludeController()
@Controller('sync/local')
@Public()
@UseGuards(ControlKeyGuard)
export class LocalController {
  constructor(private readonly engine: DeviceEngine) {}

  @Post('link')
  @HttpCode(HttpStatus.OK)
  async link(@Body() dto: LinkDto): Promise<EngineStatus> {
    await this.engine.link(
      dto.deviceNo !== null && dto.token !== null
        ? { deviceNo: dto.deviceNo, token: dto.token }
        : null,
    );
    return this.engine.status;
  }

  @Get('status')
  status(@Query() { after }: StatusQueryDto): Promise<EngineStatus> {
    return this.engine.statusAfter(after ?? 0, STATUS_WAIT_MS);
  }

  /** A request did not reach the server: is the connection gone? */
  @Post('suspect')
  @HttpCode(HttpStatus.OK)
  suspect(): Promise<EngineStatus> {
    return this.engine.suspect();
  }

  /** The computer of the restaurant to work together with while there is no internet. */
  @Post('leader')
  @HttpCode(HttpStatus.OK)
  leader(@Body() { deviceNo, url }: LeaderDto): EngineStatus {
    this.engine.setLeader(
      deviceNo !== null && url !== null ? { deviceNo, url } : null,
    );
    return this.engine.status;
  }

  @Get('reached')
  async reached(
    @Query() query: ReachedQueryDto,
  ): Promise<{ reached: boolean }> {
    return { reached: await this.engine.reached(query.seq, query.wait) };
  }
}
