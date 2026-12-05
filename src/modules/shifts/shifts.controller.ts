import {
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Post,
  Query,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Permission } from '../../common/constants/permissions';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import {
  RequireAnyPermission,
  RequirePermissions,
} from '../../common/decorators/permissions.decorator';
import type { AuthUser } from '../../common/types/auth-user';
import {
  CashOperationDto,
  CashOperationListQueryDto,
  CloseShiftDto,
  OpenShiftDto,
  ShiftListQueryDto,
} from './dto/shift.dto';
import { ShiftsService } from './shifts.service';

/** Who may look at shifts: whoever runs them, handles the cash or reads reports. */
const SHIFT_READERS = [
  Permission.ShiftsManage,
  Permission.FinanceManage,
  Permission.ReportsView,
] as const;

@ApiTags('Shifts')
@Controller('shifts')
export class ShiftsController {
  constructor(private readonly shifts: ShiftsService) {}

  /** Any signed-in user: the POS must know whether a shift is open. */
  @Get('current/status')
  currentStatus() {
    return this.shifts.currentStatus();
  }

  @Get('current')
  @RequireAnyPermission(...SHIFT_READERS)
  current() {
    return this.shifts.current();
  }

  @Post('open')
  @RequirePermissions(Permission.ShiftsManage)
  open(@Body() dto: OpenShiftDto, @CurrentUser() actor: AuthUser) {
    return this.shifts.open(dto, actor);
  }

  @Post('current/close')
  @RequirePermissions(Permission.ShiftsManage)
  close(@Body() dto: CloseShiftDto, @CurrentUser() actor: AuthUser) {
    return this.shifts.close(dto, actor);
  }

  /** «Финансы»: приход / расход наличных в открытой смене. */
  @Post('current/cash-operations')
  @RequirePermissions(Permission.FinanceManage)
  cashOperation(@Body() dto: CashOperationDto, @CurrentUser() actor: AuthUser) {
    return this.shifts.addCashOperation(dto, actor);
  }

  @Get()
  @RequireAnyPermission(...SHIFT_READERS)
  list(@Query() query: ShiftListQueryDto) {
    return this.shifts.list(query);
  }

  @Get(':id')
  @RequireAnyPermission(...SHIFT_READERS)
  getOne(@Param('id', ParseIntPipe) id: number) {
    return this.shifts.getById(id);
  }
}

@ApiTags('Finance')
@Controller('finance')
@RequirePermissions(Permission.FinanceManage)
export class FinanceController {
  constructor(private readonly shifts: ShiftsService) {}

  /** Кассовые операции за период: приход, расход и сальдо. */
  @Get('operations')
  operations(@Query() query: CashOperationListQueryDto) {
    return this.shifts.listCashOperations(query);
  }
}
