import {
  Check,
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { StockItemType, StockLocation } from '../../../common/constants/enums';
import {
  moneyColumn,
  quantityColumn,
} from '../../../database/decimal.transformer';
import { Ingredient } from '../../ingredients/entities/ingredient.entity';
import { Dish } from '../../menu/entities/dish.entity';
import { Expense } from './expense.entity';

/**
 * One line of «Расход компании» товаром: what was taken from the stock,
 * from where and how much, with its cost at that moment (name, unit and cost
 * are copied, so history never changes with the catalogue).
 */
@Entity('expense_items')
@Check('chk_expense_items_quantity', `"quantity" > 0`)
@Check(
  'chk_expense_items_item',
  `("item_type" = 'DISH' AND "dish_id" IS NOT NULL AND "ingredient_id" IS NULL AND "location" IS NOT NULL)
   OR ("item_type" = 'INGREDIENT' AND "ingredient_id" IS NOT NULL AND "dish_id" IS NULL AND "location" IS NULL)`,
)
export class ExpenseItem {
  @PrimaryGeneratedColumn()
  id: number;

  @Index('ix_expense_items_expense')
  @Column({ type: 'int' })
  expenseId: number;

  @ManyToOne(() => Expense, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'expense_id' })
  expense: Expense;

  @Column({ type: 'enum', enum: StockItemType, enumName: 'stock_item_type' })
  itemType: StockItemType;

  @Column({ type: 'int', nullable: true })
  dishId: number | null;

  @ManyToOne(() => Dish, { nullable: true, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'dish_id' })
  dish: Dish | null;

  @Column({ type: 'int', nullable: true })
  ingredientId: number | null;

  @ManyToOne(() => Ingredient, { nullable: true, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'ingredient_id' })
  ingredient: Ingredient | null;

  /** Goods from the menu: taken from sale or from the warehouse. */
  @Column({
    type: 'enum',
    enum: StockLocation,
    enumName: 'stock_location',
    nullable: true,
  })
  location: StockLocation | null;

  @Column({ type: 'varchar', length: 150 })
  name: string;

  /** Unit code of the dish (PCS, KG…) or of the ingredient (G, ML…). */
  @Column({ type: 'varchar', length: 10 })
  unit: string;

  @Column(quantityColumn)
  quantity: number;

  @Column(moneyColumn)
  unitCost: number;

  @Column(moneyColumn)
  total: number;
}
