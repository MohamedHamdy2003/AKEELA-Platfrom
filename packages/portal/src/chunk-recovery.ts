import { lazy, type ComponentType, type LazyExoticComponent } from 'react';

const RELOAD_STORAGE_KEY = 'akeela:chunk-reload-at';
const RELOAD_COOLDOWN_MS = 15_000;

const CHUNK_ERROR_PATTERNS = [
  /failed to fetch dynamically imported module/i,
  /importing a module script failed/i,
  /error loading dynamically imported module/i,
  /unable to preload css/i,
  /loading chunk [\w-]+ failed/i,
  /chunkloaderror/i,
];

export function isChunkLoadError(error: unknown): boolean {
  if (!error) return false;
  const name =
    error instanceof Error
      ? error.name
      : typeof (error as { name?: unknown }).name === 'string'
        ? String((error as { name: string }).name)
        : '';
  const message =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : typeof (error as { message?: unknown }).message === 'string'
          ? String((error as { message: string }).message)
          : '';
  const combined = `${name} ${message}`;
  return CHUNK_ERROR_PATTERNS.some((pattern) => pattern.test(combined));
}

export interface ReloadGuardDeps {
  now?: () => number;
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null;
  reload?: () => void;
}

/**
 * Reloads the page at most once per cooldown window when a stale hashed JS/CSS
 * chunk fails to load (e.g. after a new deployment while a tab was left open).
 * Preserves the current URL and tab-scoped sessionStorage authentication.
 */
export function reloadOnceForChunkError(deps: ReloadGuardDeps = {}): boolean {
  const now = deps.now ? deps.now() : Date.now();
  const storage =
    deps.storage !== undefined
      ? deps.storage
      : typeof window !== 'undefined'
        ? window.sessionStorage
        : null;
  const reload =
    deps.reload ??
    (typeof window !== 'undefined'
      ? () => window.location.reload()
      : undefined);

  if (!reload) return false;

  try {
    const raw = storage?.getItem(RELOAD_STORAGE_KEY);
    const lastReloadAt = raw ? Number(raw) : 0;
    if (
      Number.isFinite(lastReloadAt) &&
      lastReloadAt > 0 &&
      now - lastReloadAt < RELOAD_COOLDOWN_MS
    ) {
      return false;
    }
    storage?.setItem(RELOAD_STORAGE_KEY, String(now));
  } catch {
    // If sessionStorage is unavailable, avoid risking an unbounded reload loop.
    return false;
  }

  reload();
  return true;
}

let preloadListenerInstalled = false;

/**
 * Installs Vite's `vite:preloadError` recovery hook once per browser window so
 * dynamic import / CSS preload failures caused by a fresh deployment trigger
 * a clean single reload instead of leaving routes stuck.
 */
export function installChunkErrorRecovery(): void {
  if (preloadListenerInstalled || typeof window === 'undefined') return;
  preloadListenerInstalled = true;
  window.addEventListener('vite:preloadError', (event) => {
    event.preventDefault();
    reloadOnceForChunkError();
  });
}

export async function importWithRetry<T>(
  importer: () => Promise<T>,
  options: {
    retries?: number;
    baseDelayMs?: number;
    reloadOnChunkError?: boolean;
    reloadDeps?: ReloadGuardDeps;
  } = {},
): Promise<T> {
  const retries = Math.max(0, options.retries ?? 2);
  const baseDelayMs = Math.max(0, options.baseDelayMs ?? 300);
  const reloadOnChunkError = options.reloadOnChunkError ?? true;

  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      return await importer();
    } catch (error) {
      lastError = error;
      if (attempt < retries) {
        const delay = baseDelayMs * (attempt + 1);
        if (delay > 0) {
          await new Promise((resolve) => setTimeout(resolve, delay));
        }
        continue;
      }
    }
  }

  if (
    reloadOnChunkError &&
    isChunkLoadError(lastError) &&
    reloadOnceForChunkError(options.reloadDeps)
  ) {
    // Keep Suspense loading while the browser executes the reload so
    // ErrorBoundary does not flash an error screen before navigation completes.
    return new Promise<T>(() => {});
  }

  throw lastError;
}

/**
 * Drop-in replacement for `React.lazy()` that retries transient network blips
 * before triggering a single guarded page reload on stale deployment chunks.
 */
// Match React.lazy's exact generic constraint so component props (including
// optional/defaulted props and zero-arg components) infer without loss.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function lazyWithRetry<T extends ComponentType<any>>(
  importer: () => Promise<{ default: T }>,
  options?: { retries?: number; baseDelayMs?: number },
): LazyExoticComponent<T> {
  return lazy(() => importWithRetry(importer, options));
}

/**
 * Fire-and-forget module prefetcher that swallows errors silently so hovering
 * or idle prefetching during a brief network drop never causes unhandled
 * promise rejections.
 */
export function prefetchModule(loader: () => Promise<unknown>): void {
  void loader().catch(() => undefined);
}
