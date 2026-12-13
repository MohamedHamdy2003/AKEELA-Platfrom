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
const customerEmail = `customer-${randomUUID()}@example.com`;
const restaurantAEmail = `rest-a-${randomUUID()}@example.com`;
const restaurantBEmail = `rest-b-${randomUUID()}@example.com`;

let customerToken: string;
let restaurantAToken: string;
let restaurantBToken: string;
let restaurantAId: string;
let restaurantBId: string;

function api() {
  return request(app.getHttpServer());
}

function bearer(token: string) {
  return `Bearer ${token}`;
}

async function loginUser(email: string, pw = commonPassword) {
  const response = await api()
    .post('/api/v1/auth/login')
    .send({ email, password: pw });
  assert.equal(response.status, 200);
  return response.body.data.tokens.access_token as string;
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

  // 1. Register & verify Customer
  await api().post('/api/v1/auth/register').send({
    full_name: 'Customer One',
    email: customerEmail,
    password: commonPassword,
    phone: '+201011110001',
  });
  await db.query(
    `UPDATE users SET email_verified_at = NOW() WHERE email = $1`,
    [customerEmail],
  );
  customerToken = await loginUser(customerEmail);

  // 2. Register & verify Restaurant A (Pending initially)
  await api()
    .post('/api/v1/auth/register/restaurant')
    .send({
      full_name: 'Owner A',
      email: restaurantAEmail,
      password: commonPassword,
      phone: '+201022220001',
      profile: {
        rest_title: 'Kitchen A',
        rest_description: 'Fast food and grills',
        rest_image_url_mobile: 'https://example.com/rest-a.jpg',
        rest_address: '10 Corniche Street, Ismailia',
        longitude: '32.2700000',
        latitude: '30.5900000',
        opens_at: '09:00:00',
        closes_at: '23:00:00',
      },
    });
  await db.query(
    `UPDATE users SET email_verified_at = NOW() WHERE email = $1`,
    [restaurantAEmail],
  );
  restaurantAToken = await loginUser(restaurantAEmail);
  const restARow = await db.query(
    `SELECT rest_id FROM restaurant_profiles rp JOIN users u ON u.user_id = rp.user_id WHERE u.email = $1`,
    [restaurantAEmail],
  );
  restaurantAId = restARow[0].rest_id;

  // 3. Register & verify Restaurant B
  await api()
    .post('/api/v1/auth/register/restaurant')
    .send({
      full_name: 'Owner B',
      email: restaurantBEmail,
      password: commonPassword,
      phone: '+201022220002',
      profile: {
        rest_title: 'Kitchen B',
        rest_description: 'Pizza and pasta',
        rest_image_url_mobile: 'https://example.com/rest-b.jpg',
        rest_address: '25 Sultan Hussein, Ismailia',
        longitude: '32.2800000',
        latitude: '30.6000000',
        opens_at: '10:00:00',
        closes_at: '02:00:00',
      },
    });
  await db.query(
    `UPDATE users SET email_verified_at = NOW() WHERE email = $1`,
    [restaurantBEmail],
  );
  restaurantBToken = await loginUser(restaurantBEmail);
  const restBRow = await db.query(
    `SELECT rest_id FROM restaurant_profiles rp JOIN users u ON u.user_id = rp.user_id WHERE u.email = $1`,
    [restaurantBEmail],
  );
  restaurantBId = restBRow[0].rest_id;
});

after(async () => {
  if (app) await app.close();
});

