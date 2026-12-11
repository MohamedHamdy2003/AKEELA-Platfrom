import { Module, OnModuleInit } from '@nestjs/common';
import { UsersModule } from '../users/users.module';
import { CustomersModule } from '../customers/customers.module';
import { RestaurantsModule } from '../restaurants/restaurants.module';
import { RestaurantsService } from '../restaurants/restaurants.service';
import { CatalogModule } from '../catalog/catalog.module';
import { CatalogService } from '../catalog/catalog.service';
import { ImagesService } from './images.service';
import { ImagesCleanupService } from './images-cleanup.service';
import { ImageUploadGuard } from './image-upload.guard';
import { ImagesController } from './images.controller';

@Module({
  imports: [UsersModule, CustomersModule, RestaurantsModule, CatalogModule],
  providers: [ImagesService, ImagesCleanupService, ImageUploadGuard],
  controllers: [ImagesController],
  exports: [ImagesCleanupService],
})
export class ImagesModule implements OnModuleInit {
  constructor(
    private readonly cleanup: ImagesCleanupService,
    private readonly restaurants: RestaurantsService,
    private readonly catalog: CatalogService,
  ) {}

  onModuleInit(): void {
    const deleteIfUnreferenced = (url: string | null | undefined) =>
      this.cleanup.deleteManagedImageIfUnreferenced(url);
    this.restaurants.registerImageCleanup(deleteIfUnreferenced);
    this.catalog.registerImageCleanup(deleteIfUnreferenced);
  }
}
