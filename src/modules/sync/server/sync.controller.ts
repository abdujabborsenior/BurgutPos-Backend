import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Permission } from '../../../common/constants/permissions';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import {
  RequireAnyPermission,
  RequirePermissions,
} from '../../../common/decorators/permissions.decorator';
import type { AuthUser } from '../../../common/types/auth-user';
import {
  ConflictListQueryDto,
  RegisterDeviceDto,
  RenameDeviceDto,
} from '../dto/sync.dto';
import { SyncConflictsService } from './sync-conflicts.service';
import { SyncDevicesService } from './sync-devices.service';

/** For people: the linked computers and what they did differently. */
@ApiTags('Sync')
@Controller('sync')
export class SyncController {
  constructor(
    private readonly devices: SyncDevicesService,
    private readonly conflicts: SyncConflictsService,
  ) {}

  @Get('devices')
  @RequirePermissions(Permission.SettingsManage)
  listDevices() {
    return this.devices.list();
  }

  /**
   * The computer gets a full copy of the database, so linking it is for those
   * who run the place. The program does it by itself when one of them signs in.
   */
  @Post('devices')
  @RequirePermissions(Permission.SettingsManage)
  register(@Body() dto: RegisterDeviceDto, @CurrentUser() actor: AuthUser) {
    return this.devices.register(dto, actor);
  }

  @Patch('devices/:no')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions(Permission.SettingsManage)
  rename(
    @Param('no', ParseIntPipe) no: number,
    @Body() dto: RenameDeviceDto,
  ): Promise<void> {
    return this.devices.rename(no, dto);
  }

  @Delete('devices/:no')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions(Permission.SettingsManage)
  revoke(
    @Param('no', ParseIntPipe) no: number,
    @CurrentUser() actor: AuthUser,
  ): Promise<void> {
    return this.devices.revoke(no, actor);
  }

  @Get('conflicts')
  @RequireAnyPermission(
    Permission.SettingsManage,
    Permission.ShiftsManage,
    Permission.AuditView,
  )
  listConflicts(@Query() query: ConflictListQueryDto) {
    return this.conflicts.list(query);
  }

  @Get('conflicts/count')
  @RequireAnyPermission(
    Permission.SettingsManage,
    Permission.ShiftsManage,
    Permission.AuditView,
  )
  countConflicts() {
    return this.conflicts.countOpen();
  }

  @Post('conflicts/:id/resolve')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequireAnyPermission(
    Permission.SettingsManage,
    Permission.ShiftsManage,
    Permission.AuditView,
  )
  resolve(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() actor: AuthUser,
  ): Promise<void> {
    return this.conflicts.resolve(id, actor);
  }
}
