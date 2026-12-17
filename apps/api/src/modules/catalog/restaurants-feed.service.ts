import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { SwrCache } from '../../common/cache/swr-cache';
import {
  ClientFeedSeedStore,
  gumbelPerturbedScore,
} from '../../common/ranking/probabilistic-ranker';
import { Environment } from '../../config/environment';
import { PublicRestaurantResponse } from './catalog.dto';

const FEED_FRESH_TTL_MS = 30_000;
const FEED_STALE_TTL_MS = 90_000;
const SCORED_POOL_LIMIT = 1000;
const POOL_CACHE_KEY = 'restaurants:scored-pool:v1';

/**
 * Gumbel-Max temperature controlling exploration vs exploitation on Home feed.
 * With scores in [0..100], T=14 gives:
 *  - equal scores (Δ=0): 50% / 50% rotation
 *  - +15 pts edge:       ~75% / 25% (leader wins ~3 of 4 refreshes)
 *  - +30 pts edge:       ~90% / 10%
 *  - +45 pts edge:       ~96% / 4%
 */
export const RESTAURANT_RANK_TEMPERATURE = 14;

const cairoClockFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Africa/Cairo',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

interface RawRestaurantFeedRow {
  rest_id: string;
  rest_title: string;
  rest_description: string | null;
  rest_image_url_mobile: string | null;
  rest_address: string;
  longitude: string;
  latitude: string;
  opens_at: string;
  closes_at: string;
  created_at: Date | string;
  is_open: boolean;
  has_menu: boolean;
  active_offers_count: number | string;
  rank_score: number | string;
  total_matches: number | string;
}

interface CachedRestaurantEntry {
  rest_id: string;
  rest_id_big: bigint;
  rest_title: string;
  rest_description: string | null;
  rest_image_url_mobile: string | null;
  rest_address: string;
  longitude: string;
  latitude: string;
  opens_at: string;
  closes_at: string;
  created_at_ms: number;
  has_menu: boolean;
  active_offers_count: number;
  rank_score: number;
}

interface ScoredRestaurantPool {
  entries: CachedRestaurantEntry[];
  totalMatches: number;
  truncated: boolean;
}

function normalizeTimeHms(value: string): string {
  return value.length === 5 ? `${value}:00` : value;
}

function isOpenAtCairoTime(
  opensAt: string,
  closesAt: string,
  cairoTime: string,
): boolean {
  const opens = normalizeTimeHms(opensAt);
  const closes = normalizeTimeHms(closesAt);
  if (opens < closes) {
    return cairoTime >= opens && cairoTime < closes;
  }
  return cairoTime >= opens || cairoTime < closes;
}

function isOpenSql(cairoParam: string): string {
  return `(CASE WHEN r.opens_at < r.closes_at THEN (${cairoParam}::time >= r.opens_at AND ${cairoParam}::time < r.closes_at) ELSE (${cairoParam}::time >= r.opens_at OR ${cairoParam}::time < r.closes_at) END)`;
}

function compareBigIntDesc(a: bigint, b: bigint): number {
  return a > b ? -1 : a < b ? 1 : 0;
}

/**
 * Serves the Home Page restaurants feed using:
 * 1. A single SWR-cached scored pool (30s fresh / 90s stale + request coalescing,
 *    zero SQL `ORDER BY RANDOM()`), serving all pages & `open_only` filters from 1 query.
 * 2. Live Africa/Cairo `is_open` evaluation on every read (exact to the second).
 * 3. Hard business tiers (`is_open DESC`, `has_menu DESC`) strictly preserved.
 * 4. Temperature-scaled Gumbel-Max (Plackett-Luce weighted sampling without replacement)
 *    inside each tier in non-test environments so higher-scored restaurants have higher
 *    probability of leading while every pull-to-refresh rotates discovery naturally,
 *    with per-client seed pinning keeping page 1 -> page 2 -> page N duplicate-free.
 */
@Injectable()
export class RestaurantsFeedService {
  private readonly poolCache = new SwrCache<ScoredRestaurantPool>({
    freshTtlMs: FEED_FRESH_TTL_MS,
    staleTtlMs: FEED_STALE_TTL_MS,
    maxEntries: 4,
  });
  private readonly seedStore = new ClientFeedSeedStore();

