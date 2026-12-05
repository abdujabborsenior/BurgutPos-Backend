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
  CancelExpenseDto,
  CreateCompanyExpenseDto,
  CreateCompanyGoodsDto,
  CreateMealExpenseDto,
  ExpenseListQueryDto,
  SettleOrderExpenseDto,
} from './dto/expense.dto';
import { ExpensesService } from './expenses.service';

/**
 * «Расходы». The finer rules (whose meal, which kind) live in the service:
 * an employee without «Финансы» works only with his own staff meals.
 */
@ApiTags('Expenses')
@Controller('expenses')
export class ExpensesController {
  constructor(private readonly expenses: ExpensesService) {}

  @Get()
  @RequireAnyPermission(Permission.FinanceManage, Permission.OrdersCreate)
  list(@Query() query: ExpenseListQueryDto, @CurrentUser() actor: AuthUser) {
    return this.expenses.list(query, actor);
  }

  /** «Расход компании»: who took how much from the drawer (cash) or by card. */
  @Post('company')
  @RequirePermissions(Permission.FinanceManage)
  createCompany(
    @Body() dto: CreateCompanyExpenseDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.expenses.createCompany(dto, actor);
  }

  /** Goods that can be taken from the stock (ingredients, goods of the menu). */
  @Get('goods')
  @RequirePermissions(Permission.FinanceManage)
  goodsOptions() {
    return this.expenses.goodsOptions();
  }

  /** «Расход компании» товаром: who took what from the stock and what for. */
  @Post('company/goods')
  @RequirePermissions(Permission.FinanceManage)
  createCompanyGoods(
    @Body() dto: CreateCompanyGoodsDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.expenses.createCompanyGoods(dto, actor);
  }

  /** «Расход сотрудника» / «Расход шефа»: dishes from the menu. */
  @Post('meals')
  @RequireAnyPermission(Permission.FinanceManage, Permission.OrdersCreate)
  createMeal(
    @Body() dto: CreateMealExpenseDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.expenses.createMeal(dto, actor);
  }

  /** «Списать на расход»: closes an open order as a staff / boss meal. */
  @Post('orders/:orderId')
  @RequirePermissions(Permission.OrdersPay, Permission.FinanceManage)
  settleOrder(
    @Param('orderId', ParseIntPipe) orderId: number,
    @Body() dto: SettleOrderExpenseDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.expenses.settleOrder(orderId, dto, actor);
  }

  @Post(':id/cancel')
  @RequirePermissions(Permission.FinanceManage)
  cancel(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: CancelExpenseDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.expenses.cancel(id, dto, actor);
  }
}
