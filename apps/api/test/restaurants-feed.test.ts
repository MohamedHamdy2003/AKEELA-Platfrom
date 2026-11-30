import 'reflect-metadata';
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { ConfigService } from '@nestjs/config';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { DataSource } from 'typeorm';
import { ListPublicRestaurantsQuery } from '../src/modules/catalog/restaurants-feed.dto';
import { RestaurantsFeedService } from '../src/modules/catalog/restaurants-feed.service';

test('ListPublicRestaurantsQuery validates pagination, open_only, and rejects deferred sort/geo params', async () => {
  const valid = plainToInstance(ListPublicRestaurantsQuery, {
    page: '2',
    per_page: '10',
    open_only: 'true',
  });
  assert.equal(valid.open_only, true);
  assert.deepEqual(
    await validate(valid, { whitelist: true, forbidNonWhitelisted: true }),
    [],
  );

  const badOpenOnly = plainToInstance(ListPublicRestaurantsQuery, {
    open_only: 'yes',
  });
  const badOpenOnlyErrors = await validate(badOpenOnly, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  assert.ok(badOpenOnlyErrors.length > 0);

  const deferredSort = plainToInstance(ListPublicRestaurantsQuery, {
    sort: 'popular',
  });
  const sortErrors = await validate(deferredSort, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  assert.ok(sortErrors.some((e) => e.property === 'sort'));

  const deferredGeo = plainToInstance(ListPublicRestaurantsQuery, {
    latitude: '30.5965',
    longitude: '32.2723',
  });
  const geoErrors = await validate(deferredGeo, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  assert.ok(geoErrors.some((e) => e.property === 'latitude'));
  assert.ok(geoErrors.some((e) => e.property === 'longitude'));
});

test('RestaurantsFeedService serializes active_offers_count, coalesces concurrent cache reads, and handles trailing empty pages', async () => {
  let queryCalls = 0;
  const mockDataSource = {
    query: async (sql: string, params: unknown[]) => {
      queryCalls += 1;
      if (sql.includes('SELECT COUNT(*)::int AS total')) {
        return [{ total: 6 }];
      }
      const offset = params[3] as number;
      if (offset > 0) return [];
      return [
        {
          rest_id: '10',
          rest_title: 'AKEELA Kitchen',
          rest_description: 'Grilled meals',
          rest_image_url_mobile: 'https://example.com/rest.webp',
          rest_address: '12 Main St',
          longitude: '32.2723',
          latitude: '30.5965',
          opens_at: '10:00:00',
          closes_at: '02:00:00',
          is_open: true,
          active_offers_count: '3',
          total_matches: '6',
        },
      ];
    },
  } as unknown as DataSource;

  const prodConfig = {
    get: () => 'production',
  } as unknown as ConfigService<never, true>;

  const service = new RestaurantsFeedService(mockDataSource, prodConfig);

  // Concurrent identical requests coalesce into a single DB query and populate the 20s cache
  const [first, second] = await Promise.all([
    service.listPublicRestaurantsFeed({ skip: 0, take: 20, openOnly: false }),
    service.listPublicRestaurantsFeed({ skip: 0, take: 20, openOnly: false }),
  ]);
  assert.equal(queryCalls, 1);
  assert.equal(first.total, 6);
  assert.deepEqual(first.items, [
    {
      rest_id: '10',
      rest_title: 'AKEELA Kitchen',
      rest_description: 'Grilled meals',
      rest_image_url_mobile: 'https://example.com/rest.webp',
      rest_address: '12 Main St',
      longitude: '32.2723000',
      latitude: '30.5965000',
      opens_at: '10:00:00',
      closes_at: '02:00:00',
      is_open: true,
      active_offers_count: 3,
    },
  ]);
  assert.deepEqual(second, first);

  // Cache hit avoids DB
  const cached = await service.listPublicRestaurantsFeed({
    skip: 0,
    take: 20,
    openOnly: false,
  });
  assert.equal(queryCalls, 1);
  assert.deepEqual(cached, first);

  // Trailing empty page runs accurate total fallback
  const emptyPage = await service.listPublicRestaurantsFeed({
    skip: 40,
    take: 20,
    openOnly: true,
  });
  assert.equal(queryCalls, 3);
  assert.deepEqual(emptyPage, { total: 6, items: [] });
});
