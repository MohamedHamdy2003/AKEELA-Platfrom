import 'reflect-metadata';
import { strict as assert } from 'node:assert';
import { after, before, test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import { config as loadEnv } from 'dotenv';
import request from 'supertest';
import { configureApplication } from '../../src/bootstrap';

loadEnv({ quiet: true });
const testUrl = process.env.TEST_DATABASE_URL;
if (!testUrl)
  throw new Error(
    'TEST_DATABASE_URL is required for PostgreSQL integration tests.',
  );
const parsed = new URL(testUrl);
if (
  !parsed.pathname.endsWith('_test') ||
  !['localhost', '127.0.0.1'].includes(parsed.hostname)
)
  throw new Error(
    'Integration tests require a dedicated local database ending in _test.',
  );

Object.assign(process.env, {
  NODE_ENV: 'test',
  DEFAULT_DELIVERY_COMPANY_ID: '',
  DATABASE_URL: testUrl,
  DATABASE_SSL: 'false',
  TRUST_PROXY: 'false',
  JWT_SECRET: 'test-only-jwt-012345678901234567890123456',
  OTP_SECRET: 'test-only-otp-012345678901234567890123456',
  SMTP_HOST: 'localhost',
  SMTP_PORT: '11025',
  SMTP_SECURE: 'false',
  SMTP_REQUIRE_TLS: 'false',
  SMTP_USER: '',
  SMTP_PASSWORD: '',
  AUTH_RATE_IP_LIMIT: '10000',
  AUTH_RATE_ACCOUNT_LIMIT: '10000',
  OTP_RESEND_SECONDS: '60',
  OTP_MAX_ATTEMPTS: '5',
  OTP_TTL_SECONDS: '600',
});

let app: INestApplication;
let db: DataSource;

const commonPassword = 'TestPassword123';
const customerIds: string[] = [];

let restPopularId: string;
let restNewBoostId: string;
let restReliableOffersId: string;
let restFlakyId: string;
let restEmptyNewId: string;
let restClosedPopularId: string;

function api() {
  return request(app.getHttpServer());
}

async function createCustomer(idx: number): Promise<string> {
  const email = `rest-feed-cust-${idx}-${randomUUID()}@example.com`;
  const res = await api()
    .post('/api/v1/auth/register')
    .send({
      full_name: `Customer ${idx}`,
      email,
      password: commonPassword,
      phone: `+20107777000${idx}`,
    });
  assert.equal(res.status, 201);
  return res.body.data.user_id as string;
}

async function createRestaurant(opts: {
  email: string;
  phone: string;
  title: string;
  imageUrl?: string | null;
  opensAt?: string;
  closesAt?: string;
  activationStatus?: 'Active' | 'Pending';
  ageDays?: number;
}) {
  const reg = await api()
    .post('/api/v1/auth/register/restaurant')
    .send({
      full_name: `Owner ${opts.title}`,
      email: opts.email,
      password: commonPassword,
      phone: opts.phone,
      profile: {
        rest_title: opts.title,
        rest_description: 'Test restaurant',
        rest_image_url_mobile: opts.imageUrl ?? null,
        rest_address: '10 Main St, Ismailia',
        longitude: '32.2723000',
        latitude: '30.5965000',
        opens_at: opts.opensAt ?? '00:00:00',
        closes_at: opts.closesAt ?? '23:59:59',
      },
    });
  assert.equal(reg.status, 201);
  const restId = reg.body.data.profile.rest_id as string;
  await db.query(
    `UPDATE users SET email_verified_at = NOW() WHERE email = $1`,
    [opts.email],
  );
  if (opts.activationStatus === 'Active') {
    await db.query(
      `UPDATE restaurant_profiles SET activation_status = 'Active', is_active = true WHERE rest_id = $1`,
      [restId],
    );
  }
  if (opts.ageDays !== undefined) {
    await db.query(
      `UPDATE restaurant_profiles SET created_at = NOW() - ($2::int * INTERVAL '1 day') WHERE rest_id = $1`,
      [restId, opts.ageDays],
    );
  }
  return restId;
}

async function seedProducts(restId: string, count: number, isActive = true) {
  const [cat] = (await db.query(
    `INSERT INTO categories (rest_id, cat_title, display_order, is_active) VALUES ($1, 'Main', 1, $2) RETURNING cat_id`,
    [restId, isActive],
  )) as Array<{ cat_id: string }>;
  for (let i = 0; i < count; i++) {
    await db.query(
      `INSERT INTO products (rest_id, cat_id, prod_name, price, is_active) VALUES ($1, $2, $3, '100.00', $4)`,
      [restId, cat!.cat_id, `Meal ${i + 1}`, isActive],
    );
  }
}

async function seedOffer(opts: {
  restId: string;
  title: string;
  isActive?: boolean;
  startHoursOffset: number;
  endHoursOffset: number;
}) {
  await db.query(
    `INSERT INTO offers (rest_id, offer_title, initial_price, real_price, is_active, starts_at, expires_at)
     VALUES ($1, $2, '200.00', '150.00', $3, NOW() + ($4::int * INTERVAL '1 hour'), NOW() + ($5::int * INTERVAL '1 hour'))`,
    [
      opts.restId,
      opts.title,
      opts.isActive ?? true,
      opts.startHoursOffset,
      opts.endHoursOffset,
    ],
  );
}

async function seedOrder(opts: {
  restId: string;
  customerId: string;
  status: string;
  daysAgo: number;
}) {
  await db.query(
    `INSERT INTO orders (customer_id, rest_id, status, total_price, customer_address, delivery_longitude, delivery_latitude, delivery_fee, created_at, updated_at)
     VALUES ($1, $2, $3, '150.00', 'Ismailia', 32.2723000, 30.5965000, '30.00', NOW() - ($4::int * INTERVAL '1 day'), NOW() - ($4::int * INTERVAL '1 day'))`,
    [opts.customerId, opts.restId, opts.status, opts.daysAgo],
  );
}

before(async () => {
  const { AppModule } = await import('../../src/app.module');
  const module = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();
  app = module.createNestApplication();
  configureApplication(app, []);
  await app.init();
  db = app.get(DataSource);

  await db.runMigrations({ transaction: 'all' });
  await db.query(
    'TRUNCATE device_tokens, order_item_addons, order_items, orders, cart_item_addons, cart_items, carts, delivery_drivers, offers, category_addons, product_addons, addons, products, categories, customer_addresses, auth_sessions, auth_challenges, admin_profiles, delivery_company_profiles, restaurant_profiles, customer_profiles, users RESTART IDENTITY',
  );

  for (let i = 1; i <= 4; i++) {
    customerIds.push(await createCustomer(i));
  }

  // 1) Popular reliable restaurant: 60d old, 25 recent Delivered orders across 4 repeat customers,
  //    image + 6 active products + 2 valid active offers (+ 1 inactive, 1 expired, 1 future -> active_offers_count MUST be 2!)
  restPopularId = await createRestaurant({
    email: `rest-pop-${randomUUID()}@example.com`,
    phone: '+201066660001',
    title: 'مطعم الشام الأكثر طلباً',
    imageUrl: 'https://example.com/sham.webp',
    activationStatus: 'Active',
    ageDays: 60,
  });
  await seedProducts(restPopularId, 6, true);
  await seedOffer({
    restId: restPopularId,
    title: 'Active Offer 1',
    startHoursOffset: -24,
    endHoursOffset: 72,
  });
  await seedOffer({
    restId: restPopularId,
    title: 'Active Offer 2',
    startHoursOffset: -12,
    endHoursOffset: 48,
  });
  // Must NOT be counted in active_offers_count:
  await seedOffer({
    restId: restPopularId,
    title: 'Inactive Offer',
    isActive: false,
    startHoursOffset: -12,
    endHoursOffset: 48,
  });
  await seedOffer({
    restId: restPopularId,
    title: 'Expired Offer',
    startHoursOffset: -48,
    endHoursOffset: -1,
  });
  await seedOffer({
    restId: restPopularId,
    title: 'Future Offer',
    startHoursOffset: 2,
    endHoursOffset: 72,
  });
  for (let i = 0; i < 20; i++) {
    await seedOrder({
      restId: restPopularId,
      customerId: customerIds[i % 4]!,
      status: 'Delivered',
      daysAgo: i % 6,
    });
  }

  // 2) Brand-new restaurant (1 day old) WITH active menu, image, 1 active offer -> strong cold-start boost
  restNewBoostId = await createRestaurant({
    email: `rest-new-${randomUUID()}@example.com`,
    phone: '+201066660002',
    title: 'مطعم جديد مميز',
    imageUrl: 'https://example.com/new.webp',
    activationStatus: 'Active',
    ageDays: 1,
  });
  await seedProducts(restNewBoostId, 5, true);
  await seedOffer({
    restId: restNewBoostId,
    title: 'Launch Offer',
    startHoursOffset: -2,
    endHoursOffset: 48,
  });

  // 3) Older steady restaurant (45 days old), 2 valid orders + 10 customer-Cancelled orders (must NOT be penalized for Cancelled!)
  //    + 1 active product + 1 active offer -> should beat flaky restaurant with 10 Rejected orders
  restReliableOffersId = await createRestaurant({
    email: `rest-reliable-${randomUUID()}@example.com`,
    phone: '+201066660003',
    title: 'مطعم ملتزم',
    imageUrl: null,
    activationStatus: 'Active',
    ageDays: 45,
  });
  await seedProducts(restReliableOffersId, 2, true);
  await seedOffer({
    restId: restReliableOffersId,
    title: 'Steady Offer',
    startHoursOffset: -10,
    endHoursOffset: 48,
  });
  await seedOrder({
    restId: restReliableOffersId,
    customerId: customerIds[0]!,
    status: 'Delivered',
    daysAgo: 2,
  });
  await seedOrder({
    restId: restReliableOffersId,
    customerId: customerIds[1]!,
    status: 'Delivered',
    daysAgo: 4,
  });
  for (let i = 0; i < 10; i++) {
    await seedOrder({
      restId: restReliableOffersId,
      customerId: customerIds[2]!,
      status: 'Cancelled',
      daysAgo: 3,
    });
  }

  // 4) Older flaky restaurant (45 days old): same 2 Delivered orders + 12 Rejected/Failed orders, no offers, no image
  restFlakyId = await createRestaurant({
    email: `rest-flaky-${randomUUID()}@example.com`,
    phone: '+201066660004',
    title: 'مطعم كثير الرفض',
    imageUrl: null,
    activationStatus: 'Active',
    ageDays: 45,
  });
  await seedProducts(restFlakyId, 2, true);
  await seedOrder({
    restId: restFlakyId,
    customerId: customerIds[0]!,
    status: 'Delivered',
    daysAgo: 2,
  });
  await seedOrder({
    restId: restFlakyId,
    customerId: customerIds[1]!,
    status: 'Delivered',
    daysAgo: 4,
  });
  for (let i = 0; i < 12; i++) {
    await seedOrder({
      restId: restFlakyId,
      customerId: customerIds[2]!,
      status: i % 2 === 0 ? 'Rejected' : 'Failed',
      daysAgo: 2,
    });
  }

  // 5) Brand-new open restaurant (0 days old) with ZERO sellable menu (only inactive products & expired offer)
  //    MUST rank AFTER all open restaurants that have a sellable menu!
  restEmptyNewId = await createRestaurant({
    email: `rest-empty-${randomUUID()}@example.com`,
    phone: '+201066660005',
    title: 'مطعم جديد بدون منيو',
    imageUrl: 'https://example.com/empty.webp',
    activationStatus: 'Active',
    ageDays: 0,
  });
  await seedProducts(restEmptyNewId, 3, false);
  await seedOffer({
    restId: restEmptyNewId,
    title: 'Already Expired Offer',
    startHoursOffset: -48,
    endHoursOffset: -1,
  });

  // 6) Closed active restaurant with 30 Delivered orders & active offer -> MUST rank LAST (after all open restaurants!)
  const cairoFormatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Cairo',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  const [cairoH = 0] = cairoFormatter.format(new Date()).split(':').map(Number);
  const closedStart = `${String((cairoH + 3) % 24).padStart(2, '0')}:00:00`;
  const closedEnd = `${String((cairoH + 4) % 24).padStart(2, '0')}:00:00`;
  restClosedPopularId = await createRestaurant({
    email: `rest-closed-${randomUUID()}@example.com`,
    phone: '+201066660006',
    title: 'مطعم مغلق مشهور',
    imageUrl: 'https://example.com/closed.webp',
    opensAt: closedStart,
    closesAt: closedEnd,
    activationStatus: 'Active',
    ageDays: 30,
  });
  await seedProducts(restClosedPopularId, 6, true);
  await seedOffer({
    restId: restClosedPopularId,
    title: 'Closed Active Offer',
    startHoursOffset: -10,
    endHoursOffset: 72,
  });
  for (let i = 0; i < 30; i++) {
    await seedOrder({
      restId: restClosedPopularId,
      customerId: customerIds[i % 4]!,
      status: 'Delivered',
      daysAgo: 1,
    });
  }

  // 7) Pending restaurant (must NEVER appear)
  await createRestaurant({
    email: `rest-pending-${randomUUID()}@example.com`,
    phone: '+201066660007',
    title: 'مطعم قيد المراجعة',
    activationStatus: 'Pending',
  });
});

after(async () => {
  if (app) await app.close();
});

test('GET /api/v1/restaurants ranks open & stocked restaurants first by composite score and computes active_offers_count accurately', async () => {
  const res = await api()
    .get('/api/v1/restaurants')
    .query({ page: 1, per_page: 20 });
  assert.equal(res.status, 200);
  assert.equal(res.body.success, true);
  assert.deepEqual(res.body.meta, {
    page: 1,
    per_page: 20,
    total: 6,
    last_page: 1,
  });

  const items = res.body.data as Array<{
    rest_id: string;
    is_open: boolean;
    active_offers_count: number;
  }>;
  assert.deepEqual(
    items.map((r) => r.rest_id),
    [
      restPopularId,
      restNewBoostId,
      restReliableOffersId,
      restFlakyId,
      restEmptyNewId,
      restClosedPopularId,
    ],
  );

  // Verify automatic active_offers_count (excludes inactive, expired, and future offers)
  assert.equal(items[0]!.active_offers_count, 2);
  assert.equal(items[0]!.is_open, true);
  assert.equal(items[1]!.active_offers_count, 1);
  assert.equal(items[2]!.active_offers_count, 1);
  assert.equal(items[3]!.active_offers_count, 0);
  assert.equal(items[4]!.active_offers_count, 0);
  assert.equal(items[5]!.active_offers_count, 1);
  assert.equal(items[5]!.is_open, false);

  // GET /api/v1/restaurants/:rest_id must return the exact same server-computed active_offers_count
  const detail = await api().get(`/api/v1/restaurants/${restPopularId}`);
  assert.equal(detail.status, 200);
  assert.equal(detail.body.data.active_offers_count, 2);

  const emptyDetail = await api().get(`/api/v1/restaurants/${restEmptyNewId}`);
  assert.equal(emptyDetail.status, 200);
  assert.equal(emptyDetail.body.data.active_offers_count, 0);
});

test('GET /api/v1/restaurants supports pagination, limit/offset, trailing empty page total, and open_only filter', async () => {
  const page1 = await api()
    .get('/api/v1/restaurants')
    .query({ page: 1, per_page: 2 });
  assert.equal(page1.status, 200);
  assert.deepEqual(
    page1.body.data.map((r: { rest_id: string }) => r.rest_id),
    [restPopularId, restNewBoostId],
  );
  assert.deepEqual(page1.body.meta, {
    page: 1,
    per_page: 2,
    total: 6,
    last_page: 3,
  });

  const page2 = await api()
    .get('/api/v1/restaurants')
    .query({ limit: 2, offset: 2 });
  assert.equal(page2.status, 200);
  assert.deepEqual(
    page2.body.data.map((r: { rest_id: string }) => r.rest_id),
    [restReliableOffersId, restFlakyId],
  );
  assert.equal(page2.body.meta.page, 2);

  // Trailing out-of-range page preserves accurate meta.total
  const emptyPage = await api()
    .get('/api/v1/restaurants')
    .query({ page: 9, per_page: 2 });
  assert.equal(emptyPage.status, 200);
  assert.deepEqual(emptyPage.body.data, []);
  assert.deepEqual(emptyPage.body.meta, {
    page: 9,
    per_page: 2,
    total: 6,
    last_page: 3,
  });

  // open_only=true excludes closed restaurant
  const openOnly = await api()
    .get('/api/v1/restaurants')
    .query({ open_only: 'true' });
  assert.equal(openOnly.status, 200);
  assert.equal(openOnly.body.meta.total, 5);
  assert.ok(
    openOnly.body.data.every((r: { is_open: boolean }) => r.is_open === true),
  );
});

test('GET /api/v1/restaurants rejects invalid pagination, bad open_only, and deferred sort/location params', async () => {
  const badLimit = await api()
    .get('/api/v1/restaurants')
    .query({ per_page: 200 });
  assert.equal(badLimit.status, 422);
  assert.equal(badLimit.body.error.code, 'VALIDATION_ERROR');

  const badOpenOnly = await api()
    .get('/api/v1/restaurants')
    .query({ open_only: 'yes' });
  assert.equal(badOpenOnly.status, 422);

  const deferredSort = await api()
    .get('/api/v1/restaurants')
    .query({ sort: 'popular' });
  assert.equal(deferredSort.status, 422);

  const deferredGeo = await api()
    .get('/api/v1/restaurants')
    .query({ latitude: '30.5965', longitude: '32.2723' });
  assert.equal(deferredGeo.status, 422);
});
