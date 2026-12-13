import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import type { ArgumentsHost } from '@nestjs/common';
import { DataSource, EntityManager, QueryFailedError } from 'typeorm';
import { ApiError } from '../src/common/http/api-error';
import { ApiExceptionFilter } from '../src/common/http/api-exception.filter';
import { CatalogService } from '../src/modules/catalog/catalog.service';
import { Category } from '../src/modules/catalog/entities/category.entity';
import { Product } from '../src/modules/catalog/entities/product.entity';
import type { RestaurantsService } from '../src/modules/restaurants/restaurants.service';

function runExceptionFilter(error: unknown) {
  const filter = new ApiExceptionFilter();
  let statusCode = 0;
  let payload: unknown;
  const host = {
    switchToHttp: () => ({
      getRequest: () => ({
        method: 'POST',
        path: '/api/v1/restaurant/products',
      }),
      getResponse: () => ({
        status(code: number) {
          statusCode = code;
          return this;
        },
        json(body: unknown) {
          payload = body;
          return this;
        },
      }),
    }),
  } as unknown as ArgumentsHost;

  filter.catch(error, host);
  return { statusCode, payload: payload as Record<string, unknown> };
}

test('ApiExceptionFilter maps uq_products_rest_cat_name_norm 23505 to 409 CONFLICT with prod_name field', () => {
  const driverError = Object.assign(new Error('duplicate key value'), {
    code: '23505',
    table: 'products',
    constraint: 'uq_products_rest_cat_name_norm',
  });
  const err = new QueryFailedError('INSERT INTO products', [], driverError);
  const { statusCode, payload } = runExceptionFilter(err);

  assert.equal(statusCode, 409);
  assert.deepEqual(payload, {
    success: false,
    message: 'A product with this name already exists in this category.',
    error: {
      code: 'CONFLICT',
      fields: {
        prod_name: [
          'A product with this name already exists in this category.',
        ],
      },
    },
  });
});

test('ApiExceptionFilter maps uq_categories_rest_title_norm 23505 to category conflict message', () => {
  const driverError = Object.assign(new Error('duplicate key value'), {
    code: '23505',
    table: 'categories',
    constraint: 'uq_categories_rest_title_norm',
  });
  const err = new QueryFailedError('INSERT INTO categories', [], driverError);
  const { statusCode, payload } = runExceptionFilter(err);

  assert.equal(statusCode, 409);
  assert.deepEqual(payload, {
    success: false,
    message: 'A category with this title already exists in your restaurant.',
    error: { code: 'CONFLICT' },
  });
});

function createFakeCatalogService(options: {
  existingProduct?: Partial<Product> | null;
  conflictProduct?: Partial<Product> | null;
}) {
  const queries: Array<{
    where: string;
    params: Record<string, unknown>;
    extraWhere: string[];
  }> = [];
  let savedEntity: Product | null = null;

  const productRepo = {
    createQueryBuilder: () => {
      const record = {
        where: '',
        params: {} as Record<string, unknown>,
        extraWhere: [] as string[],
      };
      let isLockQuery = false;
      const qb = {
        where(sql: string, params: Record<string, unknown>) {
          record.where = sql;
          Object.assign(record.params, params);
          return qb;
        },
        andWhere(sql: string, params: Record<string, unknown>) {
          record.extraWhere.push(sql);
          Object.assign(record.params, params);
          return qb;
        },
        setLock() {
          isLockQuery = true;
          return qb;
        },
        async getOne() {
          if (isLockQuery) {
            return (options.existingProduct ?? null) as Product | null;
          }
          queries.push(record);
          return (options.conflictProduct ?? null) as Product | null;
        },
      };
      return qb;
    },
    create: (data: Partial<Product>) => ({ ...data }) as Product,
    save: async (entity: Product) => {
      savedEntity = {
        ...entity,
        prod_id: entity.prod_id ?? '500',
      };
      return savedEntity;
    },
  };

  const categoryRepo = {
    findOneBy: async ({ cat_id }: { cat_id: string }) =>
      ({ cat_id, rest_id: '10', cat_title: 'Sandwiches' }) as Category,
  };

  const fakeManager = {
    getRepository(entity: unknown) {
      if (entity === Product) return productRepo;
      if (entity === Category) return categoryRepo;
      throw new Error('Unexpected repository');
    },
  } as unknown as EntityManager;

  const fakeDataSource = {
    transaction: async <T>(work: (m: EntityManager) => Promise<T>) =>
      work(fakeManager),
  } as unknown as DataSource;

  const fakeRestaurants = {
    assertCatalogWritable: async () => undefined,
  } as unknown as RestaurantsService;

  return {
    service: new CatalogService(fakeDataSource, fakeRestaurants),
    queries,
    getSaved: () => savedEntity,
  };
}

