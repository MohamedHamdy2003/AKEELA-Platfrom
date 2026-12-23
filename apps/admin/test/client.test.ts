import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ApiClient, ApiError } from '../../../packages/portal/src/api.ts';

const tokens = {
  access_token: 'first',
  refresh_token: 'refresh-test-only',
  expires_in: 900,
  refresh_expires_in: 1000,
};
const reply = (data: unknown, status = 200) =>
  new Response(
    JSON.stringify(
      status === 200
        ? { success: true, data }
        : { success: false, error: { code: 'UNAUTHENTICATED' } },
    ),
    { status },
  );
test('concurrent expired requests rotate once, retry with the fresh access token', async () => {
  let rotations = 0;
  let reads = 0;
  const fetcher: typeof fetch = async (url, init) => {
    if (String(url).endsWith('/auth/refresh')) {
      rotations++;
      await new Promise((resolve) => setTimeout(resolve, 10));
      return reply({ ...tokens, access_token: 'new' });
    }
    reads++;
    return (init?.headers as Record<string, string>).Authorization ===
      'Bearer new'
      ? reply({ ok: true })
      : reply(null, 401);
  };
  const client = new ApiClient('/api/v1', 'Admin', fetcher);
  client.setSession(tokens);
  const result = await Promise.all([
    client.request('/me'),
    client.request('/restaurant/profile'),
  ]);
  assert.equal(rotations, 1);
  assert.equal(reads, 4);
  assert.equal(result[1].success, true);
});
test('failed rotation ends session with no retry loop', async () => {
  let calls = 0;
  let ended = 0;
  const client = new ApiClient('/api/v1', 'Admin', async () => {
    calls++;
    return reply(null, 401);
  });
  client.onSessionEnd = () => {
    ended++;
  };
  client.setSession(tokens);
  await assert.rejects(client.request('/me'), ApiError);
  assert.equal(calls, 2);
  assert.equal(ended, 1);
});
test('logout during refresh cannot restore revoked local session', async () => {
  let finish: ((response: Response) => void) | undefined;
  const client = new ApiClient('/api/v1', 'Admin', async (url) =>
    String(url).endsWith('/auth/refresh')
      ? new Promise<Response>((resolve) => {
          finish = resolve;
        })
      : reply(null, 401),
  );
  client.setSession(tokens);
  const pending = client.request('/me');
  await new Promise((resolve) => setTimeout(resolve, 0));
  client.clearSession();
  finish!(reply({ ...tokens, access_token: 'late' }));
  await assert.rejects(pending, ApiError);
});
test('wrong role never opens admin workspace and revokes returned session', async () => {
  const calls: string[] = [];
  const client = new ApiClient('/api/v1', 'Admin', async (url) => {
    calls.push(String(url));
    return reply({ user: { role: 'Customer' }, tokens });
  });
  await assert.rejects(
    client.login('test@example.com', 'test-only'),
    (error: unknown) =>
      error instanceof ApiError && error.code === 'WRONG_ROLE',
  );
  assert.deepEqual(calls, ['/api/v1/auth/login', '/api/v1/auth/logout']);
});
test('wrong current password on PATCH /me/password keeps session active without refresh', async () => {
  const calls: string[] = [];
  let ended = 0;
  const client = new ApiClient('/api/v1', 'Admin', async (url) => {
    calls.push(String(url));
    return new Response(
      JSON.stringify({
        success: false,
        message: 'Current password is incorrect.',
        error: { code: 'INVALID_CURRENT_PASSWORD' },
      }),
      { status: 401 },
    );
  });
  client.onSessionEnd = () => {
    ended++;
  };
  client.setSession(tokens);
  await assert.rejects(
    client.request('/me/password', {
      method: 'PATCH',
      body: { current_password: 'Wrong1', new_password: 'NewPassword2026' },
    }),
    (error: unknown) =>
      error instanceof ApiError &&
      error.status === 401 &&
      error.code === 'INVALID_CURRENT_PASSWORD',
  );
  assert.deepEqual(calls, ['/api/v1/me/password']);
  assert.equal(ended, 0);
});
test('tokenForRealtime(true) forces token refresh even for unexpired JWT', async () => {
  const futurePayload = Buffer.from(
    JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 900 }),
  ).toString('base64url');
  const jwt = `eyJhbGciOiJIUzI1NiJ9.${futurePayload}.sig`;
  let refreshed = 0;
  const client = new ApiClient('/api/v1', 'Admin', async (url) => {
    if (String(url).endsWith('/auth/refresh')) {
      refreshed++;
      return reply({ ...tokens, access_token: 'rotated' });
    }
    return reply({ ok: true });
  });
  client.setSession({ ...tokens, access_token: jwt });
  assert.equal(await client.tokenForRealtime(false), jwt);
  assert.equal(refreshed, 0);
  assert.equal(await client.tokenForRealtime(true), 'rotated');
  assert.equal(refreshed, 1);
});

