import {
  decodeJwtExpiryMs,
  formatApiErrorMessage,
} from '@akeela/portal/error-messages';
import { browserSessionStore } from '@akeela/portal/session-store';
import type { SessionStore } from '@akeela/portal/session-store';
import type { Envelope, Tokens, User } from './models.ts';

export class ApiError extends Error {
  status: number;
  code: string;
  fields: Record<string, string[]>;
  retryAfter: number;
  constructor(
    status: number,
    code: string,
    message: string,
    fields: Record<string, string[]> = {},
    retryAfter = 0,
  ) {
    super(message);
    this.status = status;
    this.code = code;
    this.fields = fields;
    this.retryAfter = retryAfter;
  }
}
export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    return formatApiErrorMessage(error.code, error.message, error.retryAfter);
  }
  return error instanceof Error ? error.message : 'تعذّر إتمام العملية.';
}
export class ApiClient {
  private base: string;
  private transport: typeof fetch;
  private sessionStore: SessionStore | null;
  private tokens: Tokens | null = null;
  private generation = 0;
  private refreshing: Promise<void> | null = null;
  private restoring: Promise<User | null> | null = null;
  private readonly getCache = new Map<
    string,
    { data: Envelope<unknown>; fetchedAt: number }
  >();
  onSessionEnd?: () => void;
  onActivationDenied?: () => void;
  constructor(
    base: string,
    transport: typeof fetch = (...args) => fetch(...args),
    sessionStore: SessionStore | null = null,
  ) {
    this.base = base.replace(/\/$/, '');
    this.transport = transport;
    this.sessionStore = sessionStore;
    if (!/^\/(?!\/)/.test(base) && !/^https?:\/\//.test(base)) {
      throw new Error('عنوان API غير صالح.');
    }
  }
  setSession(tokens: Tokens) {
    this.generation++;
    this.tokens = tokens;
    this.getCache.clear();
    this.sessionStore?.write(tokens);
  }
  clearSession() {
    this.generation++;
    this.tokens = null;
    this.getCache.clear();
    this.sessionStore?.clear();
    this.onSessionEnd?.();
  }
  hasStoredSession(): boolean {
    return Boolean(this.tokens ?? this.sessionStore?.read());
  }
  readCached<T>(path: string, maxAgeMs = 300_000): Envelope<T> | null {
    const entry = this.getCache.get(path);
    if (!entry) return null;
    if (Date.now() - entry.fetchedAt > maxAgeMs) {
      this.getCache.delete(path);
      return null;
    }
    return entry.data as Envelope<T>;
  }
  clearCache() {
    this.getCache.clear();
  }
  private writeCached(path: string, data: Envelope<unknown>) {
    this.getCache.delete(path);
    if (this.getCache.size >= 80) {
      const oldest = this.getCache.keys().next().value;
      if (oldest !== undefined) this.getCache.delete(oldest);
    }
    this.getCache.set(path, { data, fetchedAt: Date.now() });
  }
  restoreSession(): Promise<User | null> {
    if (this.restoring) return this.restoring;
    if (!this.tokens) {
      const saved = this.sessionStore?.read();
      if (!saved) return Promise.resolve(null);
      this.setSession(saved);
    }
    const generation = this.generation;
    this.restoring = (async () => {
      try {
        const access = this.tokens?.access_token;
        const expMs = access ? decodeJwtExpiryMs(access) : null;
        if (expMs !== null && expMs <= Date.now() + 5_000) {
          await this.refresh();
          if (generation !== this.generation) return null;
        }
        const result = await this.request<User>('/me');
        if (generation !== this.generation) return null;
        if (result.data.role !== 'Restaurant') {
          this.clearSession();
          return null;
        }
        return result.data;
      } catch (error) {
        if (
          error instanceof ApiError &&
          (error.status === 401 || error.status === 403)
        ) {
          if (generation === this.generation) this.clearSession();
          return null;
        }
        throw error;
      }
    })().finally(() => {
      this.restoring = null;
    });
    return this.restoring;
  }
  async login(email: string, password: string): Promise<User> {
    let result: Envelope<{ user: User; tokens: Tokens }>;
    try {
      result = await this.request<{ user: User; tokens: Tokens }>(
        '/auth/login',
        { method: 'POST', body: { email, password }, public: true },
      );
    } catch (error) {
      if (
        error instanceof ApiError &&
        error.status === 401 &&
        error.code === 'UNAUTHENTICATED'
      ) {
        throw new ApiError(
          401,
          'INVALID_CREDENTIALS',
          'البريد الإلكتروني أو كلمة المرور غير صحيحة.',
        );
      }
      throw error;
    }
    if (result.data.user.role !== 'Restaurant') {
      await this.transport(this.base + '/auth/logout', {
        method: 'POST',
        headers: { Authorization: `Bearer ${result.data.tokens.access_token}` },
      }).catch(() => undefined);
      throw new ApiError(
        403,
        'WRONG_ROLE',
        'هذه المساحة مخصصة لحسابات المطاعم.',
      );
    }
    this.setSession(result.data.tokens);
    return result.data.user;
  }
  async tokenForRealtime(forceRefresh = false): Promise<string | null> {
    if (!this.tokens) return null;
    const expMs = decodeJwtExpiryMs(this.tokens.access_token);
    if (!forceRefresh && expMs !== null && expMs - Date.now() > 60_000) {
      return this.tokens.access_token;
    }
    try {
      if (expMs !== null || forceRefresh) await this.refresh();
      else await this.request('/me');
    } catch (error) {
      if (
        error instanceof ApiError &&
        (error.status === 401 || error.status === 403)
      ) {
        return null;
      }
      throw error;
    }
    return this.tokens?.access_token ?? null;
  }
  private async refresh() {
    if (this.refreshing) return this.refreshing;
    const generation = this.generation;
    const refreshToken = this.tokens?.refresh_token;
    this.refreshing = (async () => {
      try {
        if (!refreshToken)
          throw new ApiError(401, 'UNAUTHENTICATED', 'انتهت الجلسة.');
        const result = await this.request<Tokens>('/auth/refresh', {
          method: 'POST',
          body: { refresh_token: refreshToken },
          public: true,
        });
        if (
          generation !== this.generation ||
          !result.data?.access_token ||
          !result.data?.refresh_token
        )
          throw new ApiError(401, 'UNAUTHENTICATED', 'انتهت الجلسة.');
        this.tokens = result.data;
        this.sessionStore?.write(result.data);
      } catch (error) {
        if (
          generation === this.generation &&
          error instanceof ApiError &&
          (error.status === 401 || error.status === 403)
        )
          this.clearSession();
        throw error;
      }
    })().finally(() => {
      this.refreshing = null;
    });
    return this.refreshing;
  }
  async request<T>(
    path: string,
    options: {
      method?: string;
      body?: unknown;
      public?: boolean;
      signal?: AbortSignal;
    } = {},
    retry = true,
  ): Promise<Envelope<T>> {
    const requestGeneration = this.generation;
    const access = this.tokens?.access_token;
    const headers: Record<string, string> = {};
    const multipart = options.body instanceof FormData;
    if (options.body !== undefined && !multipart)
      headers['Content-Type'] = 'application/json';
    if (!options.public && access) headers.Authorization = `Bearer ${access}`;
    let response: Response;
    try {
      response = await this.transport(this.base + path, {
        method: options.method ?? 'GET',
        headers,
        body:
          options.body === undefined
            ? undefined
            : multipart
              ? (options.body as FormData)
              : JSON.stringify(options.body),
        signal: options.signal,
        credentials: 'omit',
        cache: 'no-store',
      });
    } catch (error) {
      if (options.signal?.aborted) throw error;
      throw new ApiError(
        0,
        'NETWORK',
        'تعذّر الاتصال بالخدمة. تحقق من الاتصال ثم أعد المحاولة.',
      );
    }
    const data = (await response
      .json()
      .catch(() => null)) as Envelope<T> | null;
    const code =
      data?.error?.code ??
      (response.status === 401 ? 'UNAUTHENTICATED' : 'HTTP_ERROR');
    const isNonSessionAuthError =
      code === 'INVALID_CURRENT_PASSWORD' || code === 'INVALID_CREDENTIALS';
    if (
      response.status === 401 &&
      !options.public &&
      !isNonSessionAuthError &&
      retry &&
      this.tokens &&
      requestGeneration === this.generation
    ) {
      if (this.tokens.access_token === access) await this.refresh();
      if (requestGeneration !== this.generation)
        throw new ApiError(401, 'UNAUTHENTICATED', 'انتهت الجلسة.');
      return this.request<T>(path, options, false);
    }
    if (!response.ok || !data?.success) {
      if (code === 'RESTAURANT_NOT_ACTIVE') this.onActivationDenied?.();
      if (
        response.status === 401 &&
        !options.public &&
        !isNonSessionAuthError &&
        requestGeneration === this.generation
      )
        this.clearSession();
      throw new ApiError(
        response.status,
        code,
        data?.message ?? 'تعذّر إتمام الطلب. حاول مجددًا.',
        data?.error?.fields,
        Number(response.headers.get('Retry-After')) || 0,
      );
    }
    const method = (options.method ?? 'GET').toUpperCase();
    if (method === 'GET') {
      if (!options.public && requestGeneration === this.generation) {
        this.writeCached(path, data);
      }
    } else if (!options.public) {
      this.getCache.clear();
    }
    return data;
  }
}
const base = import.meta.env?.VITE_API_BASE_URL || '/api/v1';
export const api = new ApiClient(
  base,
  undefined,
  browserSessionStore(base, 'Restaurant'),
);
export function query(values: Record<string, string | number | undefined>) {
  const params = new URLSearchParams();
  Object.entries(values).forEach(([key, value]) => {
    if (value !== undefined && value !== '') params.set(key, String(value));
  });
  const encoded = params.toString();
  return encoded ? '?' + encoded : '';
}
