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
import {
  AuthActor,
  CurrentActor,
} from '../../common/http/current-actor.decorator';
import {
  CreateSupportPhoneDto,
  ListAdminSupportPhonesQuery,
  UpdateSupportPhoneDto,
} from './support.dto';
import { SupportService } from './support.service';

@Controller('admin/support/phones')
export class AdminSupportController {
  constructor(private readonly support: SupportService) {}

  @Get()
  async list(
    @CurrentActor() actor: AuthActor,
    @Query() query: ListAdminSupportPhonesQuery,
  ) {
    return {
      success: true,
      message: 'Support phones returned.',
      data: await this.support.listAdmin(actor, query),
    };
  }

  @Post()
  @HttpCode(201)
  async create(
    @CurrentActor() actor: AuthActor,
    @Body() input: CreateSupportPhoneDto,
  ) {
    return {
      success: true,
      message: 'Support phone added.',
      data: await this.support.create(actor, input),
    };
  }

  @Patch(':phone_id')
  async update(
    @CurrentActor() actor: AuthActor,
    @Param('phone_id') phoneId: string,
    @Body() input: UpdateSupportPhoneDto,
  ) {
    return {
      success: true,
      message: 'Support phone updated.',
      data: await this.support.update(actor, phoneId, input),
    };
  }

  @Delete(':phone_id')
  async remove(
    @CurrentActor() actor: AuthActor,
    @Param('phone_id') phoneId: string,
  ) {
    return {
      success: true,
      message: 'Support phone deleted.',
      data: await this.support.remove(actor, phoneId),
    };
  }
}
