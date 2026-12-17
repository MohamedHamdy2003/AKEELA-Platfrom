import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { SwrCache } from '../../common/cache/swr-cache';
import {
  ClientFeedSeedStore,
  gumbelPerturbedScore,
} from '../../common/ranking/probabilistic-ranker';
import { Environment } from '../../config/environment';
import { PublicOfferFeedItemResponse } from './offers-feed.dto';

const FEED_FRESH_TTL_MS = 30_000;
const FEED_STALE_TTL_MS = 90_000;
const SCORED_POOL_LIMIT = 1500;
const POOL_CACHE_KEY = 'offers:scored-pool:v1';

/**
 * Gumbel-Max temperature controlling exploration vs exploitation on Home offers.
 * Preserves strong score dominance while rotating spotlight offers on pull-to-refresh.
 */
export const OFFER_RANK_TEMPERATURE = 14;

const cairoClockFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Africa/Cairo',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

interface RawOfferFeedRow {
  offer_id: string;
  rest_id: string;
  offer_title: string;
  offer_description: string | null;
  initial_price: string;
  real_price: string;
  offer_image_url: string | null;
  starts_at: Date | string;
  expires_at: Date | string;
  rest_title: string;
  rest_image_url_mobile: string | null;
  opens_at: string;
  closes_at: string;
  is_open: boolean;
  discount_percentage: number | string;
  orders_count: number | string;
  rank_score: number | string;
  total_matches: number | string;
}

interface CachedOfferEntry {
  offer_id: string;
  offer_id_big: bigint;
  rest_id: string;
  offer_title: string;
  offer_description: string | null;
  initial_price: string;
  real_price: string;
  offer_image_url: string | null;
  starts_at_iso: string;
  expires_at_iso: string;
  starts_at_ms: number;
  expires_at_ms: number;
  rest_title: string;
  rest_image_url_mobile: string | null;
  opens_at: string;
  closes_at: string;
  discount_percentage: number;
  orders_count: number;
  rank_score: number;
}

interface ScoredOfferPool {
  entries: CachedOfferEntry[];
  totalMatches: number;
  truncated: boolean;
}

