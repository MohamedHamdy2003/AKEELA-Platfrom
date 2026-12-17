import { randomBytes } from 'node:crypto';

const UNIT_MIN = 1e-7;
const UNIT_MAX = 1 - 1e-7;
const DEFAULT_CLIENT_SEED_TTL_MS = 10 * 60 * 1000;
const DEFAULT_MAX_CLIENT_SEEDS = 10_000;

/**
 * Fast, stateless 32-bit FNV-1a + Murmur3 finalizer mixing `(seed, itemId)`
 * into a uniform floating-point number strictly inside `(1e-7, 1 - 1e-7)`.
 *
 * Keying randomness by `(seed, stableItemId)` rather than array index ensures
 * every item keeps the exact same Gumbel draw across page 1 -> page 2 even if
 * another item opens, closes, or enters the pool mid-scroll.
 */
export function hashToUnitOpen(seed: number, itemId: string): number {
  let h = (2166136261 ^ (seed >>> 0)) >>> 0;
  for (let i = 0; i < itemId.length; i += 1) {
    h ^= itemId.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  // MurmurHash3 fmix32 avalanche
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b) >>> 0;
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35) >>> 0;
  h ^= h >>> 16;
  const u = ((h >>> 0) + 0.5) / 4294967296;
  if (u < UNIT_MIN) return UNIT_MIN;
  if (u > UNIT_MAX) return UNIT_MAX;
  return u;
}

/**
 * Gumbel-Max / Plackett-Luce perturbed score:
 *
 *   perturbed_i = (score_i / temperature) - ln(-ln(u_i))
 *
 * Sorting descending by `perturbed_i` is mathematically equivalent to
 * Efraimidis-Spirakis weighted sampling without replacement with weights
 * `w_i = exp(score_i / temperature)`:
 *   P(item i ranks #1) = exp(score_i / T) / sum_j exp(score_j / T)
 *
 * - Higher `score` strictly increases probability of ranking near the top.
 * - `temperature` controls exploration vs exploitation (higher = more variety).
 * - Runs in O(N log N) pure RAM (~0.1ms for 500 items), zero SQL overhead.
 */
export function gumbelPerturbedScore(
  score: number,
  temperature: number,
  seed: number,
  itemId: string,
): number {
  const safeTemp = temperature > 0 ? temperature : 1;
  const u = hashToUnitOpen(seed, itemId);
  const gumbel = -Math.log(-Math.log(u));
  return score / safeTemp + gumbel;
}

/**
 * Generates a fresh non-zero uint32 seed guaranteed to differ from `previous`.
 */
export function nextDistinctSeed(previous?: number): number {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const candidate = randomBytes(4).readUInt32BE(0) || 1;
    if (candidate !== previous) return candidate;
  }
  return ((previous ?? 0) + 0x9e3779b9) >>> 0 || 1;
}

function fastStringFingerprint(input: string): string {
  let h1 = 0xdeadbeef ^ input.length;
  let h2 = 0x41c6ce57 ^ input.length;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 =
    Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^
    Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 =
    Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^
    Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (
    (h1 >>> 0).toString(16).padStart(8, '0') +
    (h2 >>> 0).toString(16).padStart(8, '0')
  );
}

function extractJwtSubUnsafe(authHeader: string): string | null {
  if (!authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  const firstDot = token.indexOf('.');
  if (firstDot <= 0) return null;
  const secondDot = token.indexOf('.', firstDot + 1);
  if (secondDot <= firstDot + 1) return null;
  try {
    const payloadJson = Buffer.from(
      token.slice(firstDot + 1, secondDot),
      'base64url',
    ).toString('utf8');
    const parsed = JSON.parse(payloadJson) as { sub?: unknown };
    return typeof parsed.sub === 'string' && parsed.sub.length > 0
      ? parsed.sub
      : null;
  } catch {
    return null;
  }
}

/**
 * Produces an ephemeral, non-PII client bucket key for feed pagination pinning.
 * Never used for authentication/authorization — strictly for keeping page 1 ->
 * page 2 consistent during scroll when the client does not pass an explicit seed.
 */
export function resolveClientFeedKey(req?: {
  ip?: string;
  headers?: Record<string, string | string[] | undefined>;
}): string | undefined {
  if (!req) return undefined;
  const rawAuth = req.headers?.authorization;
  const auth = Array.isArray(rawAuth) ? rawAuth[0] : rawAuth;
  if (typeof auth === 'string') {
    const sub = extractJwtSubUnsafe(auth);
    if (sub) return `u:${fastStringFingerprint(sub)}`;
  }
  const ip = req.ip ?? '';
  const rawUa = req.headers?.['user-agent'];
  const ua = Array.isArray(rawUa) ? (rawUa[0] ?? '') : (rawUa ?? '');
  if (!ip && !ua) return undefined;
  return `g:${fastStringFingerprint(`${ip}|${ua}`)}`;
}

/**
 * Bounded LRU store pinning each client's most recent page-1 refresh seed so
 * scrolling to page 2, 3, ... slices the exact same weighted permutation with
 * zero duplicate or skipped items, while every pull-to-refresh (skip === 0)
 * immediately rotates to a fresh probabilistic order.
 */
export class ClientFeedSeedStore {
  private readonly seeds = new Map<
    string,
    { seed: number; expiresAt: number }
  >();
  private readonly ttlMs: number;
  private readonly maxClients: number;

  constructor(
    maxClients = DEFAULT_MAX_CLIENT_SEEDS,
    ttlMs = DEFAULT_CLIENT_SEED_TTL_MS,
  ) {
    this.maxClients = Math.max(16, maxClients);
    this.ttlMs = Math.max(1000, ttlMs);
  }

  resolveSeed(
    clientKey: string | undefined,
    skip: number,
    explicitSeed?: number,
  ): number {
    if (explicitSeed !== undefined) {
      return explicitSeed >>> 0 || 1;
    }

    const now = Date.now();
    if (!clientKey) {
      // Anonymous caller with no client info: fresh seed on page 1, time-windowed on deeper pages.
      return skip === 0
        ? nextDistinctSeed()
        : (Math.floor(now / this.ttlMs) * 2654435761) >>> 0 || 1;
    }

    const existing = this.seeds.get(clientKey);
    if (skip > 0 && existing && existing.expiresAt > now) {
      this.seeds.delete(clientKey);
      this.seeds.set(clientKey, {
        seed: existing.seed,
        expiresAt: now + this.ttlMs,
      });
      return existing.seed;
    }

    const freshSeed =
      skip === 0
        ? nextDistinctSeed(existing?.seed)
        : (Math.floor(now / this.ttlMs) * 2654435761) >>> 0 || 1;

    this.seeds.delete(clientKey);
    if (this.seeds.size >= this.maxClients) {
      for (const [k, entry] of this.seeds) {
        if (entry.expiresAt <= now) {
          this.seeds.delete(k);
        }
      }
      while (this.seeds.size >= this.maxClients) {
        const oldest = this.seeds.keys().next().value;
        if (oldest === undefined) break;
        this.seeds.delete(oldest);
      }
    }
    this.seeds.set(clientKey, {
      seed: freshSeed,
      expiresAt: now + this.ttlMs,
    });
    return freshSeed;
  }

  clear(): void {
    this.seeds.clear();
  }
}
