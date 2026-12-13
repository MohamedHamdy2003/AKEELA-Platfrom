import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { DataSource, EntityManager } from 'typeorm';
import { ApiError } from '../src/common/http/api-error';
import {
  CreateAddonDto,
  ListAddonsQuery,
  UpdateAddonDto,
} from '../src/modules/catalog/catalog.dto';
import { CatalogService } from '../src/modules/catalog/catalog.service';
import { CartService } from '../src/modules/cart/cart.service';
import { Addon } from '../src/modules/catalog/entities/addon.entity';
import { Category } from '../src/modules/catalog/entities/category.entity';
import { CategoryAddon } from '../src/modules/catalog/entities/category-addon.entity';
import { Offer } from '../src/modules/catalog/entities/offer.entity';
import { Product } from '../src/modules/catalog/entities/product.entity';
import { ProductAddon } from '../src/modules/catalog/entities/product-addon.entity';
import type { RestaurantsService } from '../src/modules/restaurants/restaurants.service';

test('CreateAddonDto, UpdateAddonDto, and ListAddonsQuery validate smart scope fields', async () => {
  const validCat = plainToInstance(CreateAddonDto, {
    addon_name: '  ثومية  ',
    addon_price: '10.00',
    scope: 'categories',
    category_ids: [' 100 ', '101'],
  });
  assert.equal((await validate(validCat)).length, 0);
  assert.deepEqual(validCat.category_ids, ['100', '101']);

  const invalidScope = plainToInstance(CreateAddonDto, {
    addon_name: 'Sauce',
    addon_price: '5.00',
    scope: 'invalid',
  });
  assert.ok((await validate(invalidScope)).length > 0);

  const invalidIds = plainToInstance(UpdateAddonDto, {
    scope: 'products',
    product_ids: ['0', 'abc'],
  });
  assert.ok((await validate(invalidIds)).length > 0);

  const validQuery = plainToInstance(ListAddonsQuery, { scope: 'all' });
  assert.equal((await validate(validQuery)).length, 0);

  // Explicit null is rejected consistently on CreateAddonDto scope/category_ids/product_ids
  const nullScope = plainToInstance(CreateAddonDto, {
    addon_name: 'Sauce',
    addon_price: '5.00',
    scope: null,
  });
  assert.ok((await validate(nullScope)).length > 0);
  const nullCats = plainToInstance(CreateAddonDto, {
    addon_name: 'Sauce',
    addon_price: '5.00',
    scope: 'categories',
    category_ids: null,
  });
  assert.ok((await validate(nullCats)).length > 0);
});

function createSmartAddonHarness(seed: {
  ownedCatIds?: string[];
  ownedProdIds?: string[];
  existingAddon?: Partial<Addon>;
  currentCategoryLinks?: string[];
  currentProductLinks?: string[];
}) {
  const savedCategoryAddons: Array<Partial<CategoryAddon>> = [];
  const savedProductAddons: Array<Partial<ProductAddon>> = [];
  let deletedAddonId: string | null = null;
  let beforeDeleteCalled = false;

  const addonRepo = {
    create: (data: Partial<Addon>) =>
      ({
        addon_id: '300',
        created_at: new Date(),
        updated_at: new Date(),
        ...data,
      }) as Addon,
    save: async (entity: Addon) => entity,
    delete: async (criteria: { addon_id: string }) => {
      deletedAddonId = criteria.addon_id;
    },
    createQueryBuilder: () => ({
      where() {
        return this;
      },
      setLock() {
        return this;
      },
      async getOne() {
        return seed.existingAddon
          ? ({
              addon_id: '300',
              rest_id: '10',
              addon_name: 'Cheese',
              addon_price: '10.00',
              scope: 'products',
              is_active: false,
              created_at: new Date(),
              updated_at: new Date(),
              ...seed.existingAddon,
            } as Addon)
          : null;
      },
    }),
  };

  const categoryRepo = {
    countBy: async () => (seed.ownedCatIds ?? []).length,
  };

  const productRepo = {
    countBy: async () => (seed.ownedProdIds ?? []).length,
    createQueryBuilder: () => ({
      where() {
        return this;
      },
      setLock() {
        return this;
      },
      async getOne() {
        return { prod_id: '200', rest_id: '10', cat_id: '100' } as Product;
      },
    }),
  };

  const categoryAddonRepo = {
    find: async () =>
      (seed.currentCategoryLinks ?? []).map((cat_id) => ({
        rest_id: '10',
        cat_id,
        addon_id: '300',
      })),
    create: (row: Partial<CategoryAddon>) => row,
    insert: async (rows: Array<Partial<CategoryAddon>>) => {
      savedCategoryAddons.push(...rows);
      return rows;
    },
    save: async (rows: Array<Partial<CategoryAddon>>) => {
      savedCategoryAddons.push(...rows);
      return rows;
    },
    delete: async () => undefined,
  };

  const productAddonRepo = {
    find: async () =>
      (seed.currentProductLinks ?? []).map((prod_id) => ({
        rest_id: '10',
        prod_id,
        addon_id: '300',
        is_active: true,
      })),
    create: (row: Partial<ProductAddon>) => row,
    insert: async (rows: Array<Partial<ProductAddon>>) => {
      savedProductAddons.push(...rows);
      return rows;
    },
    save: async (rows: Array<Partial<ProductAddon>>) => {
      savedProductAddons.push(...rows);
      return rows;
    },
    delete: async () => undefined,
  };

  const manager = {
    getRepository(entity: unknown) {
      if (entity === Addon) return addonRepo;
      if (entity === Category) return categoryRepo;
      if (entity === Product) return productRepo;
      if (entity === CategoryAddon) return categoryAddonRepo;
      if (entity === ProductAddon) return productAddonRepo;
      throw new Error('Unexpected entity');
    },
  } as unknown as EntityManager;

  const dataSource = {
    transaction: async <T>(work: (m: EntityManager) => Promise<T>) =>
      work(manager),
  } as unknown as DataSource;

  const restaurants = {
    assertCatalogWritable: async () => undefined,
  } as unknown as RestaurantsService;

  const service = new CatalogService(dataSource, restaurants);
  service.registerBeforeAddonDelete(async () => {
    beforeDeleteCalled = true;
  });

  return {
    service,
    savedCategoryAddons,
    savedProductAddons,
    getDeletedAddonId: () => deletedAddonId,
    wasBeforeDeleteCalled: () => beforeDeleteCalled,
  };
}

