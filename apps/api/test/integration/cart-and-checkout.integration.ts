import 'reflect-metadata';
import { strict as assert } from 'node:assert';
import { after, before, test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import { config as loadEnv } from 'dotenv';
import request from 'supertest';
import sharp from 'sharp';
import { mkdtemp, rm, readdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ConfigService } from '@nestjs/config';
let imageDir: string;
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

import { AuthCryptoService } from '../../src/modules/auth/auth-crypto.service';
let app: INestApplication;
let db: DataSource;
const tokens: string[] = [];
const userIds: string[] = [];
let restId: string;
let catId: string;
let prodId: string;
let addonId: string;
let offerId: string;
let savedId: string;
const address = {
  address_line: 'New Street',
  longitude: '32.2800000',
  latitude: '30.6000000',
};
const api = () => request(app.getHttpServer());
const auth = (index = 0) => `Bearer ${tokens[index]}`;
const add = (quantity = 1, addons = [{ addon_id: addonId, quantity }]) =>
  api()
    .post('/api/v1/customer/cart/items')
    .set('Authorization', auth())
    .send({ rest_id: restId, prod_id: prodId, quantity, addons });
before(async () => {
  const { AppModule } = await import('../../src/app.module');
  const module = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();
  app = module.createNestApplication();
  imageDir = await mkdtemp(join(tmpdir(), 'akeela-images-test-'));
  app.get(ConfigService).set('IMAGE_STORAGE_PATH', imageDir);
  app.get(ConfigService).set('PUBLIC_BASE_URL', 'http://localhost:3000');
  configureApplication(app, [], false, imageDir);
  await app.init();
  db = app.get(DataSource);
  await db.runMigrations({ transaction: 'all' });
  await db.query(
    'TRUNCATE device_tokens, order_item_addons,order_items,orders,cart_item_addons,cart_items,carts,delivery_drivers,offers,category_addons, product_addons,addons,products,categories,customer_addresses,auth_sessions,auth_challenges,admin_profiles,delivery_company_profiles,restaurant_profiles,customer_profiles,users RESTART IDENTITY',
  );
  const hash = await app.get(AuthCryptoService).hashPassword('TestPassword123');
  for (const index of [0, 1, 2]) {
    const email = `checkout-${index}-${randomUUID()}@example.com`;
    const role = index === 2 ? 'Restaurant' : 'Customer';
    const [user] = await db.query(
      'INSERT INTO users(full_name,email,password_hash,phone_number,role,email_verified_at) VALUES($1,$2,$3,$4,$5,now()) RETURNING user_id',
      ['Test User', email, hash, `+20111111110${index}`, role],
    );
    userIds.push(user.user_id);
    if (role === 'Customer')
      await db.query('INSERT INTO customer_profiles(user_id) VALUES($1)', [
        user.user_id,
      ]);
    else {
      const [rest] = await db.query(
        "INSERT INTO restaurant_profiles(user_id,rest_title,rest_address,longitude,latitude,opens_at,closes_at,activation_status) VALUES($1,'Test Kitchen','Street',32.28,30.60,'00:00:00','23:59:59','Active') RETURNING rest_id",
        [user.user_id],
      );
      restId = rest.rest_id;
    }
    const login = await api()
      .post('/api/v1/auth/login')
      .send({ email, password: 'TestPassword123' })
      .expect(200);
    tokens.push(login.body.data.tokens.access_token);
  }
  const [cat] = await db.query(
    "INSERT INTO categories(rest_id,cat_title) VALUES($1,'Food') RETURNING cat_id",
    [restId],
  );
  catId = cat.cat_id;
  const [prod] = await db.query(
    "INSERT INTO products(rest_id,cat_id,prod_name,price) VALUES($1,$2,'Burger','3.10') RETURNING prod_id",
    [restId, catId],
  );
  prodId = prod.prod_id;
  const [addon] = await db.query(
    "INSERT INTO addons(rest_id,addon_name,addon_price) VALUES($1,'Cheese','0.29') RETURNING addon_id",
    [restId],
  );
  addonId = addon.addon_id;
  await db.query(
    'INSERT INTO product_addons(rest_id,prod_id,addon_id) VALUES($1,$2,$3)',
    [restId, prodId, addonId],
  );
  const [offer] = await db.query(
    "INSERT INTO offers(rest_id,offer_title,initial_price,real_price,starts_at,expires_at) VALUES($1,'Offer',20,10,now()-interval '1 day',now()+interval '1 day') RETURNING offer_id",
    [restId],
  );
  offerId = offer.offer_id;
  const saved = await api()
    .post('/api/v1/customer/addresses')
    .set('Authorization', auth())
    .send({ ...address, address_title: 'Home' })
    .expect(201);
  savedId = saved.body.data.address_id;
});
after(async () => {
  if (app) await app.close();
  if (imageDir) await rm(imageDir, { recursive: true, force: true });
});
test('Features 11 and 12: cart and checkout with actual PostgreSQL', async (t) => {
  await t.test('customer role, strict allowlists and empty cart', async () => {
    await api().get('/api/v1/customer/cart').expect(401);
    await api()
      .get('/api/v1/customer/cart')
      .set('Authorization', auth(2))
      .expect(403);
    const empty = await api()
      .get('/api/v1/customer/cart')
      .set('Authorization', auth())
      .expect(200);
    assert.equal(empty.body.data.cart_id, null);
    assert.equal(empty.body.data.rest_id, null);
    assert.equal(empty.body.data.rest_title, null);
    assert.equal(empty.body.data.rest_image_url_mobile, null);
    await add(0).expect(422);
    await api()
      .post('/api/v1/customer/orders')
      .set('Authorization', auth())
      .send({ delivery_address: address, checkout_key: 'rejected' })
      .expect(422);
    await api()
      .post('/api/v1/customer/orders')
      .set('Authorization', auth())
      .send({ delivery_address: [address] })
      .expect(422);
  });
  await t.test(
    'concurrent first adds merge choices; distinct addon ratios stay separate',
    async () => {
      const results = await Promise.all([add(), add()]);
      assert.deepEqual(
        results.map((r) => r.status),
        [201, 201],
      );
      const cart = await api()
        .get('/api/v1/customer/cart')
        .set('Authorization', auth())
        .expect(200);
      assert.equal(cart.body.data.items.length, 1);
      assert.equal(cart.body.data.items[0].quantity, 2);
      assert.equal(cart.body.data.items[0].addons[0].quantity, 2);
      assert.equal(cart.body.data.subtotal, '6.78');
      await add(1, [{ addon_id: addonId, quantity: 2 }]).expect(201);
      const distinct = await api()
        .get('/api/v1/customer/cart')
        .set('Authorization', auth())
        .expect(200);
      assert.equal(distinct.body.data.items.length, 2);
      const id = distinct.body.data.items[0].cart_item_id;
      await api()
        .patch(`/api/v1/customer/cart/items/${id}`)
        .set('Authorization', auth(1))
        .send({ quantity: 2 })
        .expect(404);
      await api()
        .patch(`/api/v1/customer/cart/items/${id}`)
        .set('Authorization', auth())
        .send({ quantity: 3 })
        .expect(422);
      await api()
        .patch(`/api/v1/customer/cart/items/${id}`)
        .set('Authorization', auth())
        .send({ quantity: 0 })
        .expect(200);
      await api()
        .post('/api/v1/customer/cart/items')
        .set('Authorization', auth())
        .send({ rest_id: '999', prod_id: prodId, quantity: 1 })
        .expect(409);
      await api()
        .delete('/api/v1/customer/cart')
        .set('Authorization', auth())
        .expect(200);
      // Removing the last item clears the parent cart so switching restaurants does not 409.
      const single = await add().expect(201);
      const singleItemId = single.body.data.items[0].cart_item_id;
      const clearedByZero = await api()
        .patch(`/api/v1/customer/cart/items/${singleItemId}`)
        .set('Authorization', auth())
        .send({ quantity: 0 })
        .expect(200);
      assert.equal(clearedByZero.body.data.cart_id, null);
      assert.equal(clearedByZero.body.data.rest_title, null);
      assert.equal(clearedByZero.body.data.rest_image_url_mobile, null);
      assert.deepEqual(clearedByZero.body.data.items, []);
    },
  );
  await t.test(
    'cart and quote expose live restaurant metadata and product/offer item images',
    async () => {
      const restImg = 'http://localhost:3000/images/rest-logo.webp';
      const prodImg = 'http://localhost:3000/images/burger.webp';
      const offerImg = 'http://localhost:3000/images/combo.webp';
      await db.query(
        'UPDATE restaurant_profiles SET rest_image_url_mobile=$1 WHERE rest_id=$2',
        [restImg, restId],
      );
      await db.query('UPDATE products SET prod_image_url=$1 WHERE prod_id=$2', [
        prodImg,
        prodId,
      ]);
      await db.query('UPDATE offers SET offer_image_url=$1 WHERE offer_id=$2', [
        offerImg,
        offerId,
      ]);
      try {
        const addedProd = await add(1, []).expect(201);
        assert.equal(addedProd.body.data.rest_title, 'Test Kitchen');
        assert.equal(addedProd.body.data.rest_image_url_mobile, restImg);
        assert.equal(addedProd.body.data.items[0].item_image_url, prodImg);

        const addedOffer = await api()
          .post('/api/v1/customer/cart/items')
          .set('Authorization', auth())
          .send({ rest_id: restId, offer_id: offerId, quantity: 1 })
          .expect(201);
        assert.equal(addedOffer.body.data.items.length, 2);
        const prodLine = addedOffer.body.data.items.find(
          (i: { prod_id: string | null }) => i.prod_id === prodId,
        );
        const offerLine = addedOffer.body.data.items.find(
          (i: { offer_id: string | null }) => i.offer_id === offerId,
        );
        assert.equal(prodLine.item_image_url, prodImg);
        assert.equal(offerLine.item_image_url, offerImg);

        const quoteWithImages = await api()
          .post('/api/v1/customer/cart/quote')
          .set('Authorization', auth())
          .send({ address_id: savedId })
          .expect(200);
        assert.equal(quoteWithImages.body.data.cart.rest_title, 'Test Kitchen');
        assert.equal(
          quoteWithImages.body.data.cart.rest_image_url_mobile,
          restImg,
        );
        assert.equal(
          quoteWithImages.body.data.cart.items[0].item_image_url,
          prodImg,
        );
        assert.equal(
          quoteWithImages.body.data.cart.items[1].item_image_url,
          offerImg,
        );

        await db.query(
          'UPDATE products SET prod_image_url=NULL WHERE prod_id=$1',
          [prodId],
        );
        const refreshed = await api()
          .get('/api/v1/customer/cart')
          .set('Authorization', auth())
          .expect(200);
        assert.equal(refreshed.body.data.items[0].item_image_url, null);
        assert.equal(refreshed.body.data.items[1].item_image_url, offerImg);

        const cleared = await api()
          .delete('/api/v1/customer/cart')
          .set('Authorization', auth())
          .expect(200);
        assert.equal(cleared.body.data.rest_title, null);
        assert.equal(cleared.body.data.rest_image_url_mobile, null);
      } finally {
        await db.query(
          'UPDATE restaurant_profiles SET rest_image_url_mobile=NULL WHERE rest_id=$1',
          [restId],
        );
        await db.query(
          'UPDATE products SET prod_image_url=NULL WHERE prod_id=$1',
          [prodId],
        );
        await db.query(
          'UPDATE offers SET offer_image_url=NULL WHERE offer_id=$1',
          [offerId],
        );
      }
    },
  );
  await t.test(
    'per-item notes stay separate when different, merge when equal, update/clear via PATCH, and snapshot onto order_items',
    async () => {
      // 1) Two items with different notes must stay separate cart lines
      const first = await api()
        .post('/api/v1/customer/cart/items')
        .set('Authorization', auth())
        .send({
          rest_id: restId,
          prod_id: prodId,
          quantity: 1,
          notes: '  بدون بصل  ',
        })
        .expect(201);
      assert.equal(first.body.data.items.length, 1);
      assert.equal(first.body.data.items[0].notes, 'بدون بصل');

      const second = await api()
        .post('/api/v1/customer/cart/items')
        .set('Authorization', auth())
        .send({
          rest_id: restId,
          prod_id: prodId,
          quantity: 1,
          notes: 'زيادة شطة',
        })
        .expect(201);
      assert.equal(second.body.data.items.length, 2);

      // 2) Adding again with matching trimmed note merges onto the first line
      const merged = await api()
        .post('/api/v1/customer/cart/items')
        .set('Authorization', auth())
        .send({
          rest_id: restId,
          prod_id: prodId,
          quantity: 1,
          notes: 'بدون بصل',
        })
        .expect(201);
      assert.equal(merged.body.data.items.length, 2);
      const noOnionLine = merged.body.data.items.find(
        (i: { notes: string | null }) => i.notes === 'بدون بصل',
      );
      const spicyLine = merged.body.data.items.find(
        (i: { notes: string | null }) => i.notes === 'زيادة شطة',
      );
      assert.equal(noOnionLine.quantity, 2);
      assert.equal(spicyLine.quantity, 1);

      // 3) PATCH updates note, omitting preserves note, null clears note
      const updated = await api()
        .patch(`/api/v1/customer/cart/items/${spicyLine.cart_item_id}`)
        .set('Authorization', auth())
        .send({ notes: 'شطة خفيفة' })
        .expect(200);
      const updatedSpicy = updated.body.data.items.find(
        (i: { cart_item_id: string }) =>
          i.cart_item_id === spicyLine.cart_item_id,
      );
      assert.equal(updatedSpicy.notes, 'شطة خفيفة');

      const preserved = await api()
        .patch(`/api/v1/customer/cart/items/${spicyLine.cart_item_id}`)
        .set('Authorization', auth())
        .send({ quantity: 2 })
        .expect(200);
      const preservedSpicy = preserved.body.data.items.find(
        (i: { cart_item_id: string }) =>
          i.cart_item_id === spicyLine.cart_item_id,
      );
      assert.equal(preservedSpicy.notes, 'شطة خفيفة');
      assert.equal(preservedSpicy.quantity, 2);

      const clearedNote = await api()
        .patch(`/api/v1/customer/cart/items/${spicyLine.cart_item_id}`)
        .set('Authorization', auth())
        .send({ notes: null })
        .expect(200);
      const clearedSpicy = clearedNote.body.data.items.find(
        (i: { cart_item_id: string }) =>
          i.cart_item_id === spicyLine.cart_item_id,
      );
      assert.equal(clearedSpicy.notes, null);

      // 4) Checkout snapshots both order-level notes and per-item notes
      const placed = await api()
        .post('/api/v1/customer/orders')
        .set('Authorization', auth())
        .send({
          delivery_address: address,
          notes: 'رن الجرس عند الوصول',
        })
        .expect(201);
      assert.equal(placed.body.data.notes, 'رن الجرس عند الوصول');
      assert.equal(placed.body.data.items.length, 2);
      assert.equal(placed.body.data.items[0].notes, 'بدون بصل');
      assert.equal(placed.body.data.items[1].notes, null);

      // Clean up test order so later tests keep expected counts
      await api()
        .post(`/api/v1/customer/orders/${placed.body.data.order_id}/cancel`)
        .set('Authorization', auth())
        .expect(200);
      await db.query('DELETE FROM order_items WHERE order_id=$1', [
        placed.body.data.order_id,
      ]);
      await db.query('DELETE FROM orders WHERE order_id=$1', [
        placed.body.data.order_id,
      ]);
    },
  );
  await t.test(
    'one product or offer, allowed addons, and inactive selections',
    async () => {
      await api()
        .post('/api/v1/customer/cart/items')
        .set('Authorization', auth())
        .send({
          rest_id: restId,
          prod_id: prodId,
          offer_id: offerId,
          quantity: 1,
        })
        .expect(422);
      await api()
        .post('/api/v1/customer/cart/items')
        .set('Authorization', auth())
        .send({
          rest_id: restId,
          offer_id: offerId,
          quantity: 1,
          addons: [{ addon_id: addonId, quantity: 1 }],
        })
        .expect(422);
      await add().expect(201);
      await db.query('UPDATE categories SET is_active=false WHERE cat_id=$1', [
        catId,
      ]);
      const unavailable = await api()
        .get('/api/v1/customer/cart')
        .set('Authorization', auth())
        .expect(200);
      assert.equal(unavailable.body.data.items[0].is_available, false);
      await api()
        .post('/api/v1/customer/orders')
        .set('Authorization', auth())
        .send({ delivery_address: address })
        .expect(409);
      await api()
        .delete(
          `/api/v1/customer/cart/items/${unavailable.body.data.items[0].cart_item_id}`,
        )
        .set('Authorization', auth())
        .expect(200);
      await db.query('UPDATE categories SET is_active=true WHERE cat_id=$1', [
        catId,
      ]);
    },
  );
  await t.test(
    'quote accepts either address, no tokens, and fixed EGP 30 fee',
    async () => {
      await add(2).expect(201);
      const quote = await api()
        .post('/api/v1/customer/cart/quote')
        .set('Authorization', auth())
        .send({ address_id: savedId })
        .expect(200);
      assert.equal(quote.body.data.total_price, '36.78');
      assert.equal(quote.body.data.delivery_fee, '30.00');
      assert.equal(quote.body.data.quote_token, undefined);
      await api()
        .post('/api/v1/customer/cart/quote')
        .set('Authorization', auth())
        .send({ address_id: savedId, delivery_address: address })
        .expect(422);
      await api()
        .post('/api/v1/customer/cart/quote')
        .set('Authorization', auth())
        .send({})
        .expect(422);
      await api()
        .post('/api/v1/customer/cart/quote')
        .set('Authorization', auth(1))
        .send({ address_id: savedId })
        .expect(409);
    },
  );
  let orderId: string;
  await t.test(
    'checkout uses current prices, snapshots and clears atomically',
    async () => {
      await db.query("UPDATE products SET price='4.10' WHERE prod_id=$1", [
        prodId,
      ]);
      const results = await Promise.all(
        [1, 2].map(() =>
          api()
            .post('/api/v1/customer/orders')
            .set('Authorization', auth())
            .send({ delivery_address: address, notes: 'Call me' }),
        ),
      );
      assert.deepEqual(results.map((r) => r.status).sort(), [201, 409]);
      const placed = results.find((r) => r.status === 201)!;
      orderId = placed.body.data.order_id;
      assert.equal(placed.body.data.total_price, '38.78');
      assert.equal(placed.body.data.items[0].subtotal, '8.20');
      assert.equal(placed.body.data.items[0].addons[0].subtotal, '0.58');
      assert.equal(placed.body.data.company_id, null);
      assert.equal(
        (
          await api()
            .get('/api/v1/customer/cart')
            .set('Authorization', auth())
            .expect(200)
        ).body.data.cart_id,
        null,
      );
      await db.query(
        "UPDATE products SET prod_name='Changed',price='99.99' WHERE prod_id=$1",
        [prodId],
      );
      const saved = await api()
        .get(`/api/v1/customer/orders/${orderId}`)
        .set('Authorization', auth())
        .expect(200);
      assert.equal(saved.body.data.items[0].item_name, 'Burger');
      assert.equal(saved.body.data.total_price, '38.78');
      assert.equal(
        (
          await db.query(
            'SELECT count(*) FROM customer_addresses WHERE user_id=$1',
            [userIds[0]],
          )
        )[0].count,
        '1',
      );
      await api()
        .get(`/api/v1/customer/orders/${orderId}`)
        .set('Authorization', auth(1))
        .expect(404);
    },
  );
  await t.test(
    'pending cancellation, history ownership, pagination and final-state protection',
    async () => {
      await api()
        .post(`/api/v1/customer/orders/${orderId}/cancel`)
        .set('Authorization', auth())
        .expect(200);
      await api()
        .post(`/api/v1/customer/orders/${orderId}/cancel`)
        .set('Authorization', auth())
        .expect(409);
      const history = await api()
        .get(
          '/api/v1/customer/orders?scope=history&status=Cancelled&per_page=1',
        )
        .set('Authorization', auth())
        .expect(200);
      assert.equal(history.body.meta.total, 1);
      const other = await api()
        .get('/api/v1/customer/orders?scope=history')
        .set('Authorization', auth(1))
        .expect(200);
      assert.equal(other.body.meta.total, 0);
      assert.equal(
        (await db.query('SELECT count(*) FROM orders_history'))[0].count,
        '1',
      );
    },
  );
  await t.test(
    'unavailable restaurant and closed hours block checkout; totals cannot overflow',
    async () => {
      await add().expect(201);
      await db.query(
        "UPDATE restaurant_profiles SET activation_status='Suspended' WHERE rest_id=$1",
        [restId],
      );
      await api()
        .post('/api/v1/customer/orders')
        .set('Authorization', auth())
        .send({ address_id: savedId })
        .expect(409);
      await db.query(
        "UPDATE restaurant_profiles SET activation_status='Active',opens_at='00:00:00',closes_at='00:00:01' WHERE rest_id=$1",
        [restId],
      );
      await api()
        .post('/api/v1/customer/orders')
        .set('Authorization', auth())
        .send({ address_id: savedId })
        .expect(409);
      await db.query(
        "UPDATE restaurant_profiles SET opens_at='00:00:00',closes_at='23:59:59' WHERE rest_id=$1",
        [restId],
      );
      await db.query(
        "UPDATE products SET price='9999999999.99' WHERE prod_id=$1",
        [prodId],
      );
      await add(2).expect(422);
      await db.query("UPDATE products SET price='3.10' WHERE prod_id=$1", [
        prodId,
      ]);
    },
  );
  await t.test(
    'failure inserting order addons rolls back the whole order and preserves cart',
    async () => {
      const before = (await db.query('SELECT count(*) FROM orders'))[0].count;
      await db.query(
        "CREATE FUNCTION test_reject_addon() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'test failure'; END; $$; CREATE TRIGGER test_reject_addon BEFORE INSERT ON order_item_addons FOR EACH ROW EXECUTE FUNCTION test_reject_addon();",
      );
      try {
        await api()
          .post('/api/v1/customer/orders')
          .set('Authorization', auth())
          .send({ address_id: savedId })
          .expect(500);
      } finally {
        await db.query(
          'DROP TRIGGER test_reject_addon ON order_item_addons; DROP FUNCTION test_reject_addon();',
        );
      }
      assert.equal(
        (await db.query('SELECT count(*) FROM orders'))[0].count,
        before,
      );
      assert.ok(
        (
          await api()
            .get('/api/v1/customer/cart')
            .set('Authorization', auth())
            .expect(200)
        ).body.data.items.length,
      );
    },
  );
  await t.test(
    'offer checkout cannot carry addons and saved address is snapshotted',
    async () => {
      await api()
        .delete('/api/v1/customer/cart')
        .set('Authorization', auth())
        .expect(200);
      await api()
        .post('/api/v1/customer/cart/items')
        .set('Authorization', auth())
        .send({ rest_id: restId, offer_id: offerId, quantity: 2 })
        .expect(201);
      const order = await api()
        .post('/api/v1/customer/orders')
        .set('Authorization', auth())
        .send({ address_id: savedId })
        .expect(201);
      assert.equal(order.body.data.total_price, '50.00');
      assert.deepEqual(order.body.data.items[0].addons, []);
      await api()
        .delete(`/api/v1/customer/addresses/${savedId}`)
        .set('Authorization', auth())
        .expect(200);
      const read = await api()
        .get(`/api/v1/customer/orders/${order.body.data.order_id}`)
        .set('Authorization', auth())
        .expect(200);
      assert.equal(read.body.data.customer_address, 'New Street');
    },
  );
  await t.test(
    'quantities above 100, inactive links, and foreign addresses',
    async () => {
      await add(101).expect(201);
      await db.query(
        'UPDATE product_addons SET is_active=false WHERE rest_id=$1 AND prod_id=$2 AND addon_id=$3',
        [restId, prodId, addonId],
      );
      await api()
        .post('/api/v1/customer/orders')
        .set('Authorization', auth())
        .send({ delivery_address: address })
        .expect(409);
      const view = await api()
        .get('/api/v1/customer/cart')
        .set('Authorization', auth())
        .expect(200);
      assert.equal(view.body.data.items[0].is_available, false);
      await db.query(
        'UPDATE product_addons SET is_active=true WHERE rest_id=$1 AND prod_id=$2 AND addon_id=$3',
        [restId, prodId, addonId],
      );
      const other = await api()
        .post('/api/v1/customer/addresses')
        .set('Authorization', auth(1))
        .send({ ...address, address_title: 'Other home' })
        .expect(201);
      await api()
        .post('/api/v1/customer/cart/quote')
        .set('Authorization', auth())
        .send({ address_id: other.body.data.address_id })
        .expect(404);
      await api()
        .delete('/api/v1/customer/cart')
        .set('Authorization', auth())
        .expect(200);
    },
  );
  await t.test(
    'database constraints and cart deletion preserve history',
    async () => {
      const [cart] = await db.query(
        'INSERT INTO carts(customer_id,rest_id) VALUES($1,$2) RETURNING cart_id',
        [userIds[0], restId],
      );
      await assert.rejects(
        db.query(
          'INSERT INTO cart_items(cart_id,rest_id,quantity) VALUES($1,$2,1)',
          [cart.cart_id, restId],
        ),
        (error: unknown) =>
          (error as { driverError?: { code?: string } }).driverError?.code ===
          '23514',
      );
      await assert.rejects(
        db.query(
          'DELETE FROM categories WHERE cat_id=(SELECT cat_id FROM products WHERE prod_id=$1)',
          [prodId],
        ),
        (error: unknown) =>
          (error as { driverError?: { code?: string } }).driverError?.code ===
          '23503',
      );
      await assert.rejects(
        db.query('DELETE FROM restaurant_profiles WHERE rest_id=$1', [restId]),
        (error: unknown) =>
          (error as { driverError?: { code?: string } }).driverError?.code ===
          '23503',
      );
      // Deleting an offer cleanly removes open cart items and preserves historical order snapshots.
      const [disposableOffer] = await db.query(
        "INSERT INTO offers(rest_id,offer_title,initial_price,real_price,starts_at,expires_at) VALUES($1,'Disposable Deal',50,35,now()-interval '1 hour',now()+interval '1 day') RETURNING offer_id",
        [restId],
      );
      await api()
        .post('/api/v1/customer/cart/items')
        .set('Authorization', auth())
        .send({
          rest_id: restId,
          offer_id: disposableOffer.offer_id,
          quantity: 1,
        })
        .expect(201);
      const offerOrder = await api()
        .post('/api/v1/customer/orders')
        .set('Authorization', auth())
        .send({ delivery_address: address })
        .expect(201);
      await api()
        .post('/api/v1/customer/cart/items')
        .set('Authorization', auth())
        .send({
          rest_id: restId,
          offer_id: disposableOffer.offer_id,
          quantity: 1,
        })
        .expect(201);
      await api()
        .delete(`/api/v1/restaurant/offers/${disposableOffer.offer_id}`)
        .set('Authorization', auth(2))
        .expect(200);
      const afterDeleteCart = await api()
        .get('/api/v1/customer/cart')
        .set('Authorization', auth())
        .expect(200);
      assert.equal(afterDeleteCart.body.data.items.length, 0);
      const [snapshotRow] = await db.query(
        'SELECT offer_id, rest_id, item_name, unit_price FROM order_items WHERE order_id=$1',
        [offerOrder.body.data.order_id],
      );
      assert.equal(snapshotRow.offer_id, null);
      assert.equal(snapshotRow.rest_id, restId);
      assert.equal(snapshotRow.item_name, 'Disposable Deal');
      assert.equal(snapshotRow.unit_price, '35.00');
      const count = (await db.query('SELECT count(*) FROM orders'))[0].count;
      await api()
        .delete('/api/v1/customer/cart')
        .set('Authorization', auth())
        .expect(200);
      assert.equal(
        (await db.query('SELECT count(*) FROM orders'))[0].count,
        count,
      );
    },
  );
  await t.test(
    'entity metadata agrees with all reviewed migrations',
    async () => {
      const schema = await db.driver.createSchemaBuilder().log();
      assert.deepEqual(
        schema.upQueries.map((q) => q.query),
        [],
      );
      const fkConstraints = (await db.query(
        `SELECT conname, confdeltype, confdelsetcols::int[] AS set_cols
         FROM pg_constraint
         WHERE conname IN ('fk_products_restaurant', 'fk_order_items_product', 'fk_order_items_offer', 'fk_order_item_addons_product', 'fk_order_item_addons_addon')`,
      )) as Array<{
        conname: string;
        confdeltype: string;
        set_cols: number[] | null;
      }>;
      assert.equal(fkConstraints.length, 5);
      for (const name of [
        'fk_order_items_product',
        'fk_order_items_offer',
        'fk_order_item_addons_product',
        'fk_order_item_addons_addon',
      ]) {
        const fk = fkConstraints.find((row) => row.conname === name);
        assert.ok(fk, `Missing constraint ${name}`);
        assert.equal(fk.confdeltype, 'n');
        assert.equal(
          fk.set_cols?.length,
          1,
          `${name} must use partial-column ON DELETE SET NULL`,
        );
      }
    },
  );
});

test('Production regressions: overflow recovery, activation race, uploads and health', async (t) => {
  await t.test(
    'A repriced overflow cart remains readable and removable',
    async () => {
      await api()
        .delete('/api/v1/customer/cart')
        .set('Authorization', auth())
        .expect(200);
      await add(2, []).expect(201);
      await api()
        .post('/api/v1/customer/cart/items')
        .set('Authorization', auth())
        .send({ rest_id: restId, offer_id: offerId, quantity: 2 })
        .expect(201);
      try {
        await db.query(
          'UPDATE products SET price=9999999999.99 WHERE prod_id=$1',
          [prodId],
        );
        await db.query(
          'UPDATE offers SET initial_price=9999999999.99,real_price=9999999999.99 WHERE offer_id=$1',
          [offerId],
        );
        const cart = await api()
          .get('/api/v1/customer/cart')
          .set('Authorization', auth())
          .expect(200);
        assert.equal(cart.body.data.subtotal, '39999999999.96');
        await api()
          .post('/api/v1/customer/orders')
          .set('Authorization', auth())
          .send({ delivery_address: address })
          .expect(422);
        await api()
          .delete(
            '/api/v1/customer/cart/items/' +
              cart.body.data.items[0].cart_item_id,
          )
          .set('Authorization', auth())
          .expect(200);
        const remaining = await api()
          .get('/api/v1/customer/cart')
          .set('Authorization', auth())
          .expect(200);
        assert.equal(remaining.body.data.items.length, 1);
      } finally {
        await api()
          .delete('/api/v1/customer/cart')
          .set('Authorization', auth())
          .expect(200);
        await db.query('UPDATE products SET price=3.10 WHERE prod_id=$1', [
          prodId,
        ]);
        await db.query(
          'UPDATE offers SET real_price=10,initial_price=20 WHERE offer_id=$1',
          [offerId],
        );
      }
    },
  );
  await t.test(
    'Suspension wins against a catalog write waiting on the profile lock',
    async () => {
      const runner = db.createQueryRunner();
      await runner.connect();
      await runner.startTransaction();
      let pending: Promise<request.Response> | undefined;
      try {
        await runner.query(
          'SELECT rest_id FROM restaurant_profiles WHERE rest_id=$1 FOR UPDATE',
          [restId],
        );
        pending = api()
          .post('/api/v1/restaurant/categories')
          .set('Authorization', auth(2))
          .send({ cat_title: 'Race blocked' })
          .then((r) => r);
        let waiting = false;
        for (let attempt = 0; attempt < 100; attempt++) {
          const rows = await db.query(
            "SELECT pid FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid() AND wait_event_type='Lock' AND query ILIKE '%restaurant_profiles%'",
          );
          if (rows.length) {
            waiting = true;
            break;
          }
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
        assert.equal(
          waiting,
          true,
          'Catalog request must reach the held profile lock',
        );
        await runner.query(
          "UPDATE restaurant_profiles SET activation_status='Suspended' WHERE rest_id=$1",
          [restId],
        );
        await runner.commitTransaction();
        assert.equal((await pending).status, 403);
        assert.equal(
          (
            await db.query(
              "SELECT count(*) FROM categories WHERE rest_id=$1 AND cat_title='Race blocked'",
              [restId],
            )
          )[0].count,
          '0',
        );
      } finally {
        if (runner.isTransactionActive) await runner.rollbackTransaction();
        await runner.release();
        if (pending) await pending;
        await db.query(
          "UPDATE restaurant_profiles SET activation_status='Active' WHERE rest_id=$1",
          [restId],
        );
      }
    },
  );
  await t.test(
    'Real images are re-encoded, owned, public and cleaned after a rejected write',
    async () => {
      const bytes = await sharp({
        create: { width: 12, height: 8, channels: 3, background: 'red' },
      })
        .jpeg()
        .withMetadata()
        .toBuffer();
      await api()
        .put('/api/v1/customer/avatar')
        .attach('file', bytes, 'test.jpg')
        .expect(401);
      await api()
        .put('/api/v1/customer/avatar')
        .set('Authorization', auth())
        .attach('file', Buffer.from('<svg/>'), 'fake.jpg')
        .expect(422);
      await api()
        .put('/api/v1/customer/avatar')
        .set('Authorization', auth())
        .attach('file', Buffer.alloc(5 * 1024 * 1024 + 1), 'large.jpg')
        .expect(413);
      const upload = await api()
        .put('/api/v1/customer/avatar')
        .set('Authorization', auth())
        .attach('file', bytes, 'test.jpg')
        .expect(200);
      const url = upload.body.data.image_url;
      assert.equal(new URL(url).origin, 'http://localhost:3000');
      assert.match(new URL(url).pathname, /^\/images\/[a-f0-9-]+\.webp$/);
      const [row] = await db.query(
        'SELECT cus_avatar_url FROM customer_profiles WHERE user_id=$1',
        [userIds[0]],
      );
      assert.equal(row.cus_avatar_url, url);
      const metadata = await sharp(
        await readFile(join(imageDir, url.split('/').pop())),
      ).metadata();
      assert.equal(metadata.format, 'webp');
      assert.equal(metadata.exif, undefined);
      await api()
        .get(new URL(url).pathname)
        .expect(200)
        .expect('Content-Type', /image\/webp/);
      await api().get('/images/.env').expect(404);
      // Dedicated customer avatar delete clears cus_avatar_url and unlinks the managed file.
      await api()
        .delete('/api/v1/customer/avatar')
        .set('Authorization', auth(2))
        .expect(403);
      await api()
        .delete('/api/v1/customer/avatar')
        .set('Authorization', auth())
        .expect(200);
      const [clearedRow] = await db.query(
        'SELECT cus_avatar_url FROM customer_profiles WHERE user_id=$1',
        [userIds[0]],
      );
      assert.equal(clearedRow.cus_avatar_url, null);
      await api().get(new URL(url).pathname).expect(404);
      await api()
        .put('/api/v1/restaurant/products/' + prodId + '/image')
        .set('Authorization', auth())
        .attach('file', bytes, 'test.jpg')
        .expect(403);
      const before = (await readdir(imageDir)).length;
      await api()
        .put('/api/v1/restaurant/products/9223372036854775807/image')
        .set('Authorization', auth(2))
        .attach('file', bytes, 'test.jpg')
        .expect(404);
      assert.equal((await readdir(imageDir)).length, before);
      for (const route of [
        'products/' + prodId,
        'offers/' + offerId,
        'profile',
      ])
        await api()
          .put('/api/v1/restaurant/' + route + '/image')
          .set('Authorization', auth(2))
          .attach('file', bytes, 'test.jpg')
          .expect(200);
      for (const state of ['Pending', 'Suspended']) {
        await db.query(
          'UPDATE restaurant_profiles SET activation_status=$1 WHERE rest_id=$2',
          [state, restId],
        );
        const count = (await readdir(imageDir)).length;
        await api()
          .put('/api/v1/restaurant/profile/image')
          .set('Authorization', auth(2))
          .attach('file', bytes, 'test.jpg')
          .expect(403);
        assert.equal((await readdir(imageDir)).length, count);
      }
      await db.query(
        "UPDATE restaurant_profiles SET activation_status='Active' WHERE rest_id=$1",
        [restId],
      );
    },
  );
  await t.test(
    'Health is public and timestamps use Cairo offsets',
    async () => {
      for (const route of ['live', 'ready']) {
        const result = await api()
          .get('/api/v1/health/' + route)
          .expect(200);
        assert.equal(result.body.data.status, 'ok');
        assert.match(result.body.data.checked_at, /\+(02|03):00$/);
      }
    },
  );
});