  constructor(
    private readonly dataSource: DataSource,
    private readonly config: ConfigService<Environment, true>,
  ) {}

  invalidate(): void {
    this.poolCache.invalidateAll();
  }

  async listPublicRestaurantsFeed(options: {
    skip: number;
    take: number;
    openOnly?: boolean;
    clientKey?: string;
    seed?: number;
    deterministic?: boolean;
  }): Promise<{ items: PublicRestaurantResponse[]; total: number }> {
    const openOnly = options.openOnly ?? false;
    const isTest = this.config.get('NODE_ENV', { infer: true }) === 'test';

    const pool = await this.poolCache.getOrLoad(
      POOL_CACHE_KEY,
      () => this.queryScoredPool(),
      { enabled: !isTest },
    );

    // Fallback for ultra-deep pagination if the city ever exceeds SCORED_POOL_LIMIT.
    if (pool.truncated && options.skip + options.take > pool.entries.length) {
      return this.queryDirectSlice({
        skip: options.skip,
        take: options.take,
        openOnly,
      });
    }

    const cairoTime = cairoClockFormatter.format(new Date());
    const useProbabilistic =
      options.seed !== undefined || (!isTest && options.deterministic !== true);
    const seed = useProbabilistic
      ? this.seedStore.resolveSeed(
          options.clientKey,
          options.skip,
          options.seed,
        )
      : null;

    const candidates: Array<{
      entry: CachedRestaurantEntry;
      isOpen: boolean;
      sortKey: number;
    }> = [];

    for (const entry of pool.entries) {
      const isOpen = isOpenAtCairoTime(
        entry.opens_at,
        entry.closes_at,
        cairoTime,
      );
      if (openOnly && !isOpen) continue;
      const sortKey =
        seed !== null
          ? gumbelPerturbedScore(
              entry.rank_score,
              RESTAURANT_RANK_TEMPERATURE,
              seed,
              entry.rest_id,
            )
          : entry.rank_score;
      candidates.push({ entry, isOpen, sortKey });
    }

    candidates.sort((a, b) => {
      if (a.isOpen !== b.isOpen) return a.isOpen ? -1 : 1;
      if (a.entry.has_menu !== b.entry.has_menu)
        return a.entry.has_menu ? -1 : 1;
      if (a.sortKey !== b.sortKey) return b.sortKey - a.sortKey;
      if (a.entry.rank_score !== b.entry.rank_score)
        return b.entry.rank_score - a.entry.rank_score;
      if (a.entry.created_at_ms !== b.entry.created_at_ms)
        return b.entry.created_at_ms - a.entry.created_at_ms;
      return compareBigIntDesc(a.entry.rest_id_big, b.entry.rest_id_big);
    });

    const total =
      pool.truncated && !openOnly ? pool.totalMatches : candidates.length;

    const sliced = candidates.slice(options.skip, options.skip + options.take);
    return {
      total,
      items: sliced.map(({ entry, isOpen }) => ({
        rest_id: entry.rest_id,
        rest_title: entry.rest_title,
        rest_description: entry.rest_description,
        rest_image_url_mobile: entry.rest_image_url_mobile,
        rest_address: entry.rest_address,
        longitude: entry.longitude,
        latitude: entry.latitude,
        opens_at: entry.opens_at,
        closes_at: entry.closes_at,
        is_open: isOpen,
        active_offers_count: entry.active_offers_count,
      })),
    };
  }

