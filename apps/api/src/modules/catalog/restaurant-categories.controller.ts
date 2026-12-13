import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiError, reply } from '../../common/http/api-error';
import {
  AuthActor,
  CurrentActor,
} from '../../common/http/current-actor.decorator';
import { paginationMeta, resolvePagination } from '../users/admin.dto';
import {
  CreateCategoryDto,
  ListCategoriesQuery,
  UpdateCategoryDto,
  serializeCategory,
} from './catalog.dto';
import { CatalogService } from './catalog.service';

@Controller('restaurant/categories')
export class RestaurantCategoriesController {
  constructor(private readonly catalog: CatalogService) {}

  private assertRestaurant(actor: AuthActor): void {
    if (actor.role !== 'Restaurant') {
      throw new ApiError(403, 'FORBIDDEN', 'Restaurant access required.');
    }
  }

  @Get()
  async list(
    @CurrentActor() actor: AuthActor,
    @Query() query: ListCategoriesQuery,
  ) {
    this.assertRestaurant(actor);
    const restId = await this.catalog.resolveActiveRestaurantId(actor);
    const pagination = resolvePagination(query);
    const { items, total, productCounts } = await this.catalog.listCategories(
      restId,
      {
        skip: pagination.skip,
        take: pagination.take,
      },
    );
    return {
      success: true,
      message: 'Records returned.',
      data: items.map((c) =>
        serializeCategory(c, productCounts.get(c.cat_id.toString()) ?? 0),
      ),
      meta: paginationMeta(total, pagination.page, pagination.per_page),
    };
  }

  @Post()
  async create(
    @CurrentActor() actor: AuthActor,
    @Body() body: CreateCategoryDto,
  ) {
    this.assertRestaurant(actor);
    const restId = await this.catalog.resolveActiveRestaurantId(actor);
    const category = await this.catalog.createCategory(restId, body);
    return reply(serializeCategory(category, 0), 'Category created.');
  }

  @Patch(':cat_id')
  @HttpCode(200)
  async update(
    @CurrentActor() actor: AuthActor,
    @Param('cat_id') catId: string,
    @Body() body: UpdateCategoryDto,
  ) {
    this.assertRestaurant(actor);
    const restId = await this.catalog.resolveActiveRestaurantId(actor);
    const { category, productCount } = await this.catalog.updateCategory(
      restId,
      catId,
      body,
    );
    return reply(
      serializeCategory(category, productCount),
      'Category updated.',
    );
  }

  @Delete(':cat_id')
  @HttpCode(200)
  async remove(
    @CurrentActor() actor: AuthActor,
    @Param('cat_id') catId: string,
  ) {
    this.assertRestaurant(actor);
    const restId = await this.catalog.resolveActiveRestaurantId(actor);
    await this.catalog.deleteCategory(restId, catId);
    return reply(null, 'Category deleted.');
  }
}
