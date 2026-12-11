import { Module } from '@nestjs/common';
import { UsersModule } from '../users/users.module';
import { CustomerAddressesController } from './customer-addresses.controller';
import { CustomersService } from './customers.service';

@Module({
  imports: [UsersModule],
  controllers: [CustomerAddressesController],
  providers: [CustomersService],
  exports: [CustomersService],
})
export class CustomersModule {}
