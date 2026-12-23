import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  importWithRetry,
  isChunkLoadError,
  reloadOnceForChunkError,
} from '../../../packages/portal/src/chunk-recovery.ts';

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
  };
}

test('isChunkLoadError identifies dynamic import and CSS preload failures', () => {
  assert.equal(
    isChunkLoadError(
      new TypeError(
        'Failed to fetch dynamically imported module: https://admin.akeelaonline.tech/assets/restaurants-old.js',
      ),
    ),
    true,
  );
  assert.equal(
    isChunkLoadError(new Error('Importing a module script failed.')),
    true,
  );
  assert.equal(
    isChunkLoadError(new Error('Unable to preload CSS for /assets/x.css')),
    true,
  );
  assert.equal(isChunkLoadError(new Error('Regular runtime bug')), false);
  assert.equal(isChunkLoadError(null), false);
});

test('reloadOnceForChunkError enforces cooldown window to prevent reload loops', () => {
  const storage = memoryStorage();
  let reloads = 0;
  let clock = 100_000;

  assert.equal(
    reloadOnceForChunkError({
      now: () => clock,
      storage,
      reload: () => {
        reloads += 1;
      },
    }),
    true,
  );
  assert.equal(reloads, 1);

  // Within 15s cooldown -> must NOT reload again.
  clock += 5_000;
  assert.equal(
    reloadOnceForChunkError({
      now: () => clock,
      storage,
      reload: () => {
        reloads += 1;
      },
    }),
    false,
  );
  assert.equal(reloads, 1);

  // After cooldown expires -> allowed to reload once more.
  clock += 16_000;
  assert.equal(
    reloadOnceForChunkError({
      now: () => clock,
      storage,
      reload: () => {
        reloads += 1;
      },
    }),
    true,
  );
  assert.equal(reloads, 2);
});

test('importWithRetry recovers from transient failures without reloading', async () => {
  let attempts = 0;
  let reloads = 0;
  const loaded = await importWithRetry(
    async () => {
      attempts += 1;
      if (attempts < 3) {
        throw new TypeError('Failed to fetch dynamically imported module');
      }
      return { default: 'ok' };
    },
    {
      retries: 2,
      baseDelayMs: 5,
      reloadDeps: {
        storage: memoryStorage(),
        reload: () => {
          reloads += 1;
        },
      },
    },
  );
  assert.equal(attempts, 3);
  assert.equal(reloads, 0);
  assert.deepEqual(loaded, { default: 'ok' });
});

test('importWithRetry triggers guarded reload on persistent chunk error and rethrows if cooldown active', async () => {
  const storage = memoryStorage();
  let reloads = 0;
  let attempts = 0;
  const now = 500_000;

  // First persistent chunk failure triggers reload and returns a pending promise.
  let settled = false;
  void importWithRetry(
    async () => {
      attempts += 1;
      throw new TypeError('Failed to fetch dynamically imported module');
    },
    {
      retries: 1,
      baseDelayMs: 5,
      reloadDeps: {
        now: () => now,
        storage,
        reload: () => {
          reloads += 1;
        },
      },
    },
  ).then(
    () => {
      settled = true;
    },
    () => {
      settled = true;
    },
  );
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal(attempts, 2);
  assert.equal(reloads, 1);
  assert.equal(settled, false);

  // Second failure within cooldown rethrows cleanly instead of looping.
  await assert.rejects(
    importWithRetry(
      async () => {
        throw new TypeError('Failed to fetch dynamically imported module');
      },
      {
        retries: 0,
        baseDelayMs: 0,
        reloadDeps: {
          now: () => now + 2_000,
          storage,
          reload: () => {
            reloads += 1;
          },
        },
      },
    ),
    /dynamically imported module/,
  );
  assert.equal(reloads, 1);
});