test('Feature 07 - Addons and Product Links Integration Tests', async (t) => {
  await t.test('Role access control and authentication', async () => {
    // Unauthenticated
    const unauthAddon = await api().get('/api/v1/restaurant/addons');
    assert.equal(unauthAddon.status, 401);

    const unauthLink = await api().get('/api/v1/restaurant/products/1/addons');
    assert.equal(unauthLink.status, 401);

    // Customer role forbidden
    const customerAddon = await api()
      .get('/api/v1/restaurant/addons')
      .set('Authorization', bearer(customerToken));
    assert.equal(customerAddon.status, 403);
    assert.equal(customerAddon.body.message, 'Restaurant access required.');
    assert.equal(customerAddon.body.error.code, 'FORBIDDEN');
  });

  await t.test(
    'Pending or Suspended restaurant blocked with 403 RESTAURANT_NOT_ACTIVE',
    async () => {
      // Restaurant A is currently Pending
      const listAddons = await api()
        .get('/api/v1/restaurant/addons')
        .set('Authorization', bearer(restaurantAToken));
      assert.equal(listAddons.status, 403);
      assert.equal(listAddons.body.error.code, 'RESTAURANT_NOT_ACTIVE');

      const createAddon = await api()
        .post('/api/v1/restaurant/addons')
        .set('Authorization', bearer(restaurantAToken))
        .send({ addon_name: 'Cheese', addon_price: '10.00' });
      assert.equal(createAddon.status, 403);
      assert.equal(createAddon.body.error.code, 'RESTAURANT_NOT_ACTIVE');

      const linkAddon = await api()
        .put('/api/v1/restaurant/products/1/addons/1')
        .set('Authorization', bearer(restaurantAToken))
        .send({ is_active: true });
      assert.equal(linkAddon.status, 403);
      assert.equal(linkAddon.body.error.code, 'RESTAURANT_NOT_ACTIVE');
    },
  );

  let addonA1Id: string;
  let addonA2Id: string;
  let addonB1Id: string;
  let prodA1Id: string;

  await t.test('Admin activates restaurants; Addon CRUD succeeds', async () => {
    // Activate Restaurant A and B
    await db.query(
      `UPDATE restaurant_profiles SET activation_status = 'Active' WHERE rest_id IN ($1, $2)`,
      [restaurantAId, restaurantBId],
    );

    // 0. Creating an addon with is_active=true while unlinked returns 422
    const badCreateActive = await api()
      .post('/api/v1/restaurant/addons')
      .set('Authorization', bearer(restaurantAToken))
      .send({
        addon_name: 'Active Before Link',
        addon_price: '15.00',
        is_active: true,
      });
    assert.equal(badCreateActive.status, 422);
    assert.equal(badCreateActive.body.error.code, 'VALIDATION_ERROR');

    // 1. Create Addon 1 for Restaurant A (starts unlinked & inactive)
    const addon1Res = await api()
      .post('/api/v1/restaurant/addons')
      .set('Authorization', bearer(restaurantAToken))
      .send({
        addon_name: 'Extra Cheddar',
        addon_price: '15.00',
      });
    assert.equal(addon1Res.status, 201);
    assert.equal(addon1Res.body.success, true);
    assert.equal(addon1Res.body.message, 'Addon created.');
    assert.equal(addon1Res.body.data.addon_name, 'Extra Cheddar');
    assert.equal(addon1Res.body.data.addon_price, '15.00');
    assert.equal(addon1Res.body.data.is_active, false);
    assert.deepEqual(addon1Res.body.data.linked_product_ids, []);
    assert.equal(addon1Res.body.data.rest_id, restaurantAId);
    addonA1Id = addon1Res.body.data.addon_id;

    // 2. Create Addon 2 for Restaurant A
    const addon2Res = await api()
      .post('/api/v1/restaurant/addons')
      .set('Authorization', bearer(restaurantAToken))
      .send({
        addon_name: 'Pickles',
        addon_price: '5.00',
      });
    assert.equal(addon2Res.status, 201);
    assert.equal(addon2Res.body.data.is_active, false);
    addonA2Id = addon2Res.body.data.addon_id;

    // 3. Create Addon for Restaurant B
    const addonBRes = await api()
      .post('/api/v1/restaurant/addons')
      .set('Authorization', bearer(restaurantBToken))
      .send({
        addon_name: 'Mushrooms',
        addon_price: '20.00',
      });
    assert.equal(addonBRes.status, 201);
    addonB1Id = addonBRes.body.data.addon_id;

    // 4. Invalid price returns 422
    const badPrice = await api()
      .post('/api/v1/restaurant/addons')
      .set('Authorization', bearer(restaurantAToken))
      .send({
        addon_name: 'Free Item',
        addon_price: '-5.00',
      });
    assert.equal(badPrice.status, 422);

    // 5. List addons for Restaurant A (both appear under unlinked=true)
    const listRes = await api()
      .get('/api/v1/restaurant/addons?unlinked=true')
      .set('Authorization', bearer(restaurantAToken));
    assert.equal(listRes.status, 200);
    assert.equal(listRes.body.data.length, 2);
    assert.equal(listRes.body.data[0].addon_id, addonA1Id);
    assert.equal(listRes.body.data[1].addon_id, addonA2Id);

    // 6. Update Addon 1 name & price while unlinked
    const updateRes = await api()
      .patch(`/api/v1/restaurant/addons/${addonA1Id}`)
      .set('Authorization', bearer(restaurantAToken))
      .send({
        addon_name: 'Smoked Cheddar',
        addon_price: '18.50',
      });
    assert.equal(updateRes.status, 200);
    assert.equal(updateRes.body.data.addon_name, 'Smoked Cheddar');
    assert.equal(updateRes.body.data.addon_price, '18.50');
    assert.equal(updateRes.body.data.is_active, false);

    // 6b. Trying to activate an unlinked addon returns 422
    const badActivate = await api()
      .patch(`/api/v1/restaurant/addons/${addonA1Id}`)
      .set('Authorization', bearer(restaurantAToken))
      .send({ is_active: true });
    assert.equal(badActivate.status, 422);
    assert.equal(badActivate.body.error.code, 'VALIDATION_ERROR');

    // 7. Update unowned addon returns 404
    const unownedUpdate = await api()
      .patch(`/api/v1/restaurant/addons/${addonB1Id}`)
      .set('Authorization', bearer(restaurantAToken))
      .send({ addon_name: 'Hijacked' });
    assert.equal(unownedUpdate.status, 404);
  });

  await t.test(
    'Product Addon Link operations, auto-activation, and deletion',
    async () => {
      // First, create a category and a product for Restaurant A
      const catRes = await api()
        .post('/api/v1/restaurant/categories')
        .set('Authorization', bearer(restaurantAToken))
        .send({ cat_title: 'Burgers' });
      assert.equal(catRes.status, 201);
      const catId = catRes.body.data.cat_id;

      const prodRes = await api()
        .post('/api/v1/restaurant/products')
        .set('Authorization', bearer(restaurantAToken))
        .send({
          cat_id: catId,
          prod_name: 'Classic Burger',
          price: '70.00',
        });
      assert.equal(prodRes.status, 201);
      prodA1Id = prodRes.body.data.prod_id;

      // 1. Initial product has empty addon links
      const emptyLinks = await api()
        .get(`/api/v1/restaurant/products/${prodA1Id}/addons`)
        .set('Authorization', bearer(restaurantAToken));
      assert.equal(emptyLinks.status, 200);
      assert.deepEqual(emptyLinks.body.data, []);

      // 2. Link Addon 1 to Product 1 via PUT (auto-activates addon!)
      const link1Res = await api()
        .put(`/api/v1/restaurant/products/${prodA1Id}/addons/${addonA1Id}`)
        .set('Authorization', bearer(restaurantAToken))
        .send({ is_active: true });
      assert.equal(link1Res.status, 200);
      assert.equal(link1Res.body.success, true);
      assert.equal(link1Res.body.data.prod_id, prodA1Id);
      assert.equal(link1Res.body.data.addon_id, addonA1Id);
      assert.equal(link1Res.body.data.is_active, true);
      assert.ok(link1Res.body.data.addon);
      assert.equal(link1Res.body.data.addon.addon_name, 'Smoked Cheddar');
      assert.equal(link1Res.body.data.addon.is_active, true);
      assert.equal(link1Res.body.data.addon.scope, 'products');
      assert.deepEqual(link1Res.body.data.addon.linked_category_ids, []);
      assert.deepEqual(link1Res.body.data.addon.linked_product_ids, [prodA1Id]);

      // 2b. Manual deactivation and reactivation via PATCH work while linked
      const manualOff = await api()
        .patch(`/api/v1/restaurant/addons/${addonA1Id}`)
        .set('Authorization', bearer(restaurantAToken))
        .send({ is_active: false });
      assert.equal(manualOff.status, 200);
      assert.equal(manualOff.body.data.is_active, false);

      const manualOn = await api()
        .patch(`/api/v1/restaurant/addons/${addonA1Id}`)
        .set('Authorization', bearer(restaurantAToken))
        .send({ is_active: true });
      assert.equal(manualOn.status, 200);
      assert.equal(manualOn.body.data.is_active, true);

      // 3. Link Addon 2 to Product 1 (auto-activates Addon 2)
      const link2Res = await api()
        .put(`/api/v1/restaurant/products/${prodA1Id}/addons/${addonA2Id}`)
        .set('Authorization', bearer(restaurantAToken))
        .send({ is_active: true });
      assert.equal(link2Res.status, 200);
      assert.equal(link2Res.body.data.addon.is_active, true);

      // 4. Unlinking Addon 1 from its only product auto-deactivates Addon 1
      const disableLink = await api()
        .put(`/api/v1/restaurant/products/${prodA1Id}/addons/${addonA1Id}`)
        .set('Authorization', bearer(restaurantAToken))
        .send({ is_active: false });
      assert.equal(disableLink.status, 200);
      assert.equal(disableLink.body.data.is_active, false);
      assert.equal(disableLink.body.data.addon.is_active, false);
      assert.deepEqual(disableLink.body.data.addon.linked_product_ids, []);

      // 5. List product addon links includes both active and inactive
      const linksList = await api()
        .get(`/api/v1/restaurant/products/${prodA1Id}/addons`)
        .set('Authorization', bearer(restaurantAToken));
      assert.equal(linksList.status, 200);
      assert.equal(linksList.body.data.length, 2);
      assert.equal(linksList.body.data[0].addon_id, addonA1Id);
      assert.equal(linksList.body.data[0].is_active, false);
      assert.equal(linksList.body.data[1].addon_id, addonA2Id);
      assert.equal(linksList.body.data[1].is_active, true);

      // 5b. Unlinked Addon 1 can now be permanently deleted (preserving historical order_item_addons snapshot)
      const [custRow] = await db.query(
        `SELECT user_id FROM users WHERE email = $1`,
        [customerEmail],
      );
      const [orderRow] = await db.query(
        `INSERT INTO orders (customer_id, rest_id, status, customer_address, delivery_longitude, delivery_latitude, delivery_fee, total_price)
       VALUES ($1, $2, 'Delivered', '10 Main St', 32.27, 30.59, 30.00, 118.50)
       RETURNING order_id`,
        [custRow.user_id, restaurantAId],
      );
      const [orderItemRow] = await db.query(
        `INSERT INTO order_items (order_id, rest_id, prod_id, offer_id, item_name, unit_price, quantity)
       VALUES ($1, $2, $3, NULL, 'Classic Burger', 70.00, 1)
       RETURNING order_item_id`,
        [orderRow.order_id, restaurantAId, prodA1Id],
      );
      const [orderAddonRow] = await db.query(
        `INSERT INTO order_item_addons (order_item_id, rest_id, prod_id, addon_id, addon_name, unit_price, quantity)
       VALUES ($1, $2, $3, $4, 'Smoked Cheddar', 18.50, 1)
       RETURNING order_item_addon_id`,
        [orderItemRow.order_item_id, restaurantAId, prodA1Id, addonA1Id],
      );

      const deleteUnlinked = await api()
        .delete(`/api/v1/restaurant/addons/${addonA1Id}`)
        .set('Authorization', bearer(restaurantAToken));
      assert.equal(deleteUnlinked.status, 200);
      assert.equal(deleteUnlinked.body.message, 'Addon deleted.');

      const [preservedAddon] = await db.query(
        `SELECT addon_id, addon_name, unit_price FROM order_item_addons WHERE order_item_addon_id = $1`,
        [orderAddonRow.order_item_addon_id],
      );
      assert.equal(preservedAddon.addon_id, null);
      assert.equal(preservedAddon.addon_name, 'Smoked Cheddar');
      assert.equal(preservedAddon.unit_price, '18.50');

      // 6. Link with unowned addon returns 404
      const badAddonLink = await api()
        .put(`/api/v1/restaurant/products/${prodA1Id}/addons/${addonB1Id}`)
        .set('Authorization', bearer(restaurantAToken))
        .send({ is_active: true });
      assert.equal(badAddonLink.status, 404);

      // 7. Link with unowned product returns 404
      const badProdLink = await api()
        .put(`/api/v1/restaurant/products/${prodA1Id}/addons/${addonB1Id}`)
        .set('Authorization', bearer(restaurantBToken))
        .send({ is_active: true });
      assert.equal(badProdLink.status, 404);

      // 8. List addons of unowned product returns 404
      const unownedList = await api()
        .get(`/api/v1/restaurant/products/${prodA1Id}/addons`)
        .set('Authorization', bearer(restaurantBToken));
      assert.equal(unownedList.status, 404);
    },
  );

  await t.test(
    'Smart addon scopes (all, categories with auto-inheritance, products) and 1-click deletion',
    async () => {
      // Create a second category (Drinks) + product in Restaurant A
      const drinksCatRes = await api()
        .post('/api/v1/restaurant/categories')
        .set('Authorization', bearer(restaurantAToken))
        .send({ cat_title: 'Drinks' });
      assert.equal(drinksCatRes.status, 201);
      const drinksCatId = drinksCatRes.body.data.cat_id as string;

      const drinkProdRes = await api()
        .post('/api/v1/restaurant/products')
        .set('Authorization', bearer(restaurantAToken))
        .send({ cat_id: drinksCatId, prod_name: 'Cola', price: '20.00' });
      assert.equal(drinkProdRes.status, 201);
      const drinkProdId = drinkProdRes.body.data.prod_id as string;

      // Get Burgers category ID
      const catsRes = await api()
        .get('/api/v1/restaurant/categories')
        .set('Authorization', bearer(restaurantAToken));
      const burgersCatId = catsRes.body.data.find(
        (c: { cat_title: string }) => c.cat_title === 'Burgers',
      ).cat_id as string;

      // 1. Create restaurant-wide addon (scope='all') -> active immediately!
      const globalAddonRes = await api()
        .post('/api/v1/restaurant/addons')
        .set('Authorization', bearer(restaurantAToken))
        .send({
          addon_name: 'Garlic Dip',
          addon_price: '8.00',
          scope: 'all',
        });
      assert.equal(globalAddonRes.status, 201);
      assert.equal(globalAddonRes.body.data.scope, 'all');
      assert.equal(globalAddonRes.body.data.is_active, true);
      const globalAddonId = globalAddonRes.body.data.addon_id as string;

      // 2. Create category-scoped addon (scope='categories') for Burgers ONLY
      const catAddonRes = await api()
        .post('/api/v1/restaurant/addons')
        .set('Authorization', bearer(restaurantAToken))
        .send({
          addon_name: 'Bacon Strip',
          addon_price: '25.00',
          scope: 'categories',
          category_ids: [burgersCatId],
        });
      assert.equal(catAddonRes.status, 201);
      assert.equal(catAddonRes.body.data.scope, 'categories');
      assert.equal(catAddonRes.body.data.is_active, true);
      assert.deepEqual(catAddonRes.body.data.linked_category_ids, [
        burgersCatId,
      ]);
      const catAddonId = catAddonRes.body.data.addon_id as string;

      // 3. Public product details: Burger sees Garlic Dip + Bacon Strip + Pickles, Cola sees ONLY Garlic Dip!
      const burgerPublic = await api().get(
        `/api/v1/restaurants/${restaurantAId}/products/${prodA1Id}`,
      );
      assert.equal(burgerPublic.status, 200);
      const burgerAddonIds = burgerPublic.body.data.addons.map(
        (a: { addon_id: string }) => a.addon_id,
      );
      assert.ok(burgerAddonIds.includes(globalAddonId));
      assert.ok(burgerAddonIds.includes(catAddonId));

      const colaPublic = await api().get(
        `/api/v1/restaurants/${restaurantAId}/products/${drinkProdId}`,
      );
      assert.equal(colaPublic.status, 200);
      const colaAddonIds = colaPublic.body.data.addons.map(
        (a: { addon_id: string }) => a.addon_id,
      );
      assert.ok(colaAddonIds.includes(globalAddonId));
      assert.ok(!colaAddonIds.includes(catAddonId));

      // 4. Adding a BRAND NEW product to Burgers automatically inherits Bacon Strip + Garlic Dip!
      const newBurgerRes = await api()
        .post('/api/v1/restaurant/products')
        .set('Authorization', bearer(restaurantAToken))
        .send({
          cat_id: burgersCatId,
          prod_name: 'Double Smash',
          price: '120.00',
        });
      assert.equal(newBurgerRes.status, 201);
      const newBurgerPublic = await api().get(
        `/api/v1/restaurants/${restaurantAId}/products/${newBurgerRes.body.data.prod_id}`,
      );
      const newBurgerAddonIds = newBurgerPublic.body.data.addons.map(
        (a: { addon_id: string }) => a.addon_id,
      );
      assert.ok(newBurgerAddonIds.includes(globalAddonId));
      assert.ok(newBurgerAddonIds.includes(catAddonId));

      // 5. PUT product-level link on a category-scoped addon returns 409 CONFLICT
      const blockedPut = await api()
        .put(`/api/v1/restaurant/products/${prodA1Id}/addons/${catAddonId}`)
        .set('Authorization', bearer(restaurantAToken))
        .send({ is_active: true });
      assert.equal(blockedPut.status, 409);
      assert.equal(blockedPut.body.error.code, 'CONFLICT');

      // 6. Filter by scope returns exact subsets
      const catScopedList = await api()
        .get('/api/v1/restaurant/addons?scope=categories')
        .set('Authorization', bearer(restaurantAToken));
      assert.equal(catScopedList.status, 200);
      assert.deepEqual(
        catScopedList.body.data.map((a: { addon_id: string }) => a.addon_id),
        [catAddonId],
      );

      // 7. Customer cart uses category-scoped addon; moving product out invalidates it,
      //    and 1-click delete removes active cart_items AND cleans up empty parent carts.
      const addCartRes = await api()
        .post('/api/v1/customer/cart/items')
        .set('Authorization', bearer(customerToken))
        .send({
          rest_id: restaurantAId,
          prod_id: newBurgerRes.body.data.prod_id,
          quantity: 1,
          addons: [{ addon_id: catAddonId, quantity: 1 }],
        });
      assert.equal(addCartRes.status, 201);
      assert.equal(addCartRes.body.data.items.length, 1);

      // Moving newBurger out of Burgers into Drinks makes Burgers-only catAddon unavailable in cart
      const moveOutRes = await api()
        .patch(`/api/v1/restaurant/products/${newBurgerRes.body.data.prod_id}`)
        .set('Authorization', bearer(restaurantAToken))
        .send({ cat_id: drinksCatId });
      assert.equal(moveOutRes.status, 200);
      const cartAfterMove = await api()
        .get('/api/v1/customer/cart')
        .set('Authorization', bearer(customerToken));
      assert.equal(cartAfterMove.status, 200);
      assert.equal(cartAfterMove.body.data.items[0].is_available, false);

      // Move back to Burgers and verify 1-click delete removes the cart_item AND empty parent cart row
      await api()
        .patch(`/api/v1/restaurant/products/${newBurgerRes.body.data.prod_id}`)
        .set('Authorization', bearer(restaurantAToken))
        .send({ cat_id: burgersCatId });

      const delGlobal = await api()
        .delete(`/api/v1/restaurant/addons/${globalAddonId}`)
        .set('Authorization', bearer(restaurantAToken));
      assert.equal(delGlobal.status, 200);
      const delCat = await api()
        .delete(`/api/v1/restaurant/addons/${catAddonId}`)
        .set('Authorization', bearer(restaurantAToken));
      assert.equal(delCat.status, 200);

      const cartAfterDelete = await api()
        .get('/api/v1/customer/cart')
        .set('Authorization', bearer(customerToken));
      assert.equal(cartAfterDelete.status, 200);
      assert.equal(cartAfterDelete.body.data.items.length, 0);
      const remainingCarts = await db.query(
        'SELECT COUNT(*)::int AS cnt FROM carts WHERE rest_id = $1',
        [restaurantAId],
      );
      assert.equal(remainingCarts[0].cnt, 0);

      // 8. Deleting a category auto-deactivates an orphaned scope='categories' addon
      const tempCatRes = await api()
        .post('/api/v1/restaurant/categories')
        .set('Authorization', bearer(restaurantAToken))
        .send({ cat_title: 'Temp Sides' });
      assert.equal(tempCatRes.status, 201);
      const tempCatId = tempCatRes.body.data.cat_id as string;

      const tempAddonRes = await api()
        .post('/api/v1/restaurant/addons')
        .set('Authorization', bearer(restaurantAToken))
        .send({
          addon_name: 'Temp Dip',
          addon_price: '6.00',
          scope: 'categories',
          category_ids: [tempCatId],
        });
      assert.equal(tempAddonRes.status, 201);
      assert.equal(tempAddonRes.body.data.is_active, true);
      const tempAddonId = tempAddonRes.body.data.addon_id as string;

      const delTempCat = await api()
        .delete(`/api/v1/restaurant/categories/${tempCatId}`)
        .set('Authorization', bearer(restaurantAToken));
      assert.equal(delTempCat.status, 200);

      const addonsAfterCatDel = await api()
        .get('/api/v1/restaurant/addons?scope=categories&unlinked=true')
        .set('Authorization', bearer(restaurantAToken));
      assert.equal(addonsAfterCatDel.status, 200);
      const orphaned = addonsAfterCatDel.body.data.find(
        (a: { addon_id: string }) => a.addon_id === tempAddonId,
      );
      assert.ok(orphaned);
      assert.equal(orphaned.is_active, false);
      assert.deepEqual(orphaned.linked_category_ids, []);

      await api()
        .delete(`/api/v1/restaurant/addons/${tempAddonId}`)
        .set('Authorization', bearer(restaurantAToken));
    },
  );
});

test('concurrent PUT addon links are idempotent', async () => {
  const [product] = await db.query(
    'SELECT prod_id FROM products WHERE rest_id=$1 LIMIT 1',
    [restaurantAId],
  );
  const [addon] = await db.query(
    'INSERT INTO addons(rest_id,addon_name,addon_price) VALUES($1,$2,$3) RETURNING addon_id',
    [restaurantAId, 'Concurrent cheese', '0.29'],
  );
  const url = `/api/v1/restaurant/products/${product.prod_id}/addons/${addon.addon_id}`;
  const results = await Promise.all(
    [1, 2].map(() =>
      api()
        .put(url)
        .set('Authorization', bearer(restaurantAToken))
        .send({ is_active: true }),
    ),
  );
  assert.deepEqual(
    results.map((r) => r.status),
    [200, 200],
  );
});