test('CatalogService.createAddon supports all, categories, and products scopes with proper activation defaults', async () => {
  const allHarness = createSmartAddonHarness({});
  const allRes = await allHarness.service.createAddon('10', {
    addon_name: 'ثومية',
    addon_price: '10.00',
    scope: 'all',
  });
  assert.equal(allRes.addon.scope, 'all');
  assert.equal(allRes.addon.is_active, true);
  assert.deepEqual(allRes.linkedCategoryIds, []);
  assert.deepEqual(allRes.linkedProductIds, []);

  const catHarness = createSmartAddonHarness({ ownedCatIds: ['100', '101'] });
  const catRes = await catHarness.service.createAddon('10', {
    addon_name: 'جبنة شيدر',
    addon_price: '15.00',
    scope: 'categories',
    category_ids: ['101', '100', '100'],
  });
  assert.equal(catRes.addon.scope, 'categories');
  assert.equal(catRes.addon.is_active, true);
  assert.deepEqual(catRes.linkedCategoryIds, ['100', '101']);
  assert.equal(catHarness.savedCategoryAddons.length, 2);

  // Mismatched category_ids with scope='all' fails with 422
  await assert.rejects(
    () =>
      allHarness.service.createAddon('10', {
        addon_name: 'Bad',
        addon_price: '5.00',
        scope: 'all',
        category_ids: ['100'],
      }),
    (err: unknown) => err instanceof ApiError && err.getStatus() === 422,
  );

  // Unowned category IDs fail with 404
  const missingCatHarness = createSmartAddonHarness({ ownedCatIds: ['100'] });
  await assert.rejects(
    () =>
      missingCatHarness.service.createAddon('10', {
        addon_name: 'Missing Cat',
        addon_price: '5.00',
        scope: 'categories',
        category_ids: ['100', '999'],
      }),
    (err: unknown) => err instanceof ApiError && err.getStatus() === 404,
  );
});

test('CatalogService.updateAddon switches scopes cleanly, auto-activates, and rejects invalid PUT on non-product scope', async () => {
  const harness = createSmartAddonHarness({
    existingAddon: { scope: 'products', is_active: false },
    ownedCatIds: ['100'],
  });

  const switched = await harness.service.updateAddon('10', '300', {
    scope: 'categories',
    category_ids: ['100'],
  });
  assert.equal(switched.addon.scope, 'categories');
  assert.equal(switched.addon.is_active, true);
  assert.deepEqual(switched.linkedCategoryIds, ['100']);
  assert.deepEqual(switched.linkedProductIds, []);

  // PUT product link on a restaurant-wide addon returns 409 CONFLICT
  const allAddonHarness = createSmartAddonHarness({
    existingAddon: { scope: 'all', is_active: true },
  });
  await assert.rejects(
    () =>
      allAddonHarness.service.setProductAddon('10', '200', '300', {
        is_active: true,
      }),
    (err: unknown) =>
      err instanceof ApiError &&
      err.getStatus() === 409 &&
      (err.getResponse() as { code?: string }).code === 'CONFLICT',
  );
});

