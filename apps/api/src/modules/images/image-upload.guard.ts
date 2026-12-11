import {
  CanActivate,
  ExecutionContext,
  Injectable,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Request, Response } from 'express';
import { ApiError } from '../../common/http/api-error';
import { AuthActor } from '../../common/http/current-actor.decorator';
import { FixedWindowRateLimiter } from '../../common/http/fixed-window-rate-limiter';
import { UsersService } from '../users/users.service';
import { RestaurantsService } from '../restaurants/restaurants.service';
import { CatalogService } from '../catalog/catalog.service';
import type { ImageTarget } from './images.service';

export const UPLOAD_TARGET_KEY = 'upload_image_target';
export const UploadTarget = (target: ImageTarget) =>
  SetMetadata(UPLOAD_TARGET_KEY, target);

const MAX_TRACKED_UPLOAD_KEYS = 10_000;
const UPLOAD_LIMIT_PER_MINUTE = 10;
const UPLOAD_WINDOW_MS = 60_000;

@Injectable()
export class ImageUploadGuard implements CanActivate {
  private readonly limiter = new FixedWindowRateLimiter(
    MAX_TRACKED_UPLOAD_KEYS,
  );

  constructor(
    private readonly reflector: Reflector,
    private readonly users: UsersService,
    private readonly restaurants: RestaurantsService,
    private readonly catalog: CatalogService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const target = this.reflector.getAllAndOverride<ImageTarget | undefined>(
      UPLOAD_TARGET_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (!target) return true;

    const request = context
      .switchToHttp()
      .getRequest<Request & { actor?: AuthActor }>();
    const response = context.switchToHttp().getResponse<Response>();
    const actor = request.actor;
    if (!actor) {
      throw new ApiError(
        401,
        'UNAUTHENTICATED',
        'Invalid or expired credentials.',
      );
    }

    const requiredRole = target === 'avatar' ? 'Customer' : 'Restaurant';
    if (actor.role !== requiredRole) {
      throw new ApiError(403, 'FORBIDDEN', 'You cannot upload this image.');
    }

    const rateResult = this.limiter.consume(
      actor.userId,
      UPLOAD_LIMIT_PER_MINUTE,
      UPLOAD_WINDOW_MS,
    );
    if (!rateResult.allowed) {
      response.setHeader('Retry-After', rateResult.retryAfterSeconds);
      throw new ApiError(
        429,
        'RATE_LIMITED',
        'Too many image uploads. Try again in a minute.',
      );
    }

    // Fast read-only pre-check BEFORE Multer buffers 5 MiB into RAM.
    const account = await this.users.byId(actor.userId);
    if (
      !account?.is_active ||
      !account.email_verified_at ||
      account.deleted_at !== null ||
      account.role !== actor.role
    ) {
      throw new ApiError(
        403,
        'FORBIDDEN',
        'An active verified account is required.',
      );
    }

    if (target === 'restaurant') {
      await this.restaurants.assertImageWritable(actor.userId);
    } else if (target === 'product' || target === 'offer') {
      const paramKey = target === 'product' ? 'prod_id' : 'offer_id';
      const rawId = request.params?.[paramKey];
      const id = Array.isArray(rawId) ? rawId[0] : rawId;
      if (
        typeof id !== 'string' ||
        !/^[1-9]\d{0,18}$/.test(id) ||
        BigInt(id) > 9223372036854775807n
      ) {
        throw new ApiError(
          422,
          'VALIDATION_ERROR',
          'Enter a valid positive record ID.',
        );
      }
      await this.catalog.assertImageTarget(actor.userId, target, id);
    }

    return true;
  }
}
