import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource, EntityManager, In } from 'typeorm';
import { ApiError } from '../../common/http/api-error';
import { decryptRestaurantPassword } from '../../common/crypto/credential-vault';
import { Environment } from '../../config/environment';
import { UsersService } from '../users/users.service';
import { escapeLikePattern, normalizeSearchText } from '../catalog/search-text';
import { RestaurantProfile } from './entities/restaurant-profile.entity';
import {
  RestaurantDashboardResponse,
  UpdateRestaurantProfileDto,
} from './restaurants.dto';

export type ImageCleanupHook = (
  url: string | null | undefined,
) => Promise<boolean>;
export type FeedInvalidatorHook = (restId?: string) => void;
export type RestaurantSuspendedHook = (restId: string) => void;

export interface RestaurantRegistration {
  rest_title: string;
  rest_description?: string | null;
  rest_image_url_mobile?: string | null;
  rest_address: string;
  longitude: string;
  latitude: string;
  opens_at: string;
  closes_at: string;
}

export interface RestaurantListFilters {
  activation_status?: 'Pending' | 'Active' | 'Suspended';
  search?: string;
  skip?: number;
  take?: number;
}

@Injectable()
export class RestaurantsService {
  private imageCleanupHook?: ImageCleanupHook;
  private readonly feedInvalidators: FeedInvalidatorHook[] = [];
  private readonly restaurantSuspendedHooks: RestaurantSuspendedHook[] = [];
  private readonly restaurantActivationHooks: Array<(restId: string) => void> =
    [];

  constructor(
    private readonly dataSource: DataSource,
    private readonly users: UsersService,
    private readonly config: ConfigService<Environment, true>,
  ) {}

  registerImageCleanup(hook: ImageCleanupHook): void {
    this.imageCleanupHook = hook;
  }

  registerFeedInvalidator(hook: FeedInvalidatorHook): void {
    this.feedInvalidators.push(hook);
  }

  registerRestaurantSuspendedHook(hook: RestaurantSuspendedHook): void {
    this.restaurantSuspendedHooks.push(hook);
  }

  registerRestaurantActivationHook(hook: (restId: string) => void): void {
    this.restaurantActivationHooks.push(hook);
  }

  private invalidateFeeds(restId?: string): void {
    for (const fn of this.feedInvalidators) fn(restId);
  }

  async assertCatalogWritable(restId: string, manager: EntityManager) {
    const candidate = await this.profileById(restId, manager);
    const user = candidate
      ? await this.users.byId(candidate.user_id, manager, 'share')
      : null;
    const profile = await this.profileById(restId, manager, 'no_key_update');
    if (!user?.is_active || !user.email_verified_at)
      throw new ApiError(
        403,
        'FORBIDDEN',
        'An active verified restaurant account is required.',
      );
    if (!profile || profile.activation_status !== 'Active')
      throw new ApiError(
        403,
        'RESTAURANT_NOT_ACTIVE',
        'Restaurant management is not active.',
      );
    return profile;
  }

  async assertImageWritable(userId: string): Promise<void> {
    const profile = await this.profile(userId);
    if (!profile) throw new ApiError(404, 'NOT_FOUND', 'Restaurant not found.');
    if (profile.activation_status !== 'Active')
      throw new ApiError(
        403,
        'RESTAURANT_NOT_ACTIVE',
        'Restaurant management is not active.',
      );
  }

  async setImage(
    userId: string,
    url: string,
    manager: EntityManager,
  ): Promise<string | null> {
    const profile = await this.profile(userId, manager);
    if (!profile) throw new ApiError(404, 'NOT_FOUND', 'Restaurant not found.');
    const locked = await this.assertCatalogWritable(profile.rest_id, manager);
    const previousUrl = locked.rest_image_url_mobile ?? null;
    await manager
      .getRepository(RestaurantProfile)
      .update({ rest_id: locked.rest_id }, { rest_image_url_mobile: url });
    this.invalidateFeeds(locked.rest_id);
    return previousUrl;
  }

