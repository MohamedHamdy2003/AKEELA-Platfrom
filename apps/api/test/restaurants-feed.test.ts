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

test('RestaurantsFeedService coalesces concurrent pool reads, serves openOnly & trailing empty pages from 1 cached query, and invalidates cleanly', async () => {
  let queryCalls = 0;
  const mockDataSource = {
    query: async () => {
      queryCalls += 1;
      return [
        {
          rest_id: '10',
          rest_title: 'AKEELA Kitchen',
          rest_description: 'Grilled meals',
          rest_image_url_mobile: 'https://example.com/rest.webp',
          rest_address: '12 Main St',
          longitude: '32.2723',
          latitude: '30.5965',
          opens_at: '00:00:00',
          closes_at: '23:59:59',
          created_at: new Date('2026-01-01T00:00:00Z'),
          is_open: true,
          has_menu: true,
          active_offers_count: '3',
          rank_score: '55.5',
          total_matches: '1',
        },
      ];
    },
  } as unknown as DataSource;

  const prodConfig = {
    get: () => 'production',
  } as unknown as ConfigService<never, true>;

  const service = new RestaurantsFeedService(mockDataSource, prodConfig);

  // Concurrent reads coalesce into a single DB pool query.
  const [first, second] = await Promise.all([
    service.listPublicRestaurantsFeed({
      skip: 0,
      take: 20,
      openOnly: false,
      seed: 42,
    }),
    service.listPublicRestaurantsFeed({
      skip: 0,
      take: 20,
      openOnly: false,
      seed: 42,
    }),
  ]);
  assert.equal(queryCalls, 1);
  assert.equal(first.total, 1);
  assert.deepEqual(first.items, [
    {
      rest_id: '10',
      rest_title: 'AKEELA Kitchen',
      rest_description: 'Grilled meals',
      rest_image_url_mobile: 'https://example.com/rest.webp',
      rest_address: '12 Main St',
      longitude: '32.2723000',
      latitude: '30.5965000',
      opens_at: '00:00:00',
      closes_at: '23:59:59',
      is_open: true,
      active_offers_count: 3,
    },
  ]);
  assert.deepEqual(second, first);

  // Subsequent openOnly & trailing empty page reads reuse the exact same cached pool (0 DB calls).
  const openOnlyPage = await service.listPublicRestaurantsFeed({
    skip: 0,
    take: 20,
    openOnly: true,
  });
  const emptyPage = await service.listPublicRestaurantsFeed({
    skip: 40,
    take: 20,
    openOnly: true,
  });
  assert.equal(queryCalls, 1);
  assert.equal(openOnlyPage.total, 1);
  assert.deepEqual(emptyPage, { total: 1, items: [] });

  // Invalidation forces next request to refresh from DB.
  service.invalidate();
  await service.listPublicRestaurantsFeed({ skip: 0, take: 20 });
  assert.equal(queryCalls, 2);
});

test('RestaurantsFeedService probabilistic Gumbel-Max ranking preserves hard tiers, weights by score, and keeps scroll pagination duplicate-free', async () => {
  const cairoFormatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Cairo',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  const [cairoH = 0] = cairoFormatter.format(new Date()).split(':').map(Number);
  const closedStart = `${String((cairoH + 3) % 24).padStart(2, '0')}:00:00`;
  const closedEnd = `${String((cairoH + 4) % 24).padStart(2, '0')}:00:00`;

  const makeRow = (opts: {
    id: string;
    score: number;
    open: boolean;
    hasMenu: boolean;
  }) => ({
    rest_id: opts.id,
    rest_title: `Restaurant ${opts.id}`,
    rest_description: null,
    rest_image_url_mobile: null,
    rest_address: 'Ismailia',
    longitude: '32.2723',
    latitude: '30.5965',
    opens_at: opts.open ? '00:00:00' : closedStart,
    closes_at: opts.open ? '23:59:59' : closedEnd,
    created_at: new Date('2026-01-01T00:00:00Z'),
    is_open: opts.open,
    has_menu: opts.hasMenu,
    active_offers_count: '1',
    rank_score: String(opts.score),
    total_matches: '6',
  });

  const rows = [
    makeRow({ id: '1', score: 65, open: true, hasMenu: true }),
    makeRow({ id: '2', score: 42, open: true, hasMenu: true }),
    makeRow({ id: '3', score: 25, open: true, hasMenu: true }),
    makeRow({ id: '4', score: 25, open: true, hasMenu: true }),
    makeRow({ id: '5', score: 90, open: true, hasMenu: false }),
    makeRow({ id: '6', score: 95, open: false, hasMenu: true }),
  ];

  const mockDataSource = {
    query: async () => rows,
  } as unknown as DataSource;
  const prodConfig = {
    get: () => 'production',
  } as unknown as ConfigService<never, true>;
  const service = new RestaurantsFeedService(mockDataSource, prodConfig);

  const firstPlaceCounts = new Map<string, number>();
  const TRIALS = 600;
  for (let seed = 1; seed <= TRIALS; seed += 1) {
    const res = await service.listPublicRestaurantsFeed({
      skip: 0,
      take: 10,
      seed,
    });
    const ids = res.items.map((r) => r.rest_id);
    // Hard invariants must NEVER be violated regardless of random draw:
    // - empty open restaurant (#5) always comes AFTER all 4 stocked open restaurants
    // - closed restaurant (#6) always comes LAST despite score 95
    assert.equal(ids[4], '5');
    assert.equal(ids[5], '6');
    const leader = ids[0]!;
    firstPlaceCounts.set(leader, (firstPlaceCounts.get(leader) ?? 0) + 1);
  }

  const c1 = firstPlaceCounts.get('1') ?? 0;
  const c2 = firstPlaceCounts.get('2') ?? 0;
  const c3 = firstPlaceCounts.get('3') ?? 0;
  // Softmax probabilities for scores [65, 42, 25, 25] at T=14:
  // #1 ~76%, #2 ~15%, #3 ~4.5%, #4 ~4.5%
  assert.ok(
    c1 > c2,
    `Expected score 65 (${c1}) to lead more often than 42 (${c2})`,
  );
  assert.ok(
    c2 > c3,
    `Expected score 42 (${c2}) to lead more often than 25 (${c3})`,
  );
  assert.ok(
    c2 >= 40,
    `Expected runner-up to appear first regularly (got ${c2})`,
  );
  assert.ok(
    c3 >= 8,
    `Expected lower-scored open restaurant to still get discovery (got ${c3})`,
  );

  // Per-client pagination pinning: page 1 -> page 2 -> page 3 cover all 6 unique IDs with 0 duplicates.
  const clientKey = 'u:test-client-pagination';
  const p1 = await service.listPublicRestaurantsFeed({
    skip: 0,
    take: 2,
    clientKey,
  });
  const p2 = await service.listPublicRestaurantsFeed({
    skip: 2,
    take: 2,
    clientKey,
  });
  const p3 = await service.listPublicRestaurantsFeed({
    skip: 4,
    take: 2,
    clientKey,
  });
  const combined = [...p1.items, ...p2.items, ...p3.items].map(
    (r) => r.rest_id,
  );
  assert.equal(combined.length, 6);
  assert.equal(new Set(combined).size, 6);
  assert.deepEqual(combined.slice(4), ['5', '6']);
});
