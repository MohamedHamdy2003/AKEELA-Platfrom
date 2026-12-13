import { Controller, Get, Header } from '@nestjs/common';
import { PublicRoute } from '../../common/http/public-route.decorator';
import { SupportService } from './support.service';

@PublicRoute()
@Controller('support')
export class SupportController {
  constructor(private readonly support: SupportService) {}

  @Get('phones')
  @Header('Cache-Control', 'public, max-age=60, stale-while-revalidate=120')
  async listPhones() {
    return {
      success: true,
      message: 'Support phones returned.',
      data: await this.support.listPublic(),
    };
  }
}
