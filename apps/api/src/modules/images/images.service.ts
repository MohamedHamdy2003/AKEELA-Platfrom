import { Injectable, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { Environment } from '../../config/environment';
import { Semaphore } from '../../common/concurrency';
import { AuthActor } from '../../common/http/current-actor.decorator';
import { ApiError } from '../../common/http/api-error';
import { UsersService } from '../users/users.service';
import { CustomersService } from '../customers/customers.service';
import { RestaurantsService } from '../restaurants/restaurants.service';
import { CatalogService } from '../catalog/catalog.service';
import { ImagesCleanupService } from './images-cleanup.service';
import { encodeOptimizedWebp, ImageTarget } from './image-encoder';

export type { ImageTarget } from './image-encoder';
const sharpConcurrency = new Semaphore(2, 16);

@Injectable()
export class ImagesService implements OnModuleInit {
  private storageReady = false;

  constructor(
    private readonly db: DataSource,
    private readonly config: ConfigService<Environment, true>,
    private readonly users: UsersService,
    private readonly customers: CustomersService,
    private readonly restaurants: RestaurantsService,
    private readonly catalog: CatalogService,
    private readonly cleanup: ImagesCleanupService,
  ) {}

  async onModuleInit(): Promise<void> {
    const path = this.config.get('IMAGE_STORAGE_PATH', { infer: true });
    await mkdir(path, { recursive: true }).catch(() => undefined);
    this.storageReady = true;
  }

  async deleteCustomerAvatar(actor: AuthActor): Promise<void> {
    if (actor.role !== 'Customer') {
      throw new ApiError(403, 'FORBIDDEN', 'Only customers have an avatar.');
    }
    const previousUrl = await this.db.transaction(async (manager) => {
      const user = await this.users.byId(actor.userId, manager, 'share');
      if (
        !user?.is_active ||
        !user.email_verified_at ||
        user.deleted_at !== null ||
        user.role !== 'Customer'
      ) {
        throw new ApiError(
          403,
          'FORBIDDEN',
          'An active verified account is required.',
        );
      }
      return this.customers.setAvatar(actor.userId, null, manager);
    });
    if (previousUrl) {
      await this.cleanup.deleteManagedImageIfUnreferenced(previousUrl);
    }
  }

  async upload(
    actor: AuthActor,
    target: ImageTarget,
    buffer: Buffer | undefined,
    id?: string,
    signal?: AbortSignal,
  ) {
    if (actor.role !== (target === 'avatar' ? 'Customer' : 'Restaurant'))
      throw new ApiError(403, 'FORBIDDEN', 'You cannot upload this image.');
    if (!buffer?.length)
      throw new ApiError(422, 'VALIDATION_ERROR', 'Choose an image file.');
    if (buffer.length > 5 * 1024 * 1024)
      throw new ApiError(
        413,
        'IMAGE_TOO_LARGE',
        'Image must be 5MB or smaller.',
      );

    let encoded: Buffer;
    try {
      encoded = await sharpConcurrency.run(
        () => encodeOptimizedWebp(buffer, target),
        { signal },
      );
    } catch (error) {
      if (error instanceof ApiError) throw error;
      throw new ApiError(
        422,
        'INVALID_IMAGE',
        'Use a valid, non-animated JPEG, PNG or WebP image up to 16 megapixels.',
      );
    }
    const path = this.config.get('IMAGE_STORAGE_PATH', { infer: true });
    const filename = `${randomUUID()}.webp`;
    const url = `${this.config.get('PUBLIC_BASE_URL', { infer: true })}/images/${filename}`;
    const destination = join(path, filename);
    if (!this.storageReady) {
      await mkdir(path, { recursive: true });
      this.storageReady = true;
    }
    try {
      await writeFile(destination, encoded, { flag: 'wx', mode: 0o644 });
    } catch (error) {
      if ((error as { code?: string }).code === 'ENOENT') {
        await mkdir(path, { recursive: true });
        await writeFile(destination, encoded, { flag: 'wx', mode: 0o644 });
      } else {
        throw error;
      }
    }
    let previousUrl: string | null;
    try {
      previousUrl = await this.db.transaction(async (manager) => {
        const user = await this.users.byId(actor.userId, manager, 'share');
        if (
          !user?.is_active ||
          !user.email_verified_at ||
          user.deleted_at !== null ||
          user.role !== actor.role
        )
          throw new ApiError(
            403,
            'FORBIDDEN',
            'An active verified account is required.',
          );
        if (target === 'avatar')
          return this.customers.setAvatar(actor.userId, url, manager);
        if (target === 'restaurant')
          return this.restaurants.setImage(actor.userId, url, manager);
        return this.catalog.setImage(actor.userId, target, id!, url, manager);
      });
    } catch (error) {
      await unlink(destination).catch(() => undefined);
      throw error;
    }
    if (previousUrl && previousUrl !== url) {
      void this.cleanup.deleteManagedImageIfUnreferenced(previousUrl);
    }
    return { image_url: url };
  }
}
