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
  Put,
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
  AddItemsDto,
  CancelItemDto,
  CancelOrderDto,
  ChangeOrderTypeDto,
  ChangeWaiterDto,
  CreateOrderDto,
  DiscountDto,
  HoldTableDto,
  LockOrderDto,
  MergeOrderDto,
  MoveOrderDto,
  OrderListQueryDto,
  PayOrderDto,
  ReopenOrderDto,
  UpdateOrderDto,
} from './dto/order.dto';
import { OrdersService } from './orders.service';
import { TableDraftsService } from './table-drafts.service';

@ApiTags('POS')
@Controller('pos')
export class PosController {
  constructor(
    private readonly orders: OrdersService,
    private readonly tableDrafts: TableDraftsService,
  ) {}

  @Get('board')
  @RequirePermissions(Permission.PosAccess)
  board(@CurrentUser() actor: AuthUser) {
    return this.orders.board(actor);
  }

  @Get('counters')
  @RequirePermissions(Permission.PosAccess)
  counters() {
    return this.orders.counters();
  }

  /**
   * «Стол занят — оформляется заказ»: the new-order screen sends this every
   * 30 s while it holds unsent lines for the table. `force` takes the table
   * over from a colleague («Снять блокировку стола»).
   */
  @Put('tables/:id/draft')
  @RequirePermissions(Permission.OrdersCreate)
  holdTable(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: HoldTableDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.tableDrafts.hold(id, dto, actor);
  }

  @Delete('tables/:id/draft')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions(Permission.PosAccess)
  releaseTable(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.tableDrafts.release(id, actor);
  }
}

@ApiTags('Orders')
@Controller('orders')
export class OrdersController {
  constructor(private readonly orders: OrdersService) {}

  @Get()
  @RequirePermissions(Permission.PosAccess)
  list(@Query() query: OrderListQueryDto, @CurrentUser() actor: AuthUser) {
    return this.orders.list(query, actor);
  }

  /** A colleague's order needs «Управление чужими столами» or the reports. */
  @Get(':id')
  @RequireAnyPermission(Permission.PosAccess, Permission.ReportsView)
  getOne(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.orders.getForViewer(id, actor);
  }

  /** «Просмотр заказа»: the contents; the sums only of one's own order. */
  @Get(':id/preview')
  @RequirePermissions(Permission.PosAccess)
  preview(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.orders.preview(id, actor);
  }

  /** «История сервиса» — who did what with the order, oldest first. */
  @Get(':id/history')
  @RequireAnyPermission(Permission.PosAccess, Permission.ReportsView)
  history(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.orders.history(id, actor);
  }

  @Post()
  @RequirePermissions(Permission.OrdersCreate)
  create(@Body() dto: CreateOrderDto, @CurrentUser() actor: AuthUser) {
    return this.orders.create(dto, actor);
  }

  @Post(':id/items')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(Permission.OrdersEdit)
  addItems(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: AddItemsDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.orders.addItems(id, dto, actor);
  }

  @Post(':id/items/:itemId/cancel')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(Permission.OrdersCancelItems)
  cancelItem(
    @Param('id', ParseIntPipe) id: number,
    @Param('itemId', ParseIntPipe) itemId: number,
    @Body() dto: CancelItemDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.orders.cancelItem(id, itemId, dto, actor);
  }

  @Patch(':id')
  @RequirePermissions(Permission.OrdersEdit)
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateOrderDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.orders.update(id, dto, actor);
  }

  /** Handing the order to another waiter — «Управление чужими столами». */
  @Post(':id/waiter')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(Permission.OrdersManageAll)
  changeWaiter(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ChangeWaiterDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.orders.changeWaiter(id, dto, actor);
  }

  @Post(':id/move')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(Permission.OrdersTransfer)
  move(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: MoveOrderDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.orders.moveToTable(id, dto, actor);
  }

  @Post(':id/merge')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(Permission.OrdersTransfer)
  merge(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: MergeOrderDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.orders.merge(id, dto, actor);
  }

  @Post(':id/discount')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(Permission.OrdersDiscount)
  discount(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: DiscountDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.orders.applyDiscount(id, dto, actor);
  }

  @Post(':id/precheck')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(Permission.OrdersPrint)
  precheck(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.orders.precheck(id, actor);
  }

  /**
   * The receipt of a paid order was printed (the browser prints) — adds it to
   * the order's print history. From the POS after payment and from reports.
   */
  @Post(':id/receipt-print')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(Permission.OrdersPrint)
  receiptPrint(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.orders.recordReceiptPrint(id, actor);
  }

  @Post(':id/pay')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(Permission.OrdersPay)
  pay(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: PayOrderDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.orders.pay(id, dto, actor);
  }

  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(Permission.OrdersCancel)
  cancel(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: CancelOrderDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.orders.cancel(id, dto, actor);
  }

  /** «Восстановить заказ»: a paid (payments reversed) or a cancelled order. */
  @Post(':id/reopen')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(Permission.OrdersReopen)
  reopen(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ReopenOrderDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.orders.reopen(id, dto, actor);
  }

  @Post(':id/type')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(Permission.OrdersChangeType)
  changeType(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ChangeOrderTypeDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.orders.changeType(id, dto, actor);
  }

  /**
   * «Блокировка стола»: the order screen takes it and renews it every 30 s;
   * `force` takes over a colleague's lock («Снять блокировку стола»).
   */
  @Post(':id/lock')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(Permission.PosAccess)
  lock(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: LockOrderDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.orders.lock(id, dto, actor);
  }

  @Delete(':id/lock')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions(Permission.PosAccess)
  unlock(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.orders.unlock(id, actor);
  }
}
