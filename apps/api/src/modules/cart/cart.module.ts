import { Module, OnModuleInit } from '@nestjs/common';
import { CustomersModule } from '../customers/customers.module';
import { CatalogModule } from '../catalog/catalog.module';
import { CatalogService } from '../catalog/catalog.service';
import { RestaurantsModule } from '../restaurants/restaurants.module';
import { CartService } from './cart.service';
import { CartController } from './cart.controller';

@Module({
  imports: [CustomersModule, CatalogModule, RestaurantsModule],
  providers: [CartService],
  controllers: [CartController],
  exports: [CartService],
})
export class CartModule implements OnModuleInit {
  constructor(
    private readonly catalog: CatalogService,
    private readonly cart: CartService,
  ) {}

  onModuleInit(): void {
    this.catalog.registerBeforeAddonDelete((restId, addonId, manager) =>
      this.cart.removeCartItemsUsingAddon(restId, addonId, manager),
    );
    this.catalog.registerBeforeOfferDelete((restId, offerId, manager) =>
      this.cart.removeCartItemsUsingOffer(restId, offerId, manager),
    );
  }
}
