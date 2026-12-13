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
import { AuthCryptoService } from '../../src/modules/auth/auth-crypto.service';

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
let adminToken: string;
let restId: string;
let prodId: string;
let restaurantToken: string;
const commonPassword = 'TestPassword123';

function api() {
  return request(app.getHttpServer());
}

async function registerVerifiedCustomer(email: string, phone: string) {
  const reg = await api()
    .post('/api/v1/auth/register')
    .send({
      full_name: 'Customer Test',
      email,
      password: commonPassword,
      phone,
    })
    .expect(201);
  const userId = reg.body.data.user_id as string;
  await db.query(
    `UPDATE users SET email_verified_at = NOW() WHERE user_id = $1`,
    [userId],
  );
  const login = await api()
    .post('/api/v1/auth/login')
    .send({ email, password: commonPassword })
    .expect(200);
  return {
    userId,
    accessToken: login.body.data.tokens.access_token as string,
    refreshToken: login.body.data.tokens.refresh_token as string,
  };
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

  // Seed Admin
  const crypto = app.get(AuthCryptoService);
  const adminHash = await crypto.hashPassword(commonPassword);
  const [adminRow] = (await db.query(
    `INSERT INTO users (full_name, email, phone_number, password_hash, role, is_active, email_verified_at)
     VALUES ('Platform Admin', 'admin-del@example.com', '+201099990001', $1, 'Admin', true, NOW())
     RETURNING user_id::text AS user_id`,
    [adminHash],
  )) as Array<{ user_id: string }>;
  await db.query(`INSERT INTO admin_profiles (user_id) VALUES ($1)`, [
    adminRow!.user_id,
  ]);
  const adminLogin = await api()
    .post('/api/v1/auth/login')
    .send({ email: 'admin-del@example.com', password: commonPassword })
    .expect(200);
  adminToken = adminLogin.body.data.tokens.access_token as string;

  // Seed active Restaurant + 1 active Product
  const restEmail = `rest-del-${randomUUID()}@example.com`;
  const restReg = await api()
    .post('/api/v1/auth/register/restaurant')
    .send({
      full_name: 'Restaurant Owner',
      email: restEmail,
      password: commonPassword,
      phone: '+201099990002',
      profile: {
        rest_title: 'Test Kitchen',
        rest_address: '10 Main St, Ismailia',
        longitude: '32.2723000',
        latitude: '30.5965000',
        opens_at: '00:00:00',
        closes_at: '23:59:59',
      },
    })
    .expect(201);
  restId = restReg.body.data.profile.rest_id as string;
  await db.query(
    `UPDATE users SET email_verified_at = NOW() WHERE email = $1`,
    [restEmail],
  );
  await db.query(
    `UPDATE restaurant_profiles SET activation_status = 'Active', is_active = true WHERE rest_id = $1`,
    [restId],
  );
  const restLogin = await api()
    .post('/api/v1/auth/login')
    .send({ email: restEmail, password: commonPassword })
    .expect(200);
  restaurantToken = restLogin.body.data.tokens.access_token as string;

  const [cat] = (await db.query(
    `INSERT INTO categories (rest_id, cat_title, display_order, is_active) VALUES ($1, 'Main', 1, true) RETURNING cat_id::text AS cat_id`,
    [restId],
  )) as Array<{ cat_id: string }>;
  const [prod] = (await db.query(
    `INSERT INTO products (rest_id, cat_id, prod_name, price, is_active) VALUES ($1, $2, 'Burger', '50.00', true) RETURNING prod_id::text AS prod_id`,
    [restId, cat!.cat_id],
  )) as Array<{ prod_id: string }>;
  prodId = prod!.prod_id;
});

after(async () => {
  if (app) await app.close();
});

test('GET /account-deletion is publicly accessible without auth and returns hardened HTML', async () => {
  const res = await api().get('/account-deletion').expect(200);
  assert.match(res.headers['content-type'] ?? '', /text\/html/i);
  assert.equal(res.headers['x-frame-options'], 'DENY');
  assert.ok(res.text.includes('AKEELA'));
});