test('CatalogService.createProduct rejects duplicate name within same restaurant and category', async () => {
  const { service, queries } = createFakeCatalogService({
    conflictProduct: { prod_id: '42', prod_name: 'شاورما فراخ' },
  });

  await assert.rejects(
    () =>
      service.createProduct('10', {
        cat_id: '100',
        prod_name: '  شاورما   فراخ  ',
        price: '75.00',
      }),
    (error: unknown) => {
      assert.ok(error instanceof ApiError);
      assert.equal(error.getStatus(), 409);
      const body = error.getResponse() as {
        code?: string;
        message?: string;
        fields?: Record<string, string[]>;
      };
      assert.equal(body.code, 'CONFLICT');
      assert.equal(
        body.message,
        'A product with this name already exists in this category.',
      );
      assert.deepEqual(body.fields, {
        prod_name: [
          'A product with this name already exists in this category.',
        ],
      });
      return true;
    },
  );

  assert.equal(queries.length, 1);
  assert.match(queries[0]!.where, /normalize_search_text\(p\.prod_name\)/);
  assert.deepEqual(queries[0]!.params, {
    restId: '10',
    catId: '100',
    prodName: 'شاورما   فراخ',
  });
});

test('CatalogService.createProduct skips category uniqueness check for unlinked products', async () => {
  const { service, queries, getSaved } = createFakeCatalogService({
    conflictProduct: { prod_id: '42', prod_name: 'Draft Dish' },
  });

  const created = await service.createProduct('10', {
    cat_id: null,
    prod_name: '  Draft Dish  ',
    price: '40.00',
  });

  assert.equal(queries.length, 0);
  assert.equal(created.cat_id, null);
  assert.equal(created.is_active, false);
  assert.equal(getSaved()?.prod_name, 'Draft Dish');
});

test('CatalogService.updateProduct rejects rename or move conflict and excludes self', async () => {
  const { service, queries } = createFakeCatalogService({
    existingProduct: {
      prod_id: '55',
      rest_id: '10',
      cat_id: '100',
      prod_name: 'Chicken Wrap',
      price: '60.00',
      is_active: true,
    },
    conflictProduct: { prod_id: '56', prod_name: 'Beef Burger' },
  });

  await assert.rejects(
    () =>
      service.updateProduct('10', '55', {
        cat_id: '200',
        prod_name: '  Beef Burger ',
      }),
    (error: unknown) =>
      error instanceof ApiError &&
      error.getStatus() === 409 &&
      (error.getResponse() as { code?: string }).code === 'CONFLICT',
  );

  assert.equal(queries.length, 1);
  assert.deepEqual(queries[0]!.extraWhere, ['p.prod_id <> :excludeProdId']);
  assert.equal(queries[0]!.params.catId, '200');
  assert.equal(queries[0]!.params.prodName, 'Beef Burger');
  assert.equal(queries[0]!.params.excludeProdId, '55');
});

test('CatalogService.updateProduct skips uniqueness query when only price or unlink changes', async () => {
  const priceOnly = createFakeCatalogService({
    existingProduct: {
      prod_id: '55',
      rest_id: '10',
      cat_id: '100',
      prod_name: 'Chicken Wrap',
      price: '60.00',
      is_active: true,
    },
    conflictProduct: { prod_id: '99', prod_name: 'Chicken Wrap' },
  });

  await priceOnly.service.updateProduct('10', '55', { price: '65.00' });
  assert.equal(priceOnly.queries.length, 0);

  const unlinkOnly = createFakeCatalogService({
    existingProduct: {
      prod_id: '55',
      rest_id: '10',
      cat_id: '100',
      prod_name: 'Chicken Wrap',
      price: '60.00',
      is_active: true,
    },
    conflictProduct: { prod_id: '99', prod_name: 'Chicken Wrap' },
  });

  const unlinked = await unlinkOnly.service.updateProduct('10', '55', {
    cat_id: null,
  });
  assert.equal(unlinkOnly.queries.length, 0);
  assert.equal(unlinked.cat_id, null);
  assert.equal(unlinked.is_active, false);
});