test('GET requests auto-retry once on transient network or 503 failure while POST never auto-retries', async () => {
  let getCalls = 0;
  let postCalls = 0;
  const client = new ApiClient('/api/v1', 'Admin', async (url, init) => {
    if (init?.method === 'POST') {
      postCalls++;
      throw new Error('socket reset');
    }
    getCalls++;
    if (String(url).includes('flaky-net') && getCalls === 1) {
      throw new Error('temporary network drop');
    }
    if (String(url).includes('flaky-503') && getCalls === 3) {
      return new Response(
        JSON.stringify({
          success: false,
          error: { code: 'SERVICE_UNAVAILABLE' },
        }),
        { status: 503 },
      );
    }
    return reply({ ok: true });
  });
  client.setSession(tokens);

  const netRecovered = await client.request('/admin/flaky-net');
  assert.equal(netRecovered.success, true);
  assert.equal(getCalls, 2);

  const gatewayRecovered = await client.request('/admin/flaky-503');
  assert.equal(gatewayRecovered.success, true);
  assert.equal(getCalls, 4);

  await assert.rejects(
    client.request('/admin/users', { method: 'POST', body: { a: 1 } }),
    (error: unknown) => error instanceof ApiError && error.code === 'NETWORK',
  );
  assert.equal(postCalls, 1);
});

test('stalled request aborts with REQUEST_TIMEOUT instead of hanging forever', async () => {
  let attempts = 0;
  const client = new ApiClient('/api/v1', 'Admin', (_url, init) => {
    attempts++;
    return new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () =>
        reject(new DOMException('Aborted', 'AbortError')),
      );
    });
  });
  client.setSession(tokens);
  await assert.rejects(
    client.request('/admin/orders', {
      timeoutMs: 30,
      retryTransient: false,
    }),
    (error: unknown) =>
      error instanceof ApiError &&
      error.status === 408 &&
      error.code === 'REQUEST_TIMEOUT',
  );
  assert.equal(attempts, 1);
});

test('proactively refreshes expired JWT before sending authenticated request', async () => {
  const expiredPayload = Buffer.from(
    JSON.stringify({ exp: Math.floor(Date.now() / 1000) - 30 }),
  ).toString('base64url');
  const freshPayload = Buffer.from(
    JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 900 }),
  ).toString('base64url');
  const expiredJwt = `eyJhbGciOiJIUzI1NiJ9.${expiredPayload}.sig`;
  const freshJwt = `eyJhbGciOiJIUzI1NiJ9.${freshPayload}.sig`;

  const seen: string[] = [];
  const client = new ApiClient('/api/v1', 'Admin', async (url, init) => {
    const auth = (init?.headers as Record<string, string>)?.Authorization ?? '';
    seen.push(`${String(url)}|${auth}`);
    if (String(url).endsWith('/auth/refresh')) {
      return reply({ ...tokens, access_token: freshJwt });
    }
    return reply({ ok: true });
  });
  client.setSession({ ...tokens, access_token: expiredJwt });

  const res = await client.request('/admin/restaurants');
  assert.equal(res.success, true);
  assert.deepEqual(seen, [
    '/api/v1/auth/refresh|',
    `/api/v1/admin/restaurants|Bearer ${freshJwt}`,
  ]);
});