test('DELETE /api/v1/me rejects non-Customer roles and wrong passwords', async () => {
  await api()
    .delete('/api/v1/me')
    .set('Authorization', `Bearer ${restaurantToken}`)
    .send({ password: commonPassword })
    .expect(403);

  const cust = await registerVerifiedCustomer(
    `wrongpw-${randomUUID()}@example.com`,
    '+201099990010',
  );
  await api()
    .delete('/api/v1/me')
    .set('Authorization', `Bearer ${cust.accessToken}`)
    .send({ password: 'WrongPassword1' })
    .expect(401);

  // Account and session remain intact after wrong password
  await api()
    .get('/api/v1/me')
    .set('Authorization', `Bearer ${cust.accessToken}`)
    .expect(200);
});

test('DELETE /api/v1/me hard-deletes zero-order customer, clears related data, and frees email/phone for re-registration', async () => {
  const email = `zero-orders-${randomUUID()}@example.com`;
  const phone = '+201099990011';
  const cust = await registerVerifiedCustomer(email, phone);

  // Add saved address, cart item, and device token
  await api()
    .post('/api/v1/customer/addresses')
    .set('Authorization', `Bearer ${cust.accessToken}`)
    .send({
      address_title: 'Home',
      address_line: '5 Nile St',
      longitude: '32.2723000',
      latitude: '30.5965000',
    })
    .expect(201);
  await api()
    .post('/api/v1/customer/cart/items')
    .set('Authorization', `Bearer ${cust.accessToken}`)
    .send({ rest_id: restId, prod_id: prodId, quantity: 1 })
    .expect(201);
  await api()
    .put('/api/v1/me/device-tokens')
    .set('Authorization', `Bearer ${cust.accessToken}`)
    .send({
      fcm_token: `tok-${randomUUID()}-01234567890123456789`,
      platform: 'android',
    })
    .expect(200);

  const del = await api()
    .delete('/api/v1/me')
    .set('Authorization', `Bearer ${cust.accessToken}`)
    .send({ password: commonPassword })
    .expect(200);
  assert.equal(del.body.success, true);

  // Tokens are immediately invalid
  await api()
    .get('/api/v1/me')
    .set('Authorization', `Bearer ${cust.accessToken}`)
    .expect(401);
  await api()
    .post('/api/v1/auth/refresh')
    .send({ refresh_token: cust.refreshToken })
    .expect(401);

  // User and all dependent rows are completely gone
  const [userCount] = (await db.query(
    `SELECT COUNT(*)::int AS c FROM users WHERE user_id = $1`,
    [cust.userId],
  )) as Array<{ c: number }>;
  assert.equal(userCount!.c, 0);

  // Same email and phone can be registered fresh immediately
  await api()
    .post('/api/v1/auth/register')
    .send({
      full_name: 'Returning Customer',
      email,
      password: commonPassword,
      phone,
    })
    .expect(201);
});

