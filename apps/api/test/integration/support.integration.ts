import 'reflect-metadata';
import { strict as assert } from 'node:assert';
import { after, before, test } from 'node:test';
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
let customerToken: string;
const commonPassword = 'TestPassword123';

function api() {
  return request(app.getHttpServer());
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
    'TRUNCATE support_phones, device_tokens, order_item_addons, order_items, orders, cart_item_addons, cart_items, carts, delivery_drivers, offers, category_addons, product_addons, addons, products, categories, customer_addresses, auth_sessions, auth_challenges, admin_profiles, delivery_company_profiles, restaurant_profiles, customer_profiles, users RESTART IDENTITY',
  );

  const crypto = app.get(AuthCryptoService);
  const hash = await crypto.hashPassword(commonPassword);

  const [adminRow] = (await db.query(
    `INSERT INTO users (full_name, email, phone_number, password_hash, role, is_active, email_verified_at)
     VALUES ('Platform Admin', 'admin-sup@example.com', '+201077770001', $1, 'Admin', true, NOW())
     RETURNING user_id::text AS user_id`,
    [hash],
  )) as Array<{ user_id: string }>;
  await db.query(`INSERT INTO admin_profiles (user_id) VALUES ($1)`, [
    adminRow!.user_id,
  ]);
  const adminLogin = await api()
    .post('/api/v1/auth/login')
    .send({ email: 'admin-sup@example.com', password: commonPassword })
    .expect(200);
  adminToken = adminLogin.body.data.tokens.access_token as string;

  const reg = await api()
    .post('/api/v1/auth/register')
    .send({
      full_name: 'Support Customer',
      email: 'customer-sup@example.com',
      password: commonPassword,
      phone: '+201077770002',
    })
    .expect(201);
  await db.query(
    `UPDATE users SET email_verified_at = NOW() WHERE user_id = $1`,
    [reg.body.data.user_id],
  );
  const cusLogin = await api()
    .post('/api/v1/auth/login')
    .send({ email: 'customer-sup@example.com', password: commonPassword })
    .expect(200);
  customerToken = cusLogin.body.data.tokens.access_token as string;
});

after(async () => {
  await app.close();
});

test('Feature 20 — Public support phones API and Admin CRUD with ordering, WhatsApp checks, and cache invalidation', async () => {
  // Initially empty and publicly accessible without JWT
  const emptyPublic = await api().get('/api/v1/support/phones').expect(200);
  assert.deepEqual(emptyPublic.body.data, []);

  // Non-Admin blocked from Admin routes
  await api()
    .get('/api/v1/admin/support/phones')
    .set('Authorization', `Bearer ${customerToken}`)
    .expect(403);
  await api()
    .post('/api/v1/admin/support/phones')
    .set('Authorization', `Bearer ${customerToken}`)
    .send({ label: 'دعم', phone_number: '+201001234567' })
    .expect(403);

  // WhatsApp on a short hotline rejected with 422
  await api()
    .post('/api/v1/admin/support/phones')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({
      label: 'الخط الساخن',
      phone_number: '19123',
      has_whatsapp: true,
    })
    .expect(422);

  // Add first local WhatsApp-enabled support phone without leading +
  const first = await api()
    .post('/api/v1/admin/support/phones')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({
      label: 'خدمة العملاء الرئيسية',
      phone_number: '0100-123-4567',
      has_whatsapp: true,
    })
    .expect(201);
  assert.equal(first.body.data.phone_number, '01001234567');
  assert.equal(first.body.data.display_order, 1);
  assert.equal(first.body.data.has_whatsapp, true);
  assert.equal(first.body.data.working_hours, null);
  const firstId = first.body.data.phone_id as string;

  // Duplicate number rejected with 409
  await api()
    .post('/api/v1/admin/support/phones')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({
      label: 'رقم مكرر',
      phone_number: '01001234567',
    })
    .expect(409);

  // Edit first phone to international format with + and back to local without +
  const editedIntl = await api()
    .patch(`/api/v1/admin/support/phones/${firstId}`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ phone_number: '+20 100-123-4567', has_whatsapp: true })
    .expect(200);
  assert.equal(editedIntl.body.data.phone_number, '+201001234567');

  const editedLocal = await api()
    .patch(`/api/v1/admin/support/phones/${firstId}`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ phone_number: '01001234567' })
    .expect(200);
  assert.equal(editedLocal.body.data.phone_number, '01001234567');

  // Add second short hotline (active) and third hidden backup line
  const second = await api()
    .post('/api/v1/admin/support/phones')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({
      label: 'الخط الساخن',
      phone_number: '19123',
      has_whatsapp: false,
      working_hours: '24 ساعة',
    })
    .expect(201);
  const secondId = second.body.data.phone_id as string;

  const third = await api()
    .post('/api/v1/admin/support/phones')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({
      label: 'خط احتياطي',
      phone_number: '+201009999999',
      is_active: false,
    })
    .expect(201);
  const thirdId = third.body.data.phone_id as string;

  // Public API returns only the 2 active phones in order (cache invalidated)
  const pubRes = await api().get('/api/v1/support/phones').expect(200);
  assert.equal(pubRes.body.data.length, 2);
  assert.deepEqual(
    pubRes.body.data.map((p: { phone_id: string }) => p.phone_id),
    [firstId, secondId],
  );

  // Admin list sees all 3 and supports is_active filter
  const admAll = await api()
    .get('/api/v1/admin/support/phones')
    .set('Authorization', `Bearer ${adminToken}`)
    .expect(200);
  assert.equal(admAll.body.data.length, 3);

  const admHidden = await api()
    .get('/api/v1/admin/support/phones?is_active=false')
    .set('Authorization', `Bearer ${adminToken}`)
    .expect(200);
  assert.equal(admHidden.body.data.length, 1);
  assert.equal(admHidden.body.data[0].phone_id, thirdId);

  // Move second phone to position 1 & update label
  const moved = await api()
    .patch(`/api/v1/admin/support/phones/${secondId}`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ label: 'الخط الساخن الموحّد', display_order: 1 })
    .expect(200);
  assert.equal(moved.body.data.display_order, 1);

  const pubAfterMove = await api().get('/api/v1/support/phones').expect(200);
  assert.deepEqual(
    pubAfterMove.body.data.map((p: { phone_id: string }) => p.phone_id),
    [secondId, firstId],
  );

  // Delete hidden phone and confirm remaining order stays contiguous 1..2
  await api()
    .delete(`/api/v1/admin/support/phones/${thirdId}`)
    .set('Authorization', `Bearer ${adminToken}`)
    .expect(200);

  const admAfterDel = await api()
    .get('/api/v1/admin/support/phones')
    .set('Authorization', `Bearer ${adminToken}`)
    .expect(200);
  assert.deepEqual(
    admAfterDel.body.data.map(
      (p: { display_order: number }) => p.display_order,
    ),
    [1, 2],
  );
});