  private buildScoredSql(openOnly: boolean): string {
    const openExpr = isOpenSql('$2');
    return `
      WITH recent_orders_by_customer AS (
        SELECT
          ord.rest_id,
          ord.customer_id,
          COUNT(*) FILTER (
            WHERE ord.status IN ('Accepted', 'Picked_Up', 'Delivered')
          )::int AS valid_30d,
          COUNT(*) FILTER (
            WHERE ord.status IN ('Accepted', 'Picked_Up', 'Delivered')
              AND ord.created_at >= ($1::timestamptz - INTERVAL '7 days')
          )::int AS valid_7d,
          COUNT(*) FILTER (
            WHERE ord.status IN ('Accepted', 'Picked_Up', 'Delivered', 'Rejected', 'Failed')
               OR (ord.status = 'Pending' AND ord.created_at < ($1::timestamptz - INTERVAL '30 minutes'))
          )::int AS decided_30d
        FROM orders ord
        WHERE ord.created_at >= ($1::timestamptz - INTERVAL '30 days')
        GROUP BY ord.rest_id, ord.customer_id
      ),
      order_stats AS (
        SELECT
          rest_id,
          SUM(valid_30d)::int AS orders_30d,
          SUM(valid_7d)::int AS orders_7d,
          SUM(decided_30d)::int AS decided_30d,
          COUNT(*) FILTER (WHERE valid_30d >= 2)::int AS repeat_customers_30d
        FROM recent_orders_by_customer
        GROUP BY rest_id
      ),
      product_counts AS (
        SELECT
          p.rest_id,
          COUNT(*)::int AS active_products_count
        FROM products p
        INNER JOIN categories c
          ON c.cat_id = p.cat_id
         AND c.rest_id = p.rest_id
         AND c.is_active = true
        WHERE p.is_active = true
          AND p.cat_id IS NOT NULL
        GROUP BY p.rest_id
      ),
      offer_counts AS (
        SELECT
          o.rest_id,
          COUNT(*)::int AS active_offers_count
        FROM offers o
        WHERE o.is_active = true
          AND o.starts_at <= $1::timestamptz
          AND o.expires_at > $1::timestamptz
        GROUP BY o.rest_id
      ),
      eligible AS (
        SELECT
          r.rest_id,
          r.rest_title,
          r.rest_description,
          r.rest_image_url_mobile,
          r.rest_address,
          r.longitude,
          r.latitude,
          r.opens_at,
          r.closes_at,
          r.created_at,
          ${openExpr} AS is_open,
          COALESCE(pc.active_products_count, 0)::int AS active_products_count,
          COALESCE(oc.active_offers_count, 0)::int AS active_offers_count,
          (
            COALESCE(pc.active_products_count, 0) > 0
            OR COALESCE(oc.active_offers_count, 0) > 0
          ) AS has_menu,
          COALESCE(os.orders_30d, 0)::int AS orders_30d,
          COALESCE(os.orders_7d, 0)::int AS orders_7d,
          COALESCE(os.decided_30d, 0)::int AS decided_30d,
          COALESCE(os.repeat_customers_30d, 0)::int AS repeat_customers_30d,
          GREATEST(
            0::double precision,
            EXTRACT(EPOCH FROM ($1::timestamptz - r.created_at)) / 3600.0
          ) AS age_hours
        FROM restaurant_profiles r
        INNER JOIN users u
          ON u.user_id = r.user_id
         AND u.role = 'Restaurant'
         AND u.is_active = true
         AND u.deleted_at IS NULL
         AND u.email_verified_at IS NOT NULL
        LEFT JOIN order_stats os ON os.rest_id = r.rest_id
        LEFT JOIN product_counts pc ON pc.rest_id = r.rest_id
        LEFT JOIN offer_counts oc ON oc.rest_id = r.rest_id
        WHERE r.activation_status = 'Active'
          AND r.is_active = true
          ${openOnly ? `AND ${openExpr}` : ''}
      ),
      scored AS (
        SELECT
          e.*,
          (
            LEAST(
              40.0::double precision,
              LN(1.0 + (e.orders_30d + e.orders_7d)::double precision) * 11.0
            )
            + 20.0::double precision * (
                (e.orders_30d::double precision + 4.25)
                / (e.decided_30d::double precision + 5.0)
              )
            + LEAST(
                10.0::double precision,
                LN(1.0 + e.repeat_customers_30d::double precision) * 4.5
              )
            + CASE WHEN e.active_offers_count > 0 THEN 8.0 ELSE 0.0 END
            + CASE
                WHEN e.rest_image_url_mobile IS NOT NULL
                 AND BTRIM(e.rest_image_url_mobile) <> ''
                  THEN 4.0
                ELSE 0.0
              END
            + CASE WHEN e.active_products_count >= 5 THEN 3.0 ELSE 0.0 END
            + CASE
                WHEN e.has_menu AND e.age_hours <= 336.0
                  THEN 15.0 * (1.0 - e.age_hours / 336.0)
                ELSE 0.0
              END
          ) AS rank_score,
          COUNT(*) OVER()::int AS total_matches
        FROM eligible e
      )
      SELECT
        rest_id::text AS rest_id,
        rest_title,
        rest_description,
        rest_image_url_mobile,
        rest_address,
        longitude::text AS longitude,
        latitude::text AS latitude,
        opens_at::text AS opens_at,
        closes_at::text AS closes_at,
        created_at,
        is_open,
        has_menu,
        active_offers_count,
        rank_score,
        total_matches
      FROM scored
      ORDER BY
        is_open DESC,
        has_menu DESC,
        rank_score DESC,
        created_at DESC,
        rest_id DESC
      LIMIT $3
      OFFSET $4
    `;
  }

