import { Controller, Get, Header, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { PublicRoute } from '../../common/http/public-route.decorator';
import { resolveClientFeedKey } from '../../common/ranking/probabilistic-ranker';
import { paginationMeta, resolvePagination } from '../users/admin.dto';
import { ListPublicOffersFeedQuery } from './offers-feed.dto';
import { OffersFeedService } from './offers-feed.service';

@Controller('offers')
@PublicRoute()
export class PublicOffersController {
  constructor(private readonly offersFeed: OffersFeedService) {}

  @Get()
  @Header('Cache-Control', 'private, no-cache')
  async list(@Query() query: ListPublicOffersFeedQuery, @Req() req: Request) {
    const pagination = resolvePagination(query);
    const { items, total } = await this.offersFeed.listPublicOffersFeed({
      skip: pagination.skip,
      take: pagination.take,
      openOnly: query.open_only,
      clientKey: resolveClientFeedKey(req),
    });
    return {
      success: true,
      message: 'Records returned.',
      data: items,
      meta: paginationMeta(total, pagination.page, pagination.per_page),
    };
  }
}
