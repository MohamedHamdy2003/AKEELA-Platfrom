import type { DataSource } from 'typeorm';
import { cairoDateString, cairoDayStartUtc } from '../../common/time';
import type { AnalyticsRange } from './orders.dto';

export interface AnalyticsWindow {
  todayIso: string;
  startIso: string | null;
  endIso?: string | null;
  since: Date | null;
  until?: Date | null;
  prevSince: Date | null;
  days: number | null;
}

export function cairoDateIso(now = new Date()): string {
  return cairoDateString(now);
}

export function addDaysIso(isoDate: string, deltaDays: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1, d! + deltaDays));
  return dt.toISOString().slice(0, 10);
}

/**
 * Resolve an inclusive custom Africa/Cairo date range [dateFrom..dateTo] in pure JS (0 DB roundtrips).
 */
export function resolveCustomCairoWindow(
  _db: DataSource,
  dateFrom: string,
  dateTo: string,
): Promise<AnalyticsWindow> {
  const todayIso = cairoDateIso();
  const fromUtc = Date.parse(`${dateFrom}T00:00:00Z`);
  const toUtc = Date.parse(`${dateTo}T00:00:00Z`);
  const days = Math.round((toUtc - fromUtc) / 86_400_000) + 1;
  const endNextIso = addDaysIso(dateTo, 1);
  const prevStartIso = addDaysIso(dateFrom, -days);

  return Promise.resolve({
    todayIso,
    startIso: dateFrom,
    endIso: dateTo,
    since: cairoDayStartUtc(dateFrom),
    until: cairoDayStartUtc(endNextIso),
    prevSince: cairoDayStartUtc(prevStartIso),
    days,
  });
}

/**
 * Resolve Cairo calendar window bounds in pure JS (0 DB roundtrips, DST-safe).
 */
export function resolveCairoAnalyticsWindow(
  _db: DataSource,
  range: AnalyticsRange,
): Promise<AnalyticsWindow> {
  const todayIso = cairoDateIso();
  if (range === 'all') {
    return Promise.resolve({
      todayIso,
      startIso: null,
      since: null,
      prevSince: null,
      days: null,
    });
  }

  const days =
    range === 'today' ? 1 : range === '7d' ? 7 : range === '30d' ? 30 : 90;
  const startIso = addDaysIso(todayIso, -(days - 1));
  const tomorrowIso = addDaysIso(todayIso, 1);
  const prevStartIso = addDaysIso(todayIso, -(days * 2 - 1));

  return Promise.resolve({
    todayIso,
    startIso,
    since: cairoDayStartUtc(startIso),
    until: cairoDayStartUtc(tomorrowIso),
    prevSince: cairoDayStartUtc(prevStartIso),
    days,
  });
}

/**
 * Short-TTL in-memory cache with in-flight request coalescing for heavy analytics overviews.
 * Automatically bypassed in NODE_ENV=test so integration tests observe immediate writes.
 */
export class AnalyticsCache {
  private readonly entries = new Map<
    string,
    { expiresAt: number; value: unknown }
  >();
  private readonly inflight = new Map<string, Promise<unknown>>();

  constructor(
    private readonly ttlMs = 45_000,
    private readonly maxEntries = 500,
  ) {}

  async getOrLoad<T>(key: string, loader: () => Promise<T>): Promise<T> {
    if (process.env.NODE_ENV === 'test') {
      return loader();
    }

    const now = Date.now();
    const cached = this.entries.get(key);
    if (cached && cached.expiresAt > now) {
      return cached.value as T;
    }
    if (cached) {
      this.entries.delete(key);
    }

    const pending = this.inflight.get(key);
    if (pending) {
      return pending as Promise<T>;
    }

    const promise = loader()
      .then((value) => {
        if (this.entries.size >= this.maxEntries) {
          for (const [entryKey, entry] of this.entries) {
            if (entry.expiresAt <= Date.now()) this.entries.delete(entryKey);
          }
          if (this.entries.size >= this.maxEntries) {
            const oldest = this.entries.keys().next().value;
            if (oldest !== undefined) this.entries.delete(oldest);
          }
        }
        this.entries.set(key, { expiresAt: Date.now() + this.ttlMs, value });
        return value;
      })
      .finally(() => {
        this.inflight.delete(key);
      });

    this.inflight.set(key, promise);
    return promise;
  }
}