  private async queryScoredPool(): Promise<ScoredRestaurantPool> {
    const now = new Date();
    const cairoTime = cairoClockFormatter.format(now);
    const rows = (await this.dataSource.query(this.buildScoredSql(false), [
      now,
      cairoTime,
      SCORED_POOL_LIMIT,
      0,
    ])) as RawRestaurantFeedRow[];

    const totalMatches = rows.length ? Number(rows[0]!.total_matches) : 0;
    const entries: CachedRestaurantEntry[] = rows.map((row) => ({
      rest_id: row.rest_id,
      rest_id_big: BigInt(row.rest_id),
      rest_title: row.rest_title,
      rest_description: row.rest_description ?? null,
      rest_image_url_mobile: row.rest_image_url_mobile ?? null,
      rest_address: row.rest_address,
      longitude: Number(row.longitude).toFixed(7),
      latitude: Number(row.latitude).toFixed(7),
      opens_at: row.opens_at,
      closes_at: row.closes_at,
      created_at_ms: row.created_at ? new Date(row.created_at).getTime() : 0,
      has_menu: Boolean(row.has_menu ?? true),
      active_offers_count: Number(row.active_offers_count),
      rank_score: Number(row.rank_score ?? 0),
    }));

    return {
      entries,
      totalMatches,
      truncated: totalMatches > entries.length,
    };
  }

  private async queryDirectSlice(options: {
    skip: number;
    take: number;
    openOnly: boolean;
  }): Promise<{ items: PublicRestaurantResponse[]; total: number }> {
    const now = new Date();
    const cairoTime = cairoClockFormatter.format(now);
    const rows = (await this.dataSource.query(
      this.buildScoredSql(options.openOnly),
      [now, cairoTime, options.take, options.skip],
    )) as RawRestaurantFeedRow[];

    let total = rows.length ? Number(rows[0]!.total_matches) : 0;

    if (rows.length === 0 && options.skip > 0) {
      const countSql = `
        SELECT COUNT(*)::int AS total
        FROM restaurant_profiles r
        INNER JOIN users u
          ON u.user_id = r.user_id
         AND u.role = 'Restaurant'
         AND u.is_active = true
         AND u.deleted_at IS NULL
         AND u.email_verified_at IS NOT NULL
        WHERE r.activation_status = 'Active'
          AND r.is_active = true
          ${options.openOnly ? `AND ${isOpenSql('$1')}` : ''}
      `;
      const [countRow] = (await this.dataSource.query(
        countSql,
        options.openOnly ? [cairoTime] : [],
      )) as Array<{ total: number | string }>;
      total = Number(countRow?.total ?? 0);
    }

    return {
      total,
      items: rows.map((row) => ({
        rest_id: row.rest_id,
        rest_title: row.rest_title,
        rest_description: row.rest_description ?? null,
        rest_image_url_mobile: row.rest_image_url_mobile ?? null,
        rest_address: row.rest_address,
        longitude: Number(row.longitude).toFixed(7),
        latitude: Number(row.latitude).toFixed(7),
        opens_at: row.opens_at,
        closes_at: row.closes_at,
        is_open: Boolean(row.is_open),
        active_offers_count: Number(row.active_offers_count),
      })),
    };
  }
}
