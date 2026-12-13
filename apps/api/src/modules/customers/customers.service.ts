import { Injectable } from '@nestjs/common';
import { DataSource, EntityManager, In } from 'typeorm';
import { CustomerProfile } from './entities/customer-profile.entity';
import { CustomerAddress } from './entities/customer-address.entity';
import {
  CreateAddressDto,
  UpdateAddressDto,
  serializeAddress,
  AddressResponse,
} from './customers.dto';
import { ApiError } from '../../common/http/api-error';
import { UsersService } from '../users/users.service';

@Injectable()
export class CustomersService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly users: UsersService,
  ) {}

  async lockForCart(
    userId: string,
    manager: EntityManager,
    options?: { allowUnverified?: boolean },
  ): Promise<void> {
    // Always lock users before customer_profiles (matching AuthService.deleteMe lock order)
    // and re-verify account activity/deletion inside the transaction.
    const account = await this.users.byId(userId, manager, 'share');
    if (
      !account ||
      account.role !== 'Customer' ||
      !account.is_active ||
      account.deleted_at !== null ||
      (!options?.allowUnverified && !account.email_verified_at)
    ) {
      throw new ApiError(
        403,
        'FORBIDDEN',
        'An active verified customer account is required.',
      );
    }
    const customer = await manager
      .getRepository(CustomerProfile)
      .createQueryBuilder('c')
      .where('c.user_id = :userId', { userId })
      .setLock('for_no_key_update')
      .getOne();
    if (!customer)
      throw new ApiError(403, 'FORBIDDEN', 'Customer access required.');
  }

  async assertExists(userId: string, manager: EntityManager): Promise<void> {
    const account = await this.users.byId(userId, manager);
    if (
      !account ||
      account.role !== 'Customer' ||
      !account.is_active ||
      account.deleted_at !== null ||
      !account.email_verified_at
    ) {
      throw new ApiError(
        403,
        'FORBIDDEN',
        'An active verified customer account is required.',
      );
    }
    const exists = await manager
      .getRepository(CustomerProfile)
      .existsBy({ user_id: userId });
    if (!exists)
      throw new ApiError(403, 'FORBIDDEN', 'Customer access required.');
  }

  async deliveryAddress(
    userId: string,
    addressId: string,
    manager: EntityManager,
  ) {
    const address = await manager.getRepository(CustomerAddress).findOneBy({
      user_id: userId,
      address_id: addressId,
    });
    if (!address)
      throw new ApiError(404, 'NOT_FOUND', 'Delivery address not found.');
    return {
      address_line: address.address_line,
      longitude: address.longitude,
      latitude: address.latitude,
    };
  }

  async create(userId: string, manager: EntityManager) {
    return manager
      .getRepository(CustomerProfile)
      .save(manager.getRepository(CustomerProfile).create({ user_id: userId }));
  }

  async profile(userId: string, manager = this.dataSource.manager) {
    return manager
      .getRepository(CustomerProfile)
      .findOneBy({ user_id: userId });
  }

  async profilesByUserIds(
    userIds: string[],
    manager = this.dataSource.manager,
  ): Promise<Map<string, CustomerProfile>> {
    if (!userIds.length) return new Map();
    const rows = await manager
      .getRepository(CustomerProfile)
      .findBy({ user_id: In([...new Set(userIds)]) });
    return new Map(rows.map((row) => [row.user_id, row]));
  }

  async setAvatar(
    userId: string,
    url: string | null,
    manager: EntityManager,
  ): Promise<string | null> {
    const repo = manager.getRepository(CustomerProfile);
    const current = await repo
      .createQueryBuilder('c')
      .where('c.user_id = :userId', { userId })
      .setLock('for_no_key_update')
      .getOne();
    if (!current)
      throw new ApiError(403, 'FORBIDDEN', 'Customer access required.');
    const previousUrl = current.cus_avatar_url ?? null;
    if (previousUrl !== url) {
      await repo.update({ user_id: userId }, { cus_avatar_url: url });
    }
    return previousUrl;
  }

  async isAvatarReferenced(filename: string): Promise<boolean> {
    const rows = (await this.dataSource
      .getRepository(CustomerProfile)
      .createQueryBuilder('c')
      .select('1', 'found')
      .where('c.cus_avatar_url IS NOT NULL')
      .andWhere('LOWER(c.cus_avatar_url) LIKE :suffix', {
        suffix: `%/images/${filename.toLowerCase()}%`,
      })
      .limit(1)
      .getRawMany()) as unknown[];
    return rows.length > 0;
  }

  async referencedAvatarUrls(): Promise<string[]> {
    const rows = await this.dataSource
      .getRepository(CustomerProfile)
      .createQueryBuilder('c')
      .select('c.cus_avatar_url', 'url')
      .where('c.cus_avatar_url IS NOT NULL')
      .getRawMany<{ url: string }>();
    return rows.map((row) => row.url);
  }

  async listAddresses(
    userId: string,
    options: { skip: number; take: number },
  ): Promise<{ items: AddressResponse[]; total: number }> {
    const [addresses, total] = await this.dataSource
      .getRepository(CustomerAddress)
      .findAndCount({
        where: { user_id: userId },
        order: { is_default: 'DESC', address_id: 'DESC' },
        skip: options.skip,
        take: options.take,
      });

    return {
      items: addresses.map(serializeAddress),
      total,
    };
  }

  async createAddress(
    userId: string,
    dto: CreateAddressDto,
  ): Promise<AddressResponse> {
    return this.dataSource.transaction(async (manager) => {
      await this.lockForCart(userId, manager);
      const repo = manager.getRepository(CustomerAddress);

      const count = await repo.countBy({ user_id: userId });
      if (count >= 2) {
        throw new ApiError(
          409,
          'CONFLICT',
          'Customers can save at most 2 addresses.',
        );
      }

      const isDefault = Boolean(dto.is_default);

      if (isDefault) {
        await repo.update(
          { user_id: userId, is_default: true },
          { is_default: false },
        );
      }

      const address = repo.create({
        user_id: userId,
        address_title: dto.address_title,
        address_line: dto.address_line,
        longitude: dto.longitude,
        latitude: dto.latitude,
        is_default: isDefault,
      });

      const saved = await repo.save(address);
      return serializeAddress(saved);
    });
  }

  async updateAddress(
    userId: string,
    addressId: string,
    dto: UpdateAddressDto,
  ): Promise<AddressResponse> {
    if (!/^\d+$/.test(addressId)) {
      throw new ApiError(404, 'NOT_FOUND', 'Address not found.');
    }

    return this.dataSource.transaction(async (manager) => {
      await this.lockForCart(userId, manager);
      const repo = manager.getRepository(CustomerAddress);
      const address = await repo.findOneBy({
        address_id: addressId,
        user_id: userId,
      });

      if (!address) {
        throw new ApiError(404, 'NOT_FOUND', 'Address not found.');
      }

      if (dto.is_default === true) {
        await repo.update(
          { user_id: userId, is_default: true },
          { is_default: false },
        );
        address.is_default = true;
      } else if (dto.is_default === false) {
        address.is_default = false;
      }

      if (dto.address_title !== undefined) {
        address.address_title = dto.address_title;
      }
      if (dto.address_line !== undefined) {
        address.address_line = dto.address_line;
      }
      if (dto.longitude !== undefined) {
        address.longitude = dto.longitude;
      }
      if (dto.latitude !== undefined) {
        address.latitude = dto.latitude;
      }

      const updated = await repo.save(address);
      return serializeAddress(updated);
    });
  }

  async setDefaultAddress(
    userId: string,
    addressId: string,
  ): Promise<AddressResponse> {
    if (!/^\d+$/.test(addressId)) {
      throw new ApiError(404, 'NOT_FOUND', 'Address not found.');
    }

    return this.dataSource.transaction(async (manager) => {
      await this.lockForCart(userId, manager);
      const repo = manager.getRepository(CustomerAddress);
      const address = await repo.findOneBy({
        address_id: addressId,
        user_id: userId,
      });

      if (!address) {
        throw new ApiError(404, 'NOT_FOUND', 'Address not found.');
      }

      await repo.update(
        { user_id: userId, is_default: true },
        { is_default: false },
      );
      address.is_default = true;
      const updated = await repo.save(address);
      return serializeAddress(updated);
    });
  }

  async deleteAddress(userId: string, addressId: string): Promise<void> {
    if (!/^[1-9]\d{0,18}$/.test(addressId)) {
      throw new ApiError(404, 'NOT_FOUND', 'Address not found.');
    }

    await this.dataSource.transaction(async (manager) => {
      await this.lockForCart(userId, manager);
      const result = await manager
        .getRepository(CustomerAddress)
        .delete({ address_id: addressId, user_id: userId });

      if (!result.affected) {
        throw new ApiError(404, 'NOT_FOUND', 'Address not found.');
      }
    });
  }

  async deleteAllAddresses(
    userId: string,
    manager: EntityManager,
  ): Promise<void> {
    await manager.getRepository(CustomerAddress).delete({ user_id: userId });
  }

  async deleteProfile(userId: string, manager: EntityManager): Promise<void> {
    await manager.getRepository(CustomerProfile).delete({ user_id: userId });
  }
}
