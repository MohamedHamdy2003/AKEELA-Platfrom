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
    'TRUNCATE device_tokens, order_item_addons, order_items, orders, cart_item_addons, cart_items, carts, delivery_drivers, offers, category_addons, product_addons, addons, products, categories, customer_addresses, auth_sessions, auth_challenges, admin_profiles, delivery_company_profiles, restaurant_profiles, customer_profiles, users RESTART IDENTITY',
  );

  const crypto = app.get(AuthCryptoService);
  const hash = await crypto.hashPassword(commonPassword);

  const [adminRow] = (await db.query(
    `INSERT INTO users (full_name, email, phone_number, password_hash, role, is_active, email_verified_at)
     VALUES ('Platform Admin', 'admin-pol@example.com', '+201088880001', $1, 'Admin', true, NOW())
     RETURNING user_id::text AS user_id`,
    [hash],
  )) as Array<{ user_id: string }>;
  await db.query(`INSERT INTO admin_profiles (user_id) VALUES ($1)`, [
    adminRow!.user_id,
  ]);
  const adminLogin = await api()
    .post('/api/v1/auth/login')
    .send({ email: 'admin-pol@example.com', password: commonPassword })
    .expect(200);
  adminToken = adminLogin.body.data.tokens.access_token as string;

  const reg = await api()
    .post('/api/v1/auth/register')
    .send({
      full_name: 'Policy Customer',
      email: 'customer-pol@example.com',
      password: commonPassword,
      phone: '+201088880002',
    })
    .expect(201);
  await db.query(
    `UPDATE users SET email_verified_at = NOW() WHERE user_id = $1`,
    [reg.body.data.user_id],
  );
  const cusLogin = await api()
    .post('/api/v1/auth/login')
    .send({ email: 'customer-pol@example.com', password: commonPassword })
    .expect(200);
  customerToken = cusLogin.body.data.tokens.access_token as string;
});

after(async () => {
  await app.close();
});

test('Feature 19 — Public policies API and live legal web pages serve seeded Arabic policies', async () => {
  const listRes = await api().get('/api/v1/policies').expect(200);
  assert.equal(listRes.body.success, true);
  assert.equal(listRes.body.data.length, 6);
  assert.deepEqual(
    listRes.body.data.map((p: { slug: string }) => p.slug),
    [
      'privacy-policy',
      'terms-and-conditions',
      'account-deletion-policy',
      'cancellation-refund-policy',
      'delivery-policy',
      'payment-policy',
    ],
  );

  const legalOnly = await api()
    .get('/api/v1/policies?category=legal&include_sections=true')
    .expect(200);
  assert.equal(legalOnly.body.data.length, 3);
  assert.ok(Array.isArray(legalOnly.body.data[0].sections));
  assert.ok(legalOnly.body.data[0].sections.length >= 5);

  const detailRes = await api()
    .get('/api/v1/policies/privacy-policy')
    .expect(200);
  assert.equal(detailRes.body.data.slug, 'privacy-policy');
  assert.equal(detailRes.body.data.is_system, true);
  assert.ok(detailRes.body.data.public_url.endsWith('/legal/privacy-policy'));
  assert.ok(detailRes.body.data.sections.length >= 10);

  await api().get('/api/v1/policies/BAD SLUG!').expect(422);
  await api().get('/api/v1/policies/non-existent-policy').expect(404);

  const legalIndex = await api().get('/legal').expect(200);
  assert.match(String(legalIndex.headers['content-type']), /text\/html/);
  assert.equal(legalIndex.headers['referrer-policy'], 'no-referrer');
  assert.ok(legalIndex.text.includes('سياسة الخصوصية'));

  const privacyPage = await api().get('/privacy-policy').expect(200);
  assert.ok(privacyPage.text.includes('سياسة الخصوصية'));
  assert.ok(privacyPage.text.includes('/account-deletion'));

  const termsPage = await api().get('/terms').expect(200);
  assert.ok(termsPage.text.includes('الشروط والأحكام'));

  await api().get('/legal/does-not-exist').expect(404);
});

