import { Module } from '@nestjs/common';
import { OrdersModule } from '../orders/orders.module';
import { PaymentMethodsModule } from '../payment-methods/payment-methods.module';
import { ReportsModule } from '../reports/reports.module';
import { ShiftsModule } from '../shifts/shifts.module';
import { StockModule } from '../stock/stock.module';
import { UsersModule } from '../users/users.module';
import { ExpensesController } from './expenses.controller';
import { ExpensesService } from './expenses.service';
import { ExpensesRepository } from './repo/expenses.repository';

@Module({
  imports: [
    OrdersModule,
    ShiftsModule,
    StockModule,
    PaymentMethodsModule,
    UsersModule,
    ReportsModule,
  ],
  controllers: [ExpensesController],
  providers: [ExpensesService, ExpensesRepository],
})
export class ExpensesModule {}
