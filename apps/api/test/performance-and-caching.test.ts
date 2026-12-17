import 'reflect-metadata';
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { ConfigService } from '@nestjs/config';
import sharp from 'sharp';
import { DataSource } from 'typeorm';
import { SwrCache } from '../src/common/cache/swr-cache';
import {
  ClientFeedSeedStore,
  resolveClientFeedKey,
} from '../src/common/ranking/probabilistic-ranker';
import { CatalogService } from '../src/modules/catalog/catalog.service';
import { OffersFeedService } from '../src/modules/catalog/offers-feed.service';
import { CatalogSearchService } from '../src/modules/catalog/search.service';
import {
  encodeOptimizedWebp,
  IMAGE_COMPRESSION_PROFILES,
} from '../src/modules/images/image-encoder';
import { RestaurantsService } from '../src/modules/restaurants/restaurants.service';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test('SwrCache coalesces concurrent loads, serves stale during background refresh, and guards against invalidation races', async () => {
  const cache = new SwrCache<string>({
    freshTtlMs: 35,
    staleTtlMs: 250,
    maxEntries: 3,
  });

  let loads = 0;
  let version = 1;
  const loader = async () => {
    loads += 1;
    const current = `v${version}`;
    await sleep(15);
    return current;
  };

  // Concurrent cold requests coalesce into 1 loader call.
  const [a, b] = await Promise.all([
    cache.getOrLoad('rest:1:cats', loader),
    cache.getOrLoad('rest:1:cats', loader),
  ]);
  assert.equal(a, 'v1');
  assert.equal(b, 'v1');
  assert.equal(loads, 1);

  // Fresh hit avoids loader.
  assert.equal(await cache.getOrLoad('rest:1:cats', loader), 'v1');
  assert.equal(loads, 1);

  // Move into stale window -> returns v1 immediately while triggering 1 background refresh to v2.
  await sleep(45);
  version = 2;
  const staleHit = await cache.getOrLoad('rest:1:cats', loader);
  assert.equal(staleHit, 'v1');
  assert.equal(loads, 2);
  await sleep(30);
  assert.equal(await cache.getOrLoad('rest:1:cats', loader), 'v2');
  assert.equal(loads, 2);

  // Generation guard: invalidation during an in-flight read prevents stale pre-mutation write-back.
  cache.invalidateAll();
  let releaseStaleRead!: () => void;
  const slowRead = cache.getOrLoad('rest:1:cats', async () => {
    await new Promise<void>((resolve) => {
      releaseStaleRead = resolve;
    });
    return 'stale-pre-mutation';
  });
  await sleep(5);
  cache.invalidatePrefix('rest:1:');
  releaseStaleRead();
  assert.equal(await slowRead, 'stale-pre-mutation');

  // Next read MUST NOT see 'stale-pre-mutation' cached.
  const freshAfterRace = await cache.getOrLoad(
    'rest:1:cats',
    async () => 'fresh-post-mutation',
  );
  assert.equal(freshAfterRace, 'fresh-post-mutation');

  // Prefix invalidation only removes matching prefix and bounded LRU caps size.
  await cache.getOrLoad('rest:2:cats', async () => 'r2');
  await cache.getOrLoad('rest:3:cats', async () => 'r3');
  await cache.getOrLoad('rest:4:cats', async () => 'r4');
  assert.equal(cache.size, 3);
  cache.invalidatePrefix('rest:2:');
  let reloaded = false;
  await cache.getOrLoad('rest:2:cats', async () => {
    reloaded = true;
    return 'r2-new';
  });
  assert.equal(reloaded, true);
});

test('ClientFeedSeedStore rotates seed on page 1 refresh and pins same seed for deeper pages', () => {
  const store = new ClientFeedSeedStore(100, 60_000);
  const key = resolveClientFeedKey({
    ip: '198.51.100.7',
    headers: { 'user-agent': 'AkeelaMobile/1.0' },
  });
  assert.ok(key && key.startsWith('g:'));

  const seed1 = store.resolveSeed(key, 0);
  assert.equal(store.resolveSeed(key, 20), seed1);
  assert.equal(store.resolveSeed(key, 40), seed1);

  // Pull-to-refresh (skip === 0) must rotate to a distinct seed.
  const seed2 = store.resolveSeed(key, 0);
  assert.notEqual(seed2, seed1);
  assert.equal(store.resolveSeed(key, 20), seed2);
});