  async isImageReferenced(filename: string): Promise<boolean> {
    const rows = (await this.dataSource
      .getRepository(RestaurantProfile)
      .createQueryBuilder('r')
      .select('1', 'found')
      .where('r.rest_image_url_mobile IS NOT NULL')
      .andWhere('LOWER(r.rest_image_url_mobile) LIKE :suffix', {
        suffix: `%/images/${filename.toLowerCase()}%`,
      })
      .limit(1)
      .getRawMany()) as unknown[];
    return rows.length > 0;
  }
  async saleStatus(restId: string, manager: EntityManager) {
    const { entities, raw } = await manager
      .getRepository(RestaurantProfile)
      .createQueryBuilder('r')
      .leftJoin('users', 'u', 'u.user_id = r.user_id')
      .addSelect('u.is_active', 'owner_is_active')
      .addSelect('u.email_verified_at', 'owner_email_verified_at')
      .where('r.rest_id = :restId', { restId })
      .getRawAndEntities<{
        owner_is_active: boolean | null;
        owner_email_verified_at: Date | null;
      }>();
    const profile = entities[0] ?? null;
    const ownerRow = raw[0];
    return {
      profile,
      is_available: Boolean(
        profile &&
        profile.activation_status === 'Active' &&
        profile.is_active &&
        ownerRow?.owner_is_active &&
        ownerRow.owner_email_verified_at,
      ),
    };
  }

  async forOrderHandling(
    userId: string,
    manager: EntityManager,
    lock: boolean | 'share' = false,
  ) {
    const qb = manager
      .getRepository(RestaurantProfile)
      .createQueryBuilder('r')
      .where('r.user_id = :userId', { userId });
    if (lock === 'share') qb.setLock('pessimistic_read');
    else if (lock) qb.setLock('for_no_key_update');
    const profile = await qb.getOne();
    if (!profile || profile.activation_status !== 'Active')
      throw new ApiError(
        403,
        'RESTAURANT_NOT_ACTIVE',
        'Restaurant management is not active.',
      );
    return profile.rest_id;
  }

  async getPublic(restId: string): Promise<RestaurantProfile> {
    const profile = await this.dataSource
      .getRepository(RestaurantProfile)
      .createQueryBuilder('r')
      .innerJoin(
        'users',
        'u',
        'u.user_id = r.user_id AND u.is_active = true AND u.email_verified_at IS NOT NULL',
      )
      .where(
        "r.rest_id = :restId AND r.activation_status = 'Active' AND r.is_active = true",
        { restId },
      )
      .getOne();
    if (!profile) throw new ApiError(404, 'NOT_FOUND', 'Restaurant not found.');
    return profile;
  }

  async create(
    userId: string,
    input: RestaurantRegistration,
    manager: EntityManager,
    portalPasswordEnc?: string | null,
  ) {
    const saved = await manager.getRepository(RestaurantProfile).save(
      manager.getRepository(RestaurantProfile).create({
        ...input,
        user_id: userId,
        activation_status: 'Pending',
        is_active: true,
        portal_password_enc: portalPasswordEnc ?? null,
      }),
    );
    delete saved.portal_password_enc;
    return saved;
  }

  async updatePortalPassword(
    userId: string,
    portalPasswordEnc: string,
    manager: EntityManager,
  ): Promise<void> {
    await manager
      .getRepository(RestaurantProfile)
      .update({ user_id: userId }, { portal_password_enc: portalPasswordEnc });
  }

  async profile(userId: string, manager = this.dataSource.manager) {
    return manager
      .getRepository(RestaurantProfile)
      .findOneBy({ user_id: userId });
  }

  async profilesByUserIds(
    userIds: string[],
    manager = this.dataSource.manager,
  ): Promise<Map<string, RestaurantProfile>> {
    if (!userIds.length) return new Map();
    const rows = await manager
      .getRepository(RestaurantProfile)
      .findBy({ user_id: In([...new Set(userIds)]) });
    return new Map(rows.map((row) => [row.user_id, row]));
  }

  async referencedImageUrls(): Promise<string[]> {
    const rows = await this.dataSource
      .getRepository(RestaurantProfile)
      .createQueryBuilder('r')
      .select('r.rest_image_url_mobile', 'url')
      .where('r.rest_image_url_mobile IS NOT NULL')
      .getRawMany<{ url: string }>();
    return rows.map((row) => row.url);
  }

  async activationSummary(): Promise<{
    total: number;
    active: number;
    pending: number;
    suspended: number;
  }> {
    const rows = await this.dataSource
      .getRepository(RestaurantProfile)
      .createQueryBuilder('r')
      .select('r.activation_status', 'status')
      .addSelect('COUNT(*)::int', 'count')
      .groupBy('r.activation_status')
      .getRawMany<{ status: string; count: number }>();
    const map = new Map(rows.map((row) => [row.status, Number(row.count)]));
    const active = map.get('Active') ?? 0;
    const pending = map.get('Pending') ?? 0;
    const suspended = map.get('Suspended') ?? 0;
    return { total: active + pending + suspended, active, pending, suspended };
  }