test('Feature 19 — Admin manages policies and clauses with role isolation, versioning, and system protection', async () => {
  // Non-Admin blocked
  await api()
    .get('/api/v1/admin/policies')
    .set('Authorization', `Bearer ${customerToken}`)
    .expect(403);

  const adminList = await api()
    .get('/api/v1/admin/policies')
    .set('Authorization', `Bearer ${adminToken}`)
    .expect(200);
  assert.equal(adminList.body.data.length, 6);
  const privacyId = adminList.body.data.find(
    (p: { slug: string }) => p.slug === 'privacy-policy',
  ).policy_id as string;

  // Store-required system policy cannot be deactivated or deleted
  const deactRes = await api()
    .patch(`/api/v1/admin/policies/${privacyId}`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ is_active: false })
    .expect(409);
  assert.equal(deactRes.body.error.code, 'SYSTEM_POLICY_PROTECTED');

  const delSysRes = await api()
    .delete(`/api/v1/admin/policies/${privacyId}`)
    .set('Authorization', `Bearer ${adminToken}`)
    .expect(409);
  assert.equal(delSysRes.body.error.code, 'SYSTEM_POLICY_PROTECTED');

  // Create custom policy with initial clause
  const created = await api()
    .post('/api/v1/admin/policies')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({
      slug: 'loyalty-policy',
      category: 'operational',
      title: 'سياسة نقاط الولاء',
      summary: 'قواعد اكتساب واستبدال نقاط الولاء للعملاء.',
      is_active: true,
      sections: [
        {
          title: 'اكتساب النقاط',
          content: 'يكتسب العميل نقاطًا تلقائيًا بعد كل طلب مكتمل.',
        },
      ],
    })
    .expect(201);
  const customId = created.body.data.policy_id as string;
  assert.equal(created.body.data.version, 1);
  assert.equal(created.body.data.sections.length, 1);

  // Duplicate slug rejected with 409
  await api()
    .post('/api/v1/admin/policies')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({
      slug: 'loyalty-policy',
      category: 'operational',
      title: 'مكرر',
      summary: 'وصف مكرر للتجربة.',
    })
    .expect(409);

  // Newly created policy is immediately visible on public API & web page (cache invalidated)
  const pubCustom = await api()
    .get('/api/v1/policies/loyalty-policy')
    .expect(200);
  assert.equal(pubCustom.body.data.title, 'سياسة نقاط الولاء');

  // Add second clause -> version bumps to 2
  const addedSection = await api()
    .post(`/api/v1/admin/policies/${customId}/sections`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({
      title: 'استبدال النقاط',
      content: 'يمكن استبدال النقاط المتراكمة وفق الحدود المعلنة.',
    })
    .expect(201);
  const section2Id = addedSection.body.data.section_id as string;
  assert.equal(addedSection.body.data.display_order, 2);

  // Reorder clause 2 to position 1 & edit title -> version bumps to 3
  const movedSection = await api()
    .patch(`/api/v1/admin/policies/${customId}/sections/${section2Id}`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({
      title: 'استبدال النقاط المحدّث',
      display_order: 1,
    })
    .expect(200);
  assert.equal(movedSection.body.data.display_order, 1);

  const afterMove = await api()
    .get(`/api/v1/admin/policies/${customId}`)
    .set('Authorization', `Bearer ${adminToken}`)
    .expect(200);
  assert.equal(afterMove.body.data.version, 3);
  assert.equal(afterMove.body.data.sections[0].section_id, section2Id);

  // Unpublish custom policy -> disappears from public endpoint (404)
  await api()
    .patch(`/api/v1/admin/policies/${customId}`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ is_active: false })
    .expect(200);
  await api().get('/api/v1/policies/loyalty-policy').expect(404);

  // Delete clause 2 and then delete custom policy
  await api()
    .delete(`/api/v1/admin/policies/${customId}/sections/${section2Id}`)
    .set('Authorization', `Bearer ${adminToken}`)
    .expect(200);

  await api()
    .delete(`/api/v1/admin/policies/${customId}`)
    .set('Authorization', `Bearer ${adminToken}`)
    .expect(200);

  // Back to 6 seeded policies
  const finalList = await api().get('/api/v1/policies').expect(200);
  assert.equal(finalList.body.data.length, 6);
});