test('OffersFeedService preserves round-robin restaurant diversity, open-first ordering, live expiry filtering, and pagination consistency', async () => {
  const cairoFormatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Cairo',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  const [cairoH = 0] = cairoFormatter.format(new Date()).split(':').map(Number);
  const closedStart = `${String((cairoH + 3) % 24).padStart(2, '0')}:00:00`;
  const closedEnd = `${String((cairoH + 4) % 24).padStart(2, '0')}:00:00`;

  const now = Date.now();
  const makeOffer = (opts: {
    offerId: string;
    restId: string;
    score: number;
    open: boolean;
    expiresOffsetMs?: number;
  }) => ({
    offer_id: opts.offerId,
    rest_id: opts.restId,
    offer_title: `Offer ${opts.offerId}`,
    offer_description: null,
    initial_price: '200.00',
    real_price: '140.00',
    offer_image_url: null,
    starts_at: new Date(now - 3600_000),
    expires_at: new Date(now + (opts.expiresOffsetMs ?? 86_400_000)),
    rest_title: `Rest ${opts.restId}`,
    rest_image_url_mobile: null,
    opens_at: opts.open ? '00:00:00' : closedStart,
    closes_at: opts.open ? '23:59:59' : closedEnd,
    is_open: opts.open,
    discount_percentage: 30,
    orders_count: 5,
    rank_score: String(opts.score),
    total_matches: '6',
  });

  let queries = 0;
  const mockDb = {
    query: async () => {
      queries += 1;
      return [
        makeOffer({ offerId: '101', restId: '1', score: 70, open: true }),
        makeOffer({ offerId: '102', restId: '1', score: 65, open: true }),
        makeOffer({ offerId: '201', restId: '2', score: 45, open: true }),
        makeOffer({ offerId: '301', restId: '3', score: 30, open: true }),
        makeOffer({ offerId: '401', restId: '4', score: 95, open: false }),
        // Already expired offer must be filtered out live even if returned by pool
        makeOffer({
          offerId: '999',
          restId: '2',
          score: 99,
          open: true,
          expiresOffsetMs: -1000,
        }),
      ];
    },
  } as unknown as DataSource;

  const prodConfig = {
    get: () => 'production',
  } as unknown as ConfigService<never, true>;
  const service = new OffersFeedService(mockDb, prodConfig);

  const firstPlaceCounts = new Map<string, number>();
  for (let seed = 1; seed <= 300; seed += 1) {
    const res = await service.listPublicOffersFeed({
      skip: 0,
      take: 10,
      seed,
    });
    assert.equal(res.total, 5);
    assert.ok(!res.items.some((o) => o.offer_id === '999'));

    // Round 1 (first 3 offers) MUST come from 3 distinct open restaurants.
    const round1Rests = new Set(res.items.slice(0, 3).map((o) => o.rest_id));
    assert.deepEqual(round1Rests, new Set(['1', '2', '3']));
    // Round 2 has Rest 1's second offer, and closed restaurant's offer (#401) is strictly LAST.
    assert.equal(res.items[3]!.rest_id, '1');
    assert.equal(res.items[4]!.offer_id, '401');

    const firstRest = res.items[0]!.rest_id;
    firstPlaceCounts.set(firstRest, (firstPlaceCounts.get(firstRest) ?? 0) + 1);
  }
  // All 300 refreshes hit DB exactly ONCE via cached pool!
  assert.equal(queries, 1);
  assert.ok(
    (firstPlaceCounts.get('1') ?? 0) > (firstPlaceCounts.get('3') ?? 0),
    'Higher-scored restaurant offer should lead more frequently',
  );

  // Pagination consistency across page 1 -> page 2 -> page 3
  const clientKey = 'u:offers-scroll-user';
  const p1 = await service.listPublicOffersFeed({
    skip: 0,
    take: 2,
    clientKey,
  });
  const p2 = await service.listPublicOffersFeed({
    skip: 2,
    take: 2,
    clientKey,
  });
  const p3 = await service.listPublicOffersFeed({
    skip: 4,
    take: 2,
    clientKey,
  });
  const allIds = [...p1.items, ...p2.items, ...p3.items].map((o) => o.offer_id);
  assert.equal(allIds.length, 5);
  assert.equal(new Set(allIds).size, 5);
  assert.equal(allIds[4], '401');
});