function toIso(value: Date | string): string {
  return value instanceof Date
    ? value.toISOString()
    : new Date(value).toISOString();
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

interface RankedOfferCandidate {
  entry: CachedOfferEntry;
  isOpen: boolean;
  sortKey: number;
  restSlot: number;
}

function rankDiversityGroup(
  entries: CachedOfferEntry[],
  isOpen: boolean,
  seed: number | null,
): RankedOfferCandidate[] {
  if (entries.length === 0) return [];

  // 1) Group by restaurant and rank each restaurant's offers (weighted by rank_score)
  //    to assign round-robin diversity slots (slot 1 = best/sampled offer per restaurant).
  const byRestaurant = new Map<
    string,
    Array<{ entry: CachedOfferEntry; sortKey: number }>
  >();

  for (const entry of entries) {
    const sortKey =
      seed !== null
        ? gumbelPerturbedScore(
            entry.rank_score,
            OFFER_RANK_TEMPERATURE,
            seed,
            entry.offer_id,
          )
        : entry.rank_score;
    const bucket = byRestaurant.get(entry.rest_id);
    if (bucket) {
      bucket.push({ entry, sortKey });
    } else {
      byRestaurant.set(entry.rest_id, [{ entry, sortKey }]);
    }
  }

  const slotted: RankedOfferCandidate[] = [];
  for (const bucket of byRestaurant.values()) {
    bucket.sort((a, b) => {
      if (a.sortKey !== b.sortKey) return b.sortKey - a.sortKey;
      if (a.entry.rank_score !== b.entry.rank_score)
        return b.entry.rank_score - a.entry.rank_score;
      if (a.entry.starts_at_ms !== b.entry.starts_at_ms)
        return b.entry.starts_at_ms - a.entry.starts_at_ms;
      return compareBigIntDesc(a.entry.offer_id_big, b.entry.offer_id_big);
    });
    for (let i = 0; i < bucket.length; i += 1) {
      const item = bucket[i]!;
      slotted.push({
        entry: item.entry,
        isOpen,
        sortKey: item.sortKey,
        restSlot: i + 1,
      });
    }
  }

  // 2) Order across restaurants: round-robin slot first (strict diversity),
  //    then probabilistic/composite score descending.
  slotted.sort((a, b) => {
    if (a.restSlot !== b.restSlot) return a.restSlot - b.restSlot;
    if (a.sortKey !== b.sortKey) return b.sortKey - a.sortKey;
    if (a.entry.rank_score !== b.entry.rank_score)
      return b.entry.rank_score - a.entry.rank_score;
    if (a.entry.starts_at_ms !== b.entry.starts_at_ms)
      return b.entry.starts_at_ms - a.entry.starts_at_ms;
    return compareBigIntDesc(a.entry.offer_id_big, b.entry.offer_id_big);
  });

  return slotted;
}

/**
 * Serves the global Home Page offers feed using:
 * 1. A single SWR-cached scored pool (30s fresh / 90s stale + request coalescing,
 *    zero SQL `ORDER BY RANDOM()`), serving all pages & `open_only` filters from 1 query.
 * 2. Live expiry filtering (`starts_at <= now < expires_at`) and live Cairo `is_open`
 *    evaluation on every read so expired offers never leak from cache.
 * 3. Hard open-restaurant priority + per-restaurant round-robin diversity (`restSlot`).
 * 4. Temperature-scaled Gumbel-Max (Plackett-Luce weighted sampling without replacement)
 *    with per-client seed pinning so every pull-to-refresh rotates discovery while
 *    pagination (page 1 -> page 2 -> ...) stays strictly duplicate-free.
 */
@Injectable()
export class OffersFeedService {
  private readonly poolCache = new SwrCache<ScoredOfferPool>({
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

  async listPublicOffersFeed(options: {
    skip: number;
    take: number;
    openOnly?: boolean;
    clientKey?: string;
    seed?: number;
    deterministic?: boolean;
  }): Promise<{ items: PublicOfferFeedItemResponse[]; total: number }> {
    const openOnly = options.openOnly ?? false;
    const isTest = this.config.get('NODE_ENV', { infer: true }) === 'test';

    const pool = await this.poolCache.getOrLoad(
      POOL_CACHE_KEY,
      () => this.queryScoredPool(),
      { enabled: !isTest },
    );

    if (pool.truncated && options.skip + options.take > pool.entries.length) {
      return this.queryDirectSlice({
        skip: options.skip,
        take: options.take,
        openOnly,
      });
    }

    const now = new Date();
    const nowMs = now.getTime();
    const cairoTime = cairoClockFormatter.format(now);
    const useProbabilistic =
      options.seed !== undefined || (!isTest && options.deterministic !== true);
    const seed = useProbabilistic
      ? this.seedStore.resolveSeed(
          options.clientKey,
          options.skip,
          options.seed,
        )
      : null;

    const openEntries: CachedOfferEntry[] = [];
    const closedEntries: CachedOfferEntry[] = [];

    for (const entry of pool.entries) {
      if (entry.starts_at_ms > nowMs || entry.expires_at_ms <= nowMs) {
        continue;
      }
      const isOpen = isOpenAtCairoTime(
        entry.opens_at,
        entry.closes_at,
        cairoTime,
      );
      if (isOpen) {
        openEntries.push(entry);
      } else if (!openOnly) {
        closedEntries.push(entry);
      }
    }

    const ranked = [
      ...rankDiversityGroup(openEntries, true, seed),
      ...rankDiversityGroup(closedEntries, false, seed),
    ];

    const total =
      pool.truncated && !openOnly ? pool.totalMatches : ranked.length;
    const sliced = ranked.slice(options.skip, options.skip + options.take);

    return {
      total,
      items: sliced.map(({ entry, isOpen }) => ({
        offer_id: entry.offer_id,
        rest_id: entry.rest_id,
        offer_title: entry.offer_title,
        offer_description: entry.offer_description,
        initial_price: entry.initial_price,
        real_price: entry.real_price,
        offer_image_url: entry.offer_image_url,
        starts_at: entry.starts_at_iso,
        expires_at: entry.expires_at_iso,
        rest_title: entry.rest_title,
        rest_image_url_mobile: entry.rest_image_url_mobile,
        is_open: isOpen,
        discount_percentage: entry.discount_percentage,
        orders_count: entry.orders_count,
      })),
    };
  }

  private buildScoredSql(openOnly: boolean): string {
    const openExpr = isOpenSql('$2');
    return `
      WITH offer_demand AS (
        SELECT
          oi.offer_id,
          COALESCE(SUM(oi.quantity), 0)::bigint AS orders_30d,
          COALESCE(
            SUM(
              CASE
                WHEN ord.created_at >= ($1::timestamptz - INTERVAL '7 days')
                  THEN oi.quantity
                ELSE 0
              END
            ),
            0
          )::bigint AS orders_7d
        FROM order_items oi
        INNER JOIN orders ord
          ON ord.order_id = oi.order_id
         AND ord.rest_id = oi.rest_id
        WHERE oi.offer_id IS NOT NULL
          AND ord.created_at >= ($1::timestamptz - INTERVAL '30 days')
          AND ord.status IN ('Accepted', 'Picked_Up', 'Delivered')
        GROUP BY oi.offer_id
      ),
      eligible AS (
        SELECT
          o.offer_id,
          o.rest_id,
          o.offer_title,
          o.offer_description,
          o.initial_price,
          o.real_price,
          o.offer_image_url,
          o.starts_at,
          o.expires_at,
          o.created_at,
          r.rest_title,
          r.rest_image_url_mobile,
          r.opens_at,
          r.closes_at,
          ${openExpr} AS is_open,
          COALESCE(d.orders_30d, 0)::bigint AS orders_count,
          COALESCE(d.orders_7d, 0)::bigint AS orders_7d,
          CASE
            WHEN o.initial_price > 0
              THEN GREATEST(0::numeric, (o.initial_price - o.real_price) / o.initial_price)
            ELSE 0::numeric
          END AS discount_ratio,
          GREATEST(
            0::double precision,
            EXTRACT(EPOCH FROM ($1::timestamptz - GREATEST(o.starts_at, o.created_at))) / 3600.0
          ) AS age_hours,
          GREATEST(
            0::double precision,
            EXTRACT(EPOCH FROM (o.expires_at - $1::timestamptz)) / 3600.0
          ) AS remaining_hours
        FROM offers o
        INNER JOIN restaurant_profiles r
          ON r.rest_id = o.rest_id
         AND r.activation_status = 'Active'
         AND r.is_active = true
        INNER JOIN users u
          ON u.user_id = r.user_id
         AND u.role = 'Restaurant'
         AND u.is_active = true
         AND u.deleted_at IS NULL
         AND u.email_verified_at IS NOT NULL
        LEFT JOIN offer_demand d
          ON d.offer_id = o.offer_id
        WHERE o.is_active = true
          AND o.starts_at <= $1::timestamptz
          AND o.expires_at > $1::timestamptz
          ${openOnly ? `AND ${openExpr}` : ''}
      ),
      scored AS (
        SELECT
          e.*,
          ROUND(e.discount_ratio * 100)::int AS discount_percentage,
          (
            LEAST(45.0::double precision, LN(1.0 + (e.orders_count + e.orders_7d)::double precision) * 12.0)
            + LEAST(25.0::double precision, e.discount_ratio::double precision * 50.0)
            + CASE
                WHEN e.age_hours <= 168.0
                  THEN 15.0 * (1.0 - e.age_hours / 168.0)
                ELSE 0.0
              END
            + CASE
                WHEN e.remaining_hours <= 48.0
                  THEN 15.0 * (1.0 - e.remaining_hours / 48.0)
                ELSE 0.0
              END
          ) AS rank_score
        FROM eligible e
      ),
      diversified AS (
        SELECT
          s.*,
          ROW_NUMBER() OVER (
            PARTITION BY s.is_open, s.rest_id
            ORDER BY s.rank_score DESC, s.starts_at DESC, s.offer_id DESC
          ) AS rest_slot,
          COUNT(*) OVER()::int AS total_matches
        FROM scored s
      )
      SELECT
        offer_id::text AS offer_id,
        rest_id::text AS rest_id,
        offer_title,
        offer_description,
        initial_price::text AS initial_price,
        real_price::text AS real_price,
        offer_image_url,
        starts_at,
        expires_at,
        rest_title,
        rest_image_url_mobile,
        opens_at::text AS opens_at,
        closes_at::text AS closes_at,
        is_open,
        discount_percentage,
        orders_count,
        rank_score,
        total_matches
      FROM diversified
      ORDER BY
        is_open DESC,
        rest_slot ASC,
        rank_score DESC,
        starts_at DESC,
        offer_id DESC
      LIMIT $3
      OFFSET $4
    `;
  }

  private async queryScoredPool(): Promise<ScoredOfferPool> {
    const now = new Date();
    const cairoTime = cairoClockFormatter.format(now);
    const rows = (await this.dataSource.query(this.buildScoredSql(false), [
      now,
      cairoTime,
      SCORED_POOL_LIMIT,
      0,
    ])) as RawOfferFeedRow[];

    const totalMatches = rows.length ? Number(rows[0]!.total_matches) : 0;
    const entries: CachedOfferEntry[] = rows.map((row) => {
      const startsIso = toIso(row.starts_at);
      const expiresIso = toIso(row.expires_at);
      return {
        offer_id: row.offer_id,
        offer_id_big: BigInt(row.offer_id),
        rest_id: row.rest_id,
        offer_title: row.offer_title,
        offer_description: row.offer_description ?? null,
        initial_price: row.initial_price,
        real_price: row.real_price,
        offer_image_url: row.offer_image_url ?? null,
        starts_at_iso: startsIso,
        expires_at_iso: expiresIso,
        starts_at_ms: Date.parse(startsIso),
        expires_at_ms: Date.parse(expiresIso),
        rest_title: row.rest_title,
        rest_image_url_mobile: row.rest_image_url_mobile ?? null,
        opens_at: row.opens_at,
        closes_at: row.closes_at,
        discount_percentage: Number(row.discount_percentage),
        orders_count: Number(row.orders_count),
        rank_score: Number(row.rank_score ?? 0),
      };
    });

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
  }): Promise<{ items: PublicOfferFeedItemResponse[]; total: number }> {
    const now = new Date();
    const cairoTime = cairoClockFormatter.format(now);
    const rows = (await this.dataSource.query(
      this.buildScoredSql(options.openOnly),
      [now, cairoTime, options.take, options.skip],
    )) as RawOfferFeedRow[];

    let total = rows.length ? Number(rows[0]!.total_matches) : 0;

    if (rows.length === 0 && options.skip > 0) {
      const openExpr = isOpenSql('$2');
      const countSql = `
        SELECT COUNT(*)::int AS total
        FROM offers o
        INNER JOIN restaurant_profiles r
          ON r.rest_id = o.rest_id
         AND r.activation_status = 'Active'
         AND r.is_active = true
        INNER JOIN users u
          ON u.user_id = r.user_id
         AND u.role = 'Restaurant'
         AND u.is_active = true
         AND u.deleted_at IS NULL
         AND u.email_verified_at IS NOT NULL
        WHERE o.is_active = true
          AND o.starts_at <= $1::timestamptz
          AND o.expires_at > $1::timestamptz
          ${options.openOnly ? `AND ${openExpr}` : ''}
      `;
      const [countRow] = (await this.dataSource.query(
        countSql,
        options.openOnly ? [now, cairoTime] : [now],
      )) as Array<{ total: number | string }>;
      total = Number(countRow?.total ?? 0);
    }

    return {
      total,
      items: rows.map((row) => ({
        offer_id: row.offer_id,
        rest_id: row.rest_id,
        offer_title: row.offer_title,
        offer_description: row.offer_description ?? null,
        initial_price: row.initial_price,
        real_price: row.real_price,
        offer_image_url: row.offer_image_url ?? null,
        starts_at: toIso(row.starts_at),
        expires_at: toIso(row.expires_at),
        rest_title: row.rest_title,
        rest_image_url_mobile: row.rest_image_url_mobile ?? null,
        is_open: Boolean(row.is_open),
        discount_percentage: Number(row.discount_percentage),
        orders_count: Number(row.orders_count),
      })),
    };
  }
}
