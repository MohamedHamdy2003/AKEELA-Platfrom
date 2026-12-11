import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { Environment } from '../../config/environment';
import { PublicRestaurantResponse } from './catalog.dto';

const FEED_CACHE_TTL_MS = 20_000;
const FEED_CACHE_MAX_ENTRIES = 100;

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
  is_open: boolean;
  active_offers_count: number | string;
  total_matches: number | string;
}

function isOpenSql(cairoParam: string): string {
  return `(CASE WHEN r.opens_at < r.closes_at THEN (${cairoParam}::time >= r.opens_at AND ${cairoParam}::time < r.closes_at) ELSE (${cairoParam}::time >= r.opens_at OR ${cairoParam}::time < r.closes_at) END)`;
}

/**
 * Serves the Home Page restaurants list ranked by a composite score:
 * - Hard priority: open now (Africa/Cairo) first, then restaurants with an active sellable menu.
 * - Composite score (0..100):
 *   1) Recent demand & 7-day momentum (up to 40 pts, log-dampened)
 *   2) Fulfillment reliability with Bayesian smoothing (up to 20 pts; penalizes Rejected/Failed, not customer Cancelled)
 *   3) Repeat-customer loyalty over last 30 days (up to 10 pts)
 *   4) Active offers & card readiness: active offer (+8), restaurant image (+4), >= 5 active products (+3) (up to 15 pts)
 *   5) Cold-start discovery boost for first 14 days when menu is non-empty (up to 15 pts)
 *
 * Also computes active_offers_count server-side from currently active in-window offers.
 */
@Injectable()
export class RestaurantsFeedService {
  private readonly cache = new Map<
    string,
    {
      expiresAt: number;
      value: { items: PublicRestaurantResponse[]; total: number };
    }
  >();
  private readonly inflight = new Map<
    string,
    Promise<{ items: PublicRestaurantResponse[]; total: number }>
  >();

  constructor(
    private readonly dataSource: DataSource,
    private readonly config: ConfigService<Environment, true>,
  ) {}

  invalidate(): void {
    this.cache.clear();
  }

  async listPublicRestaurantsFeed(options: {
    skip: number;
    take: number;
    openOnly?: boolean;
  }): Promise<{ items: PublicRestaurantResponse[]; total: number }> {
    const openOnly = options.openOnly ?? false;
    if (
      this.config.get('NODE_ENV', { infer: true }) === 'test' ||
      options.skip > 200 ||
      options.take > 50
    ) {
      return this.queryFeed({
        skip: options.skip,
        take: options.take,
        openOnly,
      });
    }

    const cacheKey = `${options.skip}:${options.take}:${openOnly ? '1' : '0'}`;
    const nowMs = Date.now();
    const hit = this.cache.get(cacheKey);
    if (hit && hit.expiresAt > nowMs) return hit.value;
    if (hit) this.cache.delete(cacheKey);

    const pending = this.inflight.get(cacheKey);
    if (pending) return pending;

    const promise = this.queryFeed({
      skip: options.skip,
      take: options.take,
      openOnly,
    })
      .then((value) => {
        if (this.cache.size >= FEED_CACHE_MAX_ENTRIES) {
          const ts = Date.now();
          for (const [k, entry] of this.cache) {
            if (entry.expiresAt <= ts) this.cache.delete(k);
          }
          if (this.cache.size >= FEED_CACHE_MAX_ENTRIES) {
            const oldest = this.cache.keys().next().value;
            if (oldest !== undefined) this.cache.delete(oldest);
          }
        }
        this.cache.set(cacheKey, {
          expiresAt: Date.now() + FEED_CACHE_TTL_MS,
          value,
        });
        return value;
      })
      .finally(() => {
        this.inflight.delete(cacheKey);
      });

    this.inflight.set(cacheKey, promise);
    return promise;
  }

  private async queryFeed(options: {
    skip: number;
    take: number;
    openOnly: boolean;
  }): Promise<{ items: PublicRestaurantResponse[]; total: number }> {
    const now = new Date();
    const cairoTime = cairoClockFormatter.format(now);
    const openOnly = options.openOnly;
    const openExpr = isOpenSql('$2');

    const sql = `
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
        is_open,
        active_offers_count,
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

    const rows = (await this.dataSource.query(sql, [
      now,
      cairoTime,
      options.take,
      options.skip,
    ])) as RawRestaurantFeedRow[];

    let total = rows.length ? Number(rows[0]!.total_matches) : 0;

    if (rows.length === 0 && options.skip > 0) {
      const countSql = `
        SELECT COUNT(*)::int AS total
        FROM restaurant_profiles r
        INNER JOIN users u
          ON u.user_id = r.user_id
         AND u.role = 'Restaurant'
         AND u.is_active = true
         AND u.email_verified_at IS NOT NULL
        WHERE r.activation_status = 'Active'
          AND r.is_active = true
          ${openOnly ? `AND ${isOpenSql('$1')}` : ''}
      `;
      const [countRow] = (await this.dataSource.query(
        countSql,
        openOnly ? [cairoTime] : [],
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
