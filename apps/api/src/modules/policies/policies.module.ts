import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { UsersModule } from '../users/users.module';
import { Policy } from './entities/policy.entity';
import { PolicySection } from './entities/policy-section.entity';
import { PoliciesService } from './policies.service';
import { PoliciesController } from './policies.controller';
import { AdminPoliciesController } from './admin-policies.controller';

@Module({
  imports: [TypeOrmModule.forFeature([Policy, PolicySection]), UsersModule],
  controllers: [PoliciesController, AdminPoliciesController],
  providers: [PoliciesService],
  exports: [PoliciesService],
})
export class PoliciesModule {}
