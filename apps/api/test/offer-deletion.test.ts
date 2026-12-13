import 'reflect-metadata';
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { DataSource, EntityManager } from 'typeorm';
import { ApiError } from '../src/common/http/api-error';
import { CartService } from '../src/modules/cart/cart.service';
import { CatalogService } from '../src/modules/catalog/catalog.service';
import { Offer } from '../src/modules/catalog/entities/offer.entity';
import { RestaurantsService } from '../src/modules/restaurants/restaurants.service';

test('CatalogService.deleteOffer removes offer, invokes cart cleanup, invalidates feeds, and unlinks image', async () => {
  let deletedCriteria: unknown = null;
  let cartCleanupCalled: [string, string] | null = null;
  let feedInvalidated = 0;
  let unlinkedImage: string | null | undefined = undefined;

  const fakeManager = {
    getRepository(entity: unknown) {
      if (entity === Offer) {
        return {
          createQueryBuilder() {
            return {
              where() {
                return this;
              },
              setLock() {
                return this;
              },
              getOne: async () => ({
                offer_id: '501',
                rest_id: '10',
                offer_title: 'Lunch Deal',
                offer_image_url: '/images/offers/old.webp',
              }),
            };
          },
          delete: async (criteria: unknown) => {
            deletedCriteria = criteria;
          },
        };
      }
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

  const catalog = new CatalogService(fakeDataSource, fakeRestaurants);
  catalog.registerBeforeOfferDelete(async (restId, offerId) => {
    cartCleanupCalled = [restId, offerId];
  });
  catalog.registerFeedInvalidator(() => {
    feedInvalidated += 1;
  });
  catalog.registerImageCleanup(async (url) => {
    unlinkedImage = url;
    return true;
  });

  await catalog.deleteOffer('10', '501');

  assert.deepEqual(cartCleanupCalled, ['10', '501']);
  assert.deepEqual(deletedCriteria, { rest_id: '10', offer_id: '501' });
  assert.equal(feedInvalidated, 1);
  assert.equal(unlinkedImage, '/images/offers/old.webp');
});

test('CatalogService.deleteOffer throws 404 NOT_FOUND when offer does not exist', async () => {
  const fakeManager = {
    getRepository(entity: unknown) {
      if (entity === Offer) {
        return {
          createQueryBuilder() {
            return {
              where() {
                return this;
              },
              setLock() {
                return this;
              },
              getOne: async () => null,
            };
          },
        };
      }
      throw new Error('Unexpected repository');
    },
  } as unknown as EntityManager;

  const catalog = new CatalogService(
    {
      transaction: async <T>(work: (m: EntityManager) => Promise<T>) =>
        work(fakeManager),
    } as unknown as DataSource,
    {
      assertCatalogWritable: async () => undefined,
    } as unknown as RestaurantsService,
  );

  await assert.rejects(
    () => catalog.deleteOffer('10', '999'),
    (err: unknown) =>
      err instanceof ApiError &&
      err.getStatus() === 404 &&
      (err.getResponse() as { code?: string }).code === 'NOT_FOUND',
  );
});

test('CartService.removeCartItemsUsingOffer cleans empty carts and skips second query when unaffected', async () => {
  const calls: Array<{ sql: string; params: unknown[] }> = [];
  const fakeManager = {
    query: async (sql: string, params: unknown[]) => {
      calls.push({ sql, params });
      if (calls.length === 1) return [{ cart_id: '77' }];
      return [];
    },
  } as unknown as EntityManager;

  const cart = new CartService(
    {} as DataSource,
    {} as never,
    {} as never,
    {} as never,
  );
  await cart.removeCartItemsUsingOffer('10', '501', fakeManager);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0]!.params, ['10', '501']);
  assert.deepEqual(calls[1]!.params, [['77']]);

  calls.length = 0;
  const emptyManager = {
    query: async (sql: string, params: unknown[]) => {
      calls.push({ sql, params });
      return [];
    },
  } as unknown as EntityManager;
  await cart.removeCartItemsUsingOffer('10', '502', emptyManager);
  assert.equal(calls.length, 1);
});