test('CatalogService caches public restaurant reads per rest_id and supports targeted invalidation', async () => {
  const lookups = new Map<string, number>();
  const fakeRestaurants = {
    getPublic: async (restId: string) => {
      lookups.set(restId, (lookups.get(restId) ?? 0) + 1);
      return {
        rest_id: restId,
        rest_title: `Rest ${restId}`,
        opens_at: '00:00:00',
        closes_at: '23:59:59',
      };
    },
  } as unknown as RestaurantsService;

  const prodConfig = {
    get: () => 'production',
  } as unknown as ConfigService<never, true>;
  const catalog = new CatalogService(
    {} as DataSource,
    fakeRestaurants,
    prodConfig,
  );

  await Promise.all([
    catalog.getPublicRestaurant('1'),
    catalog.getPublicRestaurant('1'),
    catalog.getPublicRestaurant('2'),
  ]);
  assert.equal(lookups.get('1'), 1);
  assert.equal(lookups.get('2'), 1);

  // Targeted invalidation of rest 1 leaves rest 2 warm in cache.
  catalog.invalidatePublicCache('1');
  await catalog.getPublicRestaurant('1');
  await catalog.getPublicRestaurant('2');
  assert.equal(lookups.get('1'), 2);
  assert.equal(lookups.get('2'), 1);
});

test('CatalogSearchService caches normalized queries, preserves caller raw query echo, and clears on invalidation', async () => {
  let dbCalls = 0;
  const fakeManager = {
    query: async (sql: string) => {
      if (!sql.startsWith('SET TRANSACTION')) {
        dbCalls += 1;
      }
      return [];
    },
  };
  const mockDb = {
    manager: fakeManager,
    transaction: async <T>(fn: (manager: typeof fakeManager) => Promise<T>) =>
      fn(fakeManager),
  } as unknown as DataSource;
  const prodConfig = {
    get: () => 'production',
  } as unknown as ConfigService<never, true>;

  const search = new CatalogSearchService(mockDb, prodConfig);
  const r1 = await search.search({ q: 'أبو طارق', type: 'restaurants' });
  const r2 = await search.search({ q: 'ابو طارق', type: 'restaurants' });
  assert.equal(dbCalls, 1);
  assert.equal(r1.query, 'أبو طارق');
  assert.equal(r2.query, 'ابو طارق');

  search.invalidate();
  await search.search({ q: 'ابو طارق', type: 'restaurants' });
  assert.equal(dbCalls, 2);
});

test('encodeOptimizedWebp enforces per-target max dimensions, compresses noisy images adaptively, and rejects invalid buffers', async () => {
  // Generate a noisy 1600x1200 RGB image to stress the adaptive quality guard.
  const width = 1600;
  const height = 1200;
  const raw = Buffer.alloc(width * height * 3);
  let x = 123456789;
  for (let i = 0; i < raw.length; i += 1) {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
    raw[i] = x >>> 24;
  }
  const sourcePng = await sharp(raw, { raw: { width, height, channels: 3 } })
    .jpeg({ quality: 92 })
    .toBuffer();

  for (const target of ['avatar', 'product', 'offer', 'restaurant'] as const) {
    const out = await encodeOptimizedWebp(sourcePng, target);
    const meta = await sharp(out).metadata();
    assert.equal(meta.format, 'webp');
    assert.ok(
      (meta.width ?? 0) <= IMAGE_COMPRESSION_PROFILES[target].maxDimension,
      `${target} width exceeded maxDimension`,
    );
    assert.ok(
      (meta.height ?? 0) <= IMAGE_COMPRESSION_PROFILES[target].maxDimension,
      `${target} height exceeded maxDimension`,
    );
    assert.ok(
      out.length < sourcePng.length,
      `${target} WebP should be smaller than source JPEG`,
    );
  }

  await assert.rejects(() =>
    encodeOptimizedWebp(Buffer.from('not-an-image'), 'product'),
  );
});
