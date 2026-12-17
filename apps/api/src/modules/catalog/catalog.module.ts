import { Module, OnModuleInit } from '@nestjs/common';
import { UsersModule } from '../users/users.module';
import { UsersService } from '../users/users.service';
import { RestaurantsModule } from '../restaurants/restaurants.module';
import { RestaurantsService } from '../restaurants/restaurants.service';
import { CatalogService } from './catalog.service';
import { OfferExpirationScheduler } from './offer-expiration.scheduler';
import { RestaurantCategoriesController } from './restaurant-categories.controller';
import { RestaurantProductsController } from './restaurant-products.controller';
import { RestaurantAddonsController } from './restaurant-addons.controller';
import { RestaurantOffersController } from './restaurant-offers.controller';
import { PublicMenuController } from './public-menu.controller';
import { PublicOffersController } from './public-offers.controller';
import { PublicSearchController } from './public-search.controller';
import { OffersFeedService } from './offers-feed.service';
import { RestaurantsFeedService } from './restaurants-feed.service';
import { CatalogSearchService } from './search.service';

@Module({
  imports: [UsersModule, RestaurantsModule],
  controllers: [
    RestaurantCategoriesController,
    RestaurantProductsController,
    RestaurantAddonsController,
    RestaurantOffersController,
    PublicMenuController,
    PublicOffersController,
    PublicSearchController,
  ],
  providers: [
    CatalogService,
    CatalogSearchService,
    OffersFeedService,
    RestaurantsFeedService,
    OfferExpirationScheduler,
  ],
  exports: [
    CatalogService,
    CatalogSearchService,
    OffersFeedService,
    RestaurantsFeedService,
  ],
})
export class CatalogModule implements OnModuleInit {
  constructor(
    private readonly users: UsersService,
    private readonly restaurants: RestaurantsService,
    private readonly catalog: CatalogService,
    private readonly offersFeed: OffersFeedService,
    private readonly restaurantsFeed: RestaurantsFeedService,
    private readonly searchService: CatalogSearchService,
  ) {}

  onModuleInit(): void {
    const invalidateGlobalFeedsAndSearch = () => {
      this.offersFeed.invalidate();
      this.restaurantsFeed.invalidate();
      this.searchService.invalidate();
    };
    const invalidateAllPublic = (restId?: string) => {
      invalidateGlobalFeedsAndSearch();
      this.catalog.invalidatePublicCache(restId);
    };
    this.restaurants.registerFeedInvalidator(invalidateAllPublic);
    this.catalog.registerFeedInvalidator(invalidateGlobalFeedsAndSearch);
    this.users.registerUserActivityHook((_userId, role) => {
      if (role === 'Restaurant') {
        invalidateAllPublic();
      }
    });
  }
}