test('CatalogService.deleteAddon deletes scoped addons directly and invokes cart cleanup hook', async () => {
  const harness = createSmartAddonHarness({
    existingAddon: { scope: 'all', is_active: true },
  });
  await harness.service.deleteAddon('10', '300');
  assert.equal(harness.wasBeforeDeleteCalled(), true);
  assert.equal(harness.getDeletedAddonId(), '300');
});

test('CatalogService.saleSelections enforces smart addon scopes for cart and checkout', async () => {
  const fakeManager = {
    getRepository(entity: unknown) {
      if (entity === Product) {
        return {
          findBy: async () => [
            {
              prod_id: '200',
              rest_id: '10',
              cat_id: '100',
              prod_name: 'Shawarma',
              price: '80.00',
              is_active: true,
            },
            {
              prod_id: '201',
              rest_id: '10',
              cat_id: '101',
              prod_name: 'Pepsi',
              price: '20.00',
              is_active: true,
            },
          ],
        };
      }
      if (entity === Offer) return { findBy: async () => [] };
      if (entity === Category) {
        return {
          findBy: async () => [
            { cat_id: '100', rest_id: '10', is_active: true },
            { cat_id: '101', rest_id: '10', is_active: true },
          ],
        };
      }
      if (entity === Addon) {
        return {
          findBy: async () => [
            {
              addon_id: '300',
              rest_id: '10',
              addon_name: 'All-scope Sauce',
              addon_price: '10.00',
              scope: 'all',
              is_active: true,
            },
            {
              addon_id: '301',
              rest_id: '10',
              addon_name: 'Sandwiches Cheddar',
              addon_price: '15.00',
              scope: 'categories',
              is_active: true,
            },
            {
              addon_id: '302',
              rest_id: '10',
              addon_name: 'Shawarma-only Wrap',
              addon_price: '12.00',
              scope: 'products',
              is_active: true,
            },
          ],
        };
      }
      if (entity === CategoryAddon) {
        return {
          findBy: async () => [
            { rest_id: '10', cat_id: '100', addon_id: '301' },
          ],
        };
      }
      if (entity === ProductAddon) {
        return {
          findBy: async () => [
            { rest_id: '10', prod_id: '200', addon_id: '302', is_active: true },
          ],
        };
      }
      throw new Error('Unexpected repository');
    },
  } as unknown as EntityManager;

  const service = new CatalogService(
    {} as DataSource,
    {} as RestaurantsService,
  );

  const [shawarmaSale, pepsiSale] = await service.saleSelections(
    '10',
    [
      { prodId: '200', offerId: null, addonIds: ['300', '301', '302'] },
      { prodId: '201', offerId: null, addonIds: ['300', '301', '302'] },
    ],
    fakeManager,
  );

  // Shawarma (in category 100) gets ALL three addons!
  assert.deepEqual(
    shawarmaSale!.addons.map((a) => [a.addon_id, a.is_available]),
    [
      ['300', true],
      ['301', true],
      ['302', true],
    ],
  );

  // Pepsi (in category 101) gets ONLY the restaurant-wide 'all' addon — NOT Sandwiches Cheddar or Shawarma Wrap!
  assert.deepEqual(
    pepsiSale!.addons.map((a) => [a.addon_id, a.is_available]),
    [
      ['300', true],
      ['301', false],
      ['302', false],
    ],
  );
});

test('CartService.removeCartItemsUsingAddon cleans empty parent carts and skips second query when no items matched', async () => {
  const queries: Array<{ sql: string; params: unknown[] }> = [];
  const hitManager = {
    query: async (sql: string, params: unknown[]) => {
      queries.push({ sql, params });
      if (sql.includes('WITH deleted AS')) {
        return [{ cart_id: '501' }, { cart_id: '502' }];
      }
      return [];
    },
  } as unknown as EntityManager;

  const cartService = new CartService(
    {} as DataSource,
    {} as never,
    {} as CatalogService,
    {} as never,
  );
  await cartService.removeCartItemsUsingAddon('10', '300', hitManager);
  assert.equal(queries.length, 2);
  assert.deepEqual(queries[1]!.params, [['501', '502']]);

  const missQueries: Array<{ sql: string; params: unknown[] }> = [];
  const missManager = {
    query: async (sql: string, params: unknown[]) => {
      missQueries.push({ sql, params });
      return [];
    },
  } as unknown as EntityManager;
  await cartService.removeCartItemsUsingAddon('10', '301', missManager);
  assert.equal(missQueries.length, 1);
});
