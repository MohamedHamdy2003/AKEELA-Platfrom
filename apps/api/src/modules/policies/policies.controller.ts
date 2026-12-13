import { Controller, Get, Header, Param, Query } from '@nestjs/common';
import { PublicRoute } from '../../common/http/public-route.decorator';
import { ListPublicPoliciesQuery } from './policies.dto';
import { PoliciesService } from './policies.service';

@PublicRoute()
@Controller('policies')
export class PoliciesController {
  constructor(private readonly policies: PoliciesService) {}

  @Get()
  @Header('Cache-Control', 'public, max-age=60, stale-while-revalidate=120')
  async list(@Query() query: ListPublicPoliciesQuery) {
    return {
      success: true,
      message: 'Policies returned.',
      data: await this.policies.listPublic(query),
    };
  }

  @Get(':slug')
  @Header('Cache-Control', 'public, max-age=60, stale-while-revalidate=120')
  async details(@Param('slug') slug: string) {
    return {
      success: true,
      message: 'Policy returned.',
      data: await this.policies.getPublicBySlug(slug),
    };
  }
}
