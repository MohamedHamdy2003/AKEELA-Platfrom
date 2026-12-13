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
  CreateOfferDto,
  ListOffersQuery,
  UpdateOfferDto,
  serializeOffer,
} from './catalog.dto';
import { CatalogService } from './catalog.service';

@Controller('restaurant/offers')
export class RestaurantOffersController {
  constructor(private readonly catalog: CatalogService) {}

  private assertRestaurant(actor: AuthActor): void {
    if (actor.role !== 'Restaurant') {
      throw new ApiError(403, 'FORBIDDEN', 'Restaurant access required.');
    }
  }

  @Get()
  async list(
    @CurrentActor() actor: AuthActor,
    @Query() query: ListOffersQuery,
  ) {
    this.assertRestaurant(actor);
    const restId = await this.catalog.resolveActiveRestaurantId(actor);
    const pagination = resolvePagination(query);
    const { items, total } = await this.catalog.listOffers(restId, {
      skip: pagination.skip,
      take: pagination.take,
    });
    return {
      success: true,
      message: 'Records returned.',
      data: items.map(serializeOffer),
      meta: paginationMeta(total, pagination.page, pagination.per_page),
    };
  }

  @Post()
  async create(@CurrentActor() actor: AuthActor, @Body() body: CreateOfferDto) {
    this.assertRestaurant(actor);
    const restId = await this.catalog.resolveActiveRestaurantId(actor);
    const offer = await this.catalog.createOffer(restId, body);
    return reply(serializeOffer(offer), 'Offer created.');
  }

  @Patch(':offer_id')
  @HttpCode(200)
  async update(
    @CurrentActor() actor: AuthActor,
    @Param('offer_id') offerId: string,
    @Body() body: UpdateOfferDto,
  ) {
    this.assertRestaurant(actor);
    const restId = await this.catalog.resolveActiveRestaurantId(actor);
    const offer = await this.catalog.updateOffer(restId, offerId, body);
    return reply(serializeOffer(offer), 'Offer updated.');
  }

  @Delete(':offer_id')
  @HttpCode(200)
  async remove(
    @CurrentActor() actor: AuthActor,
    @Param('offer_id') offerId: string,
  ) {
    this.assertRestaurant(actor);
    const restId = await this.catalog.resolveActiveRestaurantId(actor);
    await this.catalog.deleteOffer(restId, offerId);
    return reply(null, 'Offer deleted.');
  }
}