test('DELETE /api/v1/me blocks on active order, then anonymizes PII after cancellation while preserving order history and blocking Admin reactivation', async () => {
  const email = `with-order-${randomUUID()}@example.com`;
  const phone = '+201099990012';
  const cust = await registerVerifiedCustomer(email, phone);

  await api()
    .post('/api/v1/customer/addresses')
    .set('Authorization', `Bearer ${cust.accessToken}`)
    .send({
      address_title: 'Work',
      address_line: '22 Canal Rd',
      longitude: '32.2723000',
      latitude: '30.5965000',
    })
    .expect(201);
  await api()
    .post('/api/v1/customer/cart/items')
    .set('Authorization', `Bearer ${cust.accessToken}`)
    .send({ rest_id: restId, prod_id: prodId, quantity: 1 })
    .expect(201);
  const placed = await api()
    .post('/api/v1/customer/orders')
    .set('Authorization', `Bearer ${cust.accessToken}`)
    .send({
      delivery_address: {
        address_line: '22 Canal Rd',
        longitude: '32.2723000',
        latitude: '30.5965000',
      },
    })
    .expect(201);
  const orderId = placed.body.data.order_id as string;

  // Active Pending order blocks deletion with 409 ACTIVE_ORDER_EXISTS
  const blocked = await api()
    .delete('/api/v1/me')
    .set('Authorization', `Bearer ${cust.accessToken}`)
    .send({ password: commonPassword })
    .expect(409);
  assert.equal(blocked.body.error.code, 'ACTIVE_ORDER_EXISTS');

  // Cancel order -> now historical only -> deletion succeeds via PII anonymization
  await api()
    .post(`/api/v1/customer/orders/${orderId}/cancel`)
    .set('Authorization', `Bearer ${cust.accessToken}`)
    .expect(200);

  await api()
    .delete('/api/v1/me')
    .set('Authorization', `Bearer ${cust.accessToken}`)
    .send({ password: commonPassword })
    .expect(200);

  // Order snapshot remains intact
  const [orderRow] = (await db.query(
    `SELECT order_id::text AS order_id, status FROM orders WHERE order_id = $1`,
    [orderId],
  )) as Array<{ order_id: string; status: string }>;
  assert.equal(orderRow!.order_id, orderId);
  assert.equal(orderRow!.status, 'Cancelled');

  // Addresses deleted and user PII scrubbed
  const [addrCount] = (await db.query(
    `SELECT COUNT(*)::int AS c FROM customer_addresses WHERE user_id = $1`,
    [cust.userId],
  )) as Array<{ c: number }>;
  assert.equal(addrCount!.c, 0);

  const [anonUser] = (await db.query(
    `SELECT full_name, email, phone_number, is_active, email_verified_at, deleted_at FROM users WHERE user_id = $1`,
    [cust.userId],
  )) as Array<{
    full_name: string;
    email: string;
    phone_number: string;
    is_active: boolean;
    email_verified_at: Date | null;
    deleted_at: Date | null;
  }>;
  assert.equal(anonUser!.full_name, 'Deleted Account');
  assert.match(
    anonUser!.email,
    /^deleted-\d+-[0-9a-f]{12}@deleted\.akeela\.invalid$/,
  );
  assert.equal(anonUser!.phone_number, `del-${cust.userId}`);
  assert.equal(anonUser!.is_active, false);
  assert.equal(anonUser!.email_verified_at, null);
  assert.ok(anonUser!.deleted_at !== null);

  // Old login & tokens fail
  await api()
    .post('/api/v1/auth/login')
    .send({ email, password: commonPassword })
    .expect(401);
  await api()
    .get('/api/v1/me')
    .set('Authorization', `Bearer ${cust.accessToken}`)
    .expect(401);

  // Admin cannot reactivate a deleted account
  await api()
    .patch(`/api/v1/admin/users/${cust.userId}/activity`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ is_active: true })
    .expect(409);

  // Original email and phone are released for fresh registration
  await api()
    .post('/api/v1/auth/register')
    .send({
      full_name: 'New Registration',
      email,
      password: commonPassword,
      phone,
    })
    .expect(201);
});

test('POST /api/v1/auth/delete-account deletes an unverified Customer account without requiring login and hides deleted users from admin list', async () => {
  const email = `unverified-del-${randomUUID()}@example.com`;
  const phone = '+201099990019';
  const reg = await api()
    .post('/api/v1/auth/register')
    .send({
      full_name: 'Unverified Customer',
      email,
      password: commonPassword,
      phone,
    })
    .expect(201);
  const userId = reg.body.data.user_id as string;

  // Wrong password -> 401
  await api()
    .post('/api/v1/auth/delete-account')
    .send({ email, password: 'WrongPassword1' })
    .expect(401);

  // Valid credentials delete unverified customer immediately
  await api()
    .post('/api/v1/auth/delete-account')
    .send({ email, password: commonPassword })
    .expect(200);

  const [countRow] = (await db.query(
    `SELECT COUNT(*)::int AS c FROM users WHERE user_id = $1`,
    [userId],
  )) as Array<{ c: number }>;
  assert.equal(countRow!.c, 0);

  // Admin user list excludes anonymized soft-deleted accounts
  const listRes = await api()
    .get('/api/v1/admin/users?per_page=100')
    .set('Authorization', `Bearer ${adminToken}`)
    .expect(200);
  const listed = listRes.body.data as Array<{ deleted_at?: string | null }>;
  assert.equal(
    listed.every((u) => u.deleted_at === null),
    true,
  );
});
