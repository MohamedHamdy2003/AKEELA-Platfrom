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
  CreatePolicyDto,
  CreatePolicySectionDto,
  ListAdminPoliciesQuery,
  UpdatePolicyDto,
  UpdatePolicySectionDto,
} from './policies.dto';
import { PoliciesService } from './policies.service';

@Controller('admin/policies')
export class AdminPoliciesController {
  constructor(private readonly policies: PoliciesService) {}

  @Get()
  async list(
    @CurrentActor() actor: AuthActor,
    @Query() query: ListAdminPoliciesQuery,
  ) {
    return {
      success: true,
      message: 'Policies returned.',
      data: await this.policies.listAdmin(actor, query),
    };
  }

  @Get(':policy_id')
  async details(
    @CurrentActor() actor: AuthActor,
    @Param('policy_id') policyId: string,
  ) {
    return {
      success: true,
      message: 'Policy returned.',
      data: await this.policies.getAdminById(actor, policyId),
    };
  }

  @Post()
  @HttpCode(201)
  async create(
    @CurrentActor() actor: AuthActor,
    @Body() input: CreatePolicyDto,
  ) {
    return {
      success: true,
      message: 'Policy created.',
      data: await this.policies.createPolicy(actor, input),
    };
  }

  @Patch(':policy_id')
  async update(
    @CurrentActor() actor: AuthActor,
    @Param('policy_id') policyId: string,
    @Body() input: UpdatePolicyDto,
  ) {
    return {
      success: true,
      message: 'Policy updated.',
      data: await this.policies.updatePolicy(actor, policyId, input),
    };
  }

  @Delete(':policy_id')
  async remove(
    @CurrentActor() actor: AuthActor,
    @Param('policy_id') policyId: string,
  ) {
    return {
      success: true,
      message: 'Policy deleted.',
      data: await this.policies.deletePolicy(actor, policyId),
    };
  }

  @Post(':policy_id/sections')
  @HttpCode(201)
  async addSection(
    @CurrentActor() actor: AuthActor,
    @Param('policy_id') policyId: string,
    @Body() input: CreatePolicySectionDto,
  ) {
    return {
      success: true,
      message: 'Policy clause added.',
      data: await this.policies.addSection(actor, policyId, input),
    };
  }

  @Patch(':policy_id/sections/:section_id')
  async updateSection(
    @CurrentActor() actor: AuthActor,
    @Param('policy_id') policyId: string,
    @Param('section_id') sectionId: string,
    @Body() input: UpdatePolicySectionDto,
  ) {
    return {
      success: true,
      message: 'Policy clause updated.',
      data: await this.policies.updateSection(
        actor,
        policyId,
        sectionId,
        input,
      ),
    };
  }

  @Delete(':policy_id/sections/:section_id')
  async removeSection(
    @CurrentActor() actor: AuthActor,
    @Param('policy_id') policyId: string,
    @Param('section_id') sectionId: string,
  ) {
    return {
      success: true,
      message: 'Policy clause deleted.',
      data: await this.policies.deleteSection(actor, policyId, sectionId),
    };
  }
}
