export interface SwrCacheOptions {
  /** Duration in ms during which an entry is considered fresh (no DB query). */
  freshTtlMs: number;
  /**
   * Maximum total age in ms during which a stale entry may still be returned
   * immediately while a single background refresh updates the cache.
   * Defaults to `freshTtlMs` (disabling stale serving if not specified).
   */
  staleTtlMs?: number;
  /** Maximum number of keys retained in memory (LRU eviction). */
  maxEntries: number;
}

interface CacheEntry<T> {
  value: T;
  freshUntil: number;
  staleUntil: number;
}

/**
 * Bounded in-memory Stale-While-Revalidate (SWR) cache with:
 * - In-flight request coalescing (prevents cache stampede / thundering herd)
 * - Generation-guarded writes (prevents stale in-flight queries from overwriting
 *   an invalidation that occurred while the query was executing)
 * - Prefix invalidation (e.g. invalidate all cached menu entries for one rest_id)
 * - True LRU eviction capped at `maxEntries`
 */
export class SwrCache<T = unknown> {
  private readonly entries = new Map<string, CacheEntry<T>>();
  private readonly inflight = new Map<string, Promise<T>>();
  private readonly freshTtlMs: number;
  private readonly staleTtlMs: number;
  private readonly maxEntries: number;
  private generation = 0;

  constructor(options: SwrCacheOptions) {
    this.freshTtlMs = Math.max(0, options.freshTtlMs);
    this.staleTtlMs = Math.max(
      this.freshTtlMs,
      options.staleTtlMs ?? options.freshTtlMs,
    );
    this.maxEntries = Math.max(1, options.maxEntries);
  }

  get size(): number {
    return this.entries.size;
  }

  invalidateAll(): void {
    this.generation += 1;
    this.entries.clear();
  }

  invalidateKey(key: string): void {
    this.generation += 1;
    this.entries.delete(key);
  }

  invalidatePrefix(prefix: string): void {
    this.generation += 1;
    for (const key of this.entries.keys()) {
      if (key.startsWith(prefix)) {
        this.entries.delete(key);
      }
    }
  }

  async getOrLoad<V extends T>(
    key: string,
    loader: () => Promise<V>,
    options?: {
      enabled?: boolean;
      freshTtlMs?: number;
      staleTtlMs?: number;
    },
  ): Promise<V> {
    if (options?.enabled === false) {
      return loader();
    }

    const now = Date.now();
    const hit = this.entries.get(key);
    if (hit) {
      if (now < hit.freshUntil) {
        this.promoteLru(key, hit);
        return hit.value as V;
      }
      if (now < hit.staleUntil) {
        this.promoteLru(key, hit);
        if (!this.inflight.has(key)) {
          // Background refresh; keep stale data alive if DB transiently hiccups.
          void this.runLoader(key, loader, options).catch(() => undefined);
        }
        return hit.value as V;
      }
      this.entries.delete(key);
    }

    const pending = this.inflight.get(key);
    if (pending) {
      return pending as Promise<V>;
    }

    return this.runLoader(key, loader, options);
  }

  private runLoader<V extends T>(
    key: string,
    loader: () => Promise<V>,
    options?: { freshTtlMs?: number; staleTtlMs?: number },
  ): Promise<V> {
    const startGen = this.generation;
    const freshTtl = Math.max(0, options?.freshTtlMs ?? this.freshTtlMs);
    const staleTtl = Math.max(freshTtl, options?.staleTtlMs ?? this.staleTtlMs);

    const promise = loader()
      .then((value) => {
        // Only commit if no invalidation raced ahead while the DB query ran.
        if (this.generation === startGen) {
          this.setBounded(key, value, freshTtl, staleTtl);
        }
        return value;
      })
      .finally(() => {
        if (this.inflight.get(key) === promise) {
          this.inflight.delete(key);
        }
      });

    this.inflight.set(key, promise);
    return promise;
  }

  private promoteLru(key: string, entry: CacheEntry<T>): void {
    this.entries.delete(key);
    this.entries.set(key, entry);
  }

  private setBounded(
    key: string,
    value: T,
    freshTtlMs: number,
    staleTtlMs: number,
  ): void {
    const now = Date.now();
    this.entries.delete(key);
    if (this.entries.size >= this.maxEntries) {
      for (const [k, entry] of this.entries) {
        if (entry.staleUntil <= now) {
          this.entries.delete(k);
        }
      }
      while (this.entries.size >= this.maxEntries) {
        const oldestKey = this.entries.keys().next().value;
        if (oldestKey === undefined) break;
        this.entries.delete(oldestKey);
      }
    }
    this.entries.set(key, {
      value,
      freshUntil: now + freshTtlMs,
      staleUntil: now + staleTtlMs,
    });
  }
}