  async titlesByIds(restIds: string[]): Promise<Map<string, string>> {
    if (!restIds.length) return new Map();
    const rows = await this.dataSource
      .getRepository(RestaurantProfile)
      .createQueryBuilder('r')
      .select(['r.rest_id', 'r.rest_title'])
      .where('r.rest_id IN (:...ids)', { ids: [...new Set(restIds)] })
      .getMany();
    return new Map(rows.map((row) => [row.rest_id, row.rest_title]));
  }

  async profileById(
    restId: string,
    manager = this.dataSource.manager,
    lock: boolean | 'share' | 'no_key_update' = false,
  ): Promise<RestaurantProfile | null> {
    const qb = manager
      .getRepository(RestaurantProfile)
      .createQueryBuilder('r')
      .where('r.rest_id = :restId', { restId });
    if (lock === true) qb.setLock('pessimistic_write');
    else if (lock === 'share') qb.setLock('pessimistic_read');
    else if (lock === 'no_key_update') qb.setLock('for_no_key_update');
    return qb.getOne();
  }

  async listForReview(
    filters: RestaurantListFilters,
    manager = this.dataSource.manager,
  ): Promise<{ items: unknown[]; total: number }> {
    const qb = manager
      .getRepository(RestaurantProfile)
      .createQueryBuilder('r')
      .orderBy('r.created_at', 'DESC')
      .addOrderBy('r.rest_id', 'DESC');
    if (filters.activation_status !== undefined) {
      qb.andWhere('r.activation_status = :activation_status', {
        activation_status: filters.activation_status,
      });
    }
    const search = filters.search?.trim();
    if (search) {
      const normalized = normalizeSearchText(search);
      const pattern = `%${escapeLikePattern(normalized || search.toLowerCase())}%`;
      qb.andWhere(
        `(normalize_search_text(r.rest_title) LIKE :pattern ESCAPE '\\' OR EXISTS (SELECT 1 FROM users u WHERE u.user_id = r.user_id AND normalize_search_text(u.full_name) LIKE :pattern ESCAPE '\\'))`,
        { pattern },
      );
    }
    const take = filters.take ?? 20;
    const skip = filters.skip ?? 0;
    const [profiles, total] = await qb.skip(skip).take(take).getManyAndCount();

    const owners = await this.users.byIds(
      profiles.map((p) => p.user_id),
      manager,
    );
    const restIds = profiles.map((p) => p.rest_id);
    const savedPasswordIds = new Set<string>();
    if (restIds.length) {
      const flags = await manager
        .getRepository(RestaurantProfile)
        .createQueryBuilder('r')
        .select('r.rest_id', 'rest_id')
        .where(
          'r.rest_id IN (:...restIds) AND r.portal_password_enc IS NOT NULL',
          { restIds },
        )
        .getRawMany<{ rest_id: string }>();
      for (const flag of flags) savedPasswordIds.add(String(flag.rest_id));
    }
    const items = profiles.map((p) => {
      const owner = owners.get(p.user_id) ?? null;
      return {
        owner: owner
          ? {
              user_id: owner.user_id,
              full_name: owner.full_name,
              email: owner.email,
              phone: owner.phone_number,
              email_verified_at: owner.email_verified_at,
              is_active: owner.is_active,
            }
          : null,
        profile: p,
        has_saved_password: savedPasswordIds.has(String(p.rest_id)),
      };
    });
    return { items, total };
  }

  async getPortalPassword(restId: string): Promise<{
    rest_id: string;
    email: string | null;
    password: string | null;
  }> {
    if (!/^\d+$/.test(restId)) {
      throw new ApiError(404, 'NOT_FOUND', 'Restaurant not found.');
    }
    const profile = await this.dataSource
      .getRepository(RestaurantProfile)
      .createQueryBuilder('r')
      .addSelect('r.portal_password_enc')
      .where('r.rest_id = :restId', { restId })
      .getOne();
    if (!profile) {
      throw new ApiError(404, 'NOT_FOUND', 'Restaurant not found.');
    }
    const owner = await this.users.byId(profile.user_id);
    const password = decryptRestaurantPassword(
      profile.portal_password_enc,
      profile.user_id,
      this.config.get('JWT_SECRET', { infer: true }),
    );
    return {
      rest_id: String(profile.rest_id),
      email: owner?.email ?? null,
      password,
    };
  }

  async setActivation(
    restId: string,
    activation_status: 'Active' | 'Suspended',
  ): Promise<RestaurantProfile> {
    const updated = await this.dataSource.transaction(async (manager) => {
      const existing = await this.profileById(restId, manager, 'no_key_update');
      if (!existing) {
        throw new ApiError(404, 'NOT_FOUND', 'Restaurant not found.');
      }
      await manager
        .getRepository(RestaurantProfile)
        .update({ rest_id: restId }, { activation_status });
      return (await this.profileById(restId, manager))!;
    });
    this.invalidateFeeds(restId);
    for (const fn of this.restaurantActivationHooks) fn(restId);
    if (activation_status === 'Suspended') {
      for (const fn of this.restaurantSuspendedHooks) fn(restId);
    }
    return updated;
  }

  async getProfile(
    userId: string,
    manager = this.dataSource.manager,
  ): Promise<RestaurantProfile> {
    const profile = await this.profile(userId, manager);
    if (!profile) {
      throw new ApiError(404, 'NOT_FOUND', 'Restaurant profile not found.');
    }
    return profile;
  }

  async getDashboard(userId: string): Promise<RestaurantDashboardResponse> {
    const [user, profile] = await Promise.all([
      this.users.byId(userId),
      this.profile(userId),
    ]);
    if (!profile) {
      throw new ApiError(404, 'NOT_FOUND', 'Restaurant profile not found.');
    }
    const isUserActive = Boolean(user?.is_active);
    const isEmailVerified = Boolean(user?.email_verified_at);
    const canManage =
      profile.activation_status === 'Active' && isUserActive && isEmailVerified;

    let message: string;
    if (profile.activation_status === 'Pending') {
      message = 'Your restaurant is waiting for Admin activation.';
    } else if (profile.activation_status === 'Suspended') {
      message = 'Your restaurant is suspended by Admin.';
    } else if (!canManage) {
      message = 'Your account is not active or verified.';
    } else {
      message = 'Your restaurant is active and ready to manage.';
    }

    return {
      rest_id: profile.rest_id.toString(),
      activation_status: profile.activation_status,
      can_manage: canManage,
      message,
    };
  }

  async updateProfile(
    userId: string,
    input: UpdateRestaurantProfileDto,
  ): Promise<RestaurantProfile> {
    const { saved, previousImageUrl } = await this.dataSource.transaction(
      async (manager) => {
        const owner = await this.users.byId(userId, manager, 'share');
        if (!owner?.is_active || !owner.email_verified_at)
          throw new ApiError(
            403,
            'FORBIDDEN',
            'An active verified account is required.',
          );
        const repo = manager.getRepository(RestaurantProfile);
        const profile = await repo
          .createQueryBuilder('r')
          .where('r.user_id = :userId', { userId })
          .setLock('for_no_key_update')
          .getOne();

        if (!profile) {
          throw new ApiError(404, 'NOT_FOUND', 'Restaurant profile not found.');
        }

        if (profile.activation_status !== 'Active')
          throw new ApiError(
            403,
            'RESTAURANT_NOT_ACTIVE',
            'Restaurant management is not active.',
          );
        const opens = input.opens_at ?? profile.opens_at;
        const closes = input.closes_at ?? profile.closes_at;
        if (opens === closes) {
          throw new ApiError(
            422,
            'VALIDATION_ERROR',
            'Opening and closing times must differ.',
            { closes_at: ['Must differ from opens_at.'] },
          );
        }

        const oldImage = profile.rest_image_url_mobile ?? null;
        if (input.rest_title !== undefined)
          profile.rest_title = input.rest_title;
        if (input.rest_description !== undefined)
          profile.rest_description = input.rest_description;
        if (input.rest_image_url_mobile !== undefined)
          profile.rest_image_url_mobile = input.rest_image_url_mobile;
        if (input.rest_address !== undefined)
          profile.rest_address = input.rest_address;
        if (input.longitude !== undefined) profile.longitude = input.longitude;
        if (input.latitude !== undefined) profile.latitude = input.latitude;
        if (input.opens_at !== undefined) profile.opens_at = input.opens_at;
        if (input.closes_at !== undefined) profile.closes_at = input.closes_at;
        if (input.is_active !== undefined) profile.is_active = input.is_active;

        const nextSaved = await repo.save(profile);
        return {
          saved: nextSaved,
          previousImageUrl:
            input.rest_image_url_mobile !== undefined &&
            oldImage &&
            oldImage !== nextSaved.rest_image_url_mobile
              ? oldImage
              : null,
        };
      },
    );
    this.invalidateFeeds(saved.rest_id);
    if (previousImageUrl) {
      void this.imageCleanupHook?.(previousImageUrl);
    }
    return saved;
  }
}
