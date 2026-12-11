import 'reflect-metadata';
import { strict as assert } from 'node:assert';
import { mkdtemp, stat, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import express from 'express';
import request from 'supertest';
import { AuthService } from '../src/modules/auth/auth.service';
import {
  DeleteAccountDto,
  DeleteMeDto,
  PatchMeDto,
} from '../src/modules/auth/auth.dto';
import { AuthChallenge } from '../src/modules/auth/entities/auth-challenge.entity';
import { AuthSession } from '../src/modules/auth/entities/auth-session.entity';
import { ImagesCleanupService } from '../src/modules/images/images-cleanup.service';
import { registerAccountDeletionPage } from '../src/public-pages/account-deletion.page';
import { ApiError } from '../src/common/http/api-error';
import type { Account } from '../src/modules/users/account.types';

function makeCustomerAccount(overrides: Partial<Account> = {}): Account {
  return {
    user_id: '42',
    full_name: 'Customer One',
    email: 'cust@example.com',
    phone_number: '+201012345678',
    password_hash: 'hashed-pw',
    role: 'Customer',
    is_active: true,
    email_verified_at: new Date('2026-11-01T00:00:00Z'),
    deleted_at: null,
    created_at: new Date('2026-11-01T00:00:00Z'),
    updated_at: new Date('2026-11-01T00:00:00Z'),
    ...overrides,
  };
}

function buildAuthHarness(options: {
  account?: Account | null;
  passwordValid?: boolean;
  orderSummary?: { activeCount: number; totalCount: number };
  avatarUrl?: string | null;
  imageStoragePath?: string;
}) {
  const calls: string[] = [];
  let updatedFields: Record<string, unknown> | null = null;
  const account =
    options.account === undefined ? makeCustomerAccount() : options.account;
  const sessionRepo = {
    findOneBy: async () => ({
      session_id: 'session-1',
      user_id: account?.user_id ?? '42',
      revoked_at: null,
      expires_at: new Date(Date.now() + 60_000),
    }),
    delete: async () => {
      calls.push('deleteSessions');
    },
  };
  const challengeRepo = {
    delete: async () => {
      calls.push('deleteChallenges');
    },
  };
  const manager = {
    getRepository: (entity: unknown) => {
      if (entity === AuthSession) return sessionRepo;
      if (entity === AuthChallenge) return challengeRepo;
      throw new Error(`Unexpected repository: ${String(entity)}`);
    },
  };
  const db = {
    transaction: async <T>(fn: (m: typeof manager) => Promise<T>) =>
      fn(manager),
  };
  const users = {
    byId: async () => account,
    byEmail: async (email: string) =>
      account && account.email === email ? account : null,
    update: async (_id: string, fields: Record<string, unknown>) => {
      calls.push('anonymizeUser');
      updatedFields = fields;
    },
    deleteUser: async () => {
      calls.push('deleteUser');
    },
  };
  const customers = {
    lockForCart: async () => {
      calls.push('lockCustomer');
    },
    profile: async () => ({
      user_id: account?.user_id ?? '42',
      cus_avatar_url: options.avatarUrl ?? null,
    }),
    isAvatarReferenced: async () => false,
    referencedAvatarUrls: async () => [],
    deleteAllAddresses: async () => {
      calls.push('deleteAddresses');
    },
    deleteProfile: async () => {
      calls.push('deleteProfile');
    },
    setAvatar: async (_id: string, url: string | null) => {
      calls.push(`setAvatar:${String(url)}`);
      return options.avatarUrl ?? null;
    },
  };
  const cart = {
    clearInTransaction: async () => {
      calls.push('clearCart');
    },
  };
  const notifications = {
    deleteAllForUser: async () => {
      calls.push('deleteDeviceTokens');
    },
  };
  const crypto = {
    verifyPassword: async () => options.passwordValid ?? true,
  };
  const config = {
    get: (key: string) => {
      if (key === 'IMAGE_STORAGE_PATH') {
        return options.imageStoragePath ?? tmpdir();
      }
      if (key === 'PUBLIC_BASE_URL') {
        return 'https://api.akeelaonline.tech';
      }
      return undefined;
    },
  };
  const imagesCleanup = new ImagesCleanupService(
    config as never,
    customers as never,
    { isImageReferenced: async () => false } as never,
    { isImageReferenced: async () => false } as never,
  );
  const service = new AuthService(
    db as never,
    users as never,
    customers as never,
    {} as never,
    {} as never,
    cart as never,
    notifications as never,
    crypto as never,
    {} as never,
    {} as never,
    config as never,
    imagesCleanup,
  );
  if (options.orderSummary) {
    service.registerCustomerOrderSummary(async () => options.orderSummary!);
  }
  return {
    service,
    calls,
    getUpdatedFields: () => updatedFields,
  };
}

test('DeleteMeDto requires non-empty password and rejects unknown fields', async () => {
  const valid = plainToInstance(DeleteMeDto, { password: 'Password123' });
  assert.deepEqual(
    await validate(valid, { whitelist: true, forbidNonWhitelisted: true }),
    [],
  );

  const missing = plainToInstance(DeleteMeDto, {});
  assert.ok(
    (await validate(missing, { whitelist: true, forbidNonWhitelisted: true }))
      .length > 0,
  );

  const extra = plainToInstance(DeleteMeDto, {
    password: 'Password123',
    confirm: true,
  });
  assert.ok(
    (await validate(extra, { whitelist: true, forbidNonWhitelisted: true }))
      .length > 0,
  );

  const validCredDelete = plainToInstance(DeleteAccountDto, {
    email: ' CUST@EXAMPLE.COM ',
    password: 'Password123',
  });
  assert.deepEqual(
    await validate(validCredDelete, {
      whitelist: true,
      forbidNonWhitelisted: true,
    }),
    [],
  );
  assert.equal(validCredDelete.email, 'cust@example.com');

  // PatchMeDto no longer accepts cus_avatar_url (avatars use PUT/DELETE /customer/avatar).
  const patchWithAvatar = plainToInstance(PatchMeDto, {
    full_name: 'Ahmed',
    cus_avatar_url: 'https://evil.example/images/stolen.webp',
  });
  assert.ok(
    (
      await validate(patchWithAvatar, {
        whitelist: true,
        forbidNonWhitelisted: true,
      })
    ).length > 0,
  );
});

function isApiError(error: unknown, status: number, code: string): boolean {
  return (
    error instanceof ApiError &&
    error.getStatus() === status &&
    (error.getResponse() as { code?: string }).code === code
  );
}

test('AuthService.deleteMe rejects non-Customer roles and wrong passwords', async () => {
  const { service: nonCustomerService } = buildAuthHarness({});
  await assert.rejects(
    () =>
      nonCustomerService.deleteMe(
        { userId: '10', sessionId: 'session-1', role: 'Restaurant' },
        { password: 'Password123' },
      ),
    (error: unknown) => isApiError(error, 403, 'FORBIDDEN'),
  );

  const { service: badPwService } = buildAuthHarness({ passwordValid: false });
  await assert.rejects(
    () =>
      badPwService.deleteMe(
        { userId: '42', sessionId: 'session-1', role: 'Customer' },
        { password: 'WrongPassword' },
      ),
    (error: unknown) => isApiError(error, 401, 'UNAUTHENTICATED'),
  );
});

test('AuthService.deleteMe blocks deletion with 409 ACTIVE_ORDER_EXISTS when active orders exist', async () => {
  const { service, calls } = buildAuthHarness({
    orderSummary: { activeCount: 1, totalCount: 3 },
  });
  await assert.rejects(
    () =>
      service.deleteMe(
        { userId: '42', sessionId: 'session-1', role: 'Customer' },
        { password: 'Password123' },
      ),
    (error: unknown) => isApiError(error, 409, 'ACTIVE_ORDER_EXISTS'),
  );
  assert.deepEqual(calls, ['lockCustomer']);
});

test('AuthService.deleteMe hard-deletes zero-order customer and unlinks managed avatar file', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'akeela-del-avatar-'));
  const filename = '123e4567-e89b-42d3-a456-426614174000.webp';
  const filePath = join(dir, filename);
  await writeFile(filePath, Buffer.from('webp-bytes'));
  try {
    const { service, calls } = buildAuthHarness({
      orderSummary: { activeCount: 0, totalCount: 0 },
      avatarUrl: `https://api.akeelaonline.tech/images/${filename}`,
      imageStoragePath: dir,
    });
    await service.deleteMe(
      { userId: '42', sessionId: 'session-1', role: 'Customer' },
      { password: 'Password123' },
    );
    assert.deepEqual(calls, [
      'lockCustomer',
      'clearCart',
      'deleteAddresses',
      'deleteSessions',
      'deleteDeviceTokens',
      'deleteChallenges',
      'deleteProfile',
      'deleteUser',
    ]);
    await assert.rejects(() => stat(filePath));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('AuthService.deleteMe anonymizes PII and preserves historical order references when orders exist', async () => {
  const { service, calls, getUpdatedFields } = buildAuthHarness({
    orderSummary: { activeCount: 0, totalCount: 4 },
  });
  await service.deleteMe(
    { userId: '42', sessionId: 'session-1', role: 'Customer' },
    { password: 'Password123' },
  );
  assert.deepEqual(calls, [
    'lockCustomer',
    'clearCart',
    'deleteAddresses',
    'deleteSessions',
    'deleteDeviceTokens',
    'deleteChallenges',
    'setAvatar:null',
    'anonymizeUser',
  ]);
  const updated = getUpdatedFields()!;
  assert.equal(updated.full_name, 'Deleted Account');
  assert.match(
    String(updated.email),
    /^deleted-42-[0-9a-f]{12}@deleted\.akeela\.invalid$/,
  );
  assert.equal(updated.phone_number, 'del-42');
  assert.equal(updated.password_hash, '!deleted!');
  assert.equal(updated.is_active, false);
  assert.equal(updated.email_verified_at, null);
  assert.ok(updated.deleted_at instanceof Date);
});

test('GET /account-deletion serves public bilingual CSP-hardened HTML page', async () => {
  const app = express();
  registerAccountDeletionPage(app);

  const arRes = await request(app).get('/account-deletion').expect(200);
  assert.match(arRes.headers['content-type'] ?? '', /text\/html/i);
  assert.equal(arRes.headers['cache-control'], 'no-store');
  assert.equal(arRes.headers['x-frame-options'], 'DENY');
  assert.equal(arRes.headers['x-content-type-options'], 'nosniff');
  assert.equal(arRes.headers['referrer-policy'], 'no-referrer');
  const csp1 = arRes.headers['content-security-policy'] ?? '';
  const nonceMatch1 = csp1.match(/script-src 'nonce-([^']+)'/);
  assert.ok(nonceMatch1);
  assert.ok(arRes.text.includes('AKEELA'));
  assert.ok(arRes.text.includes('lang="ar" dir="rtl"'));
  assert.ok(arRes.text.includes('/api/v1/auth/delete-account'));
  assert.ok(!arRes.text.includes('style="'));

  const enRes = await request(app)
    .get('/account-deletion/?lang=en')
    .expect(200);
  assert.ok(enRes.text.includes('lang="en" dir="ltr"'));
  const csp2 = enRes.headers['content-security-policy'] ?? '';
  const nonceMatch2 = csp2.match(/script-src 'nonce-([^']+)'/);
  assert.ok(nonceMatch2 && nonceMatch2[1] !== nonceMatch1[1]);
});

test('AuthService.deleteAccountByCredentials deletes unverified Customer accounts without requiring login', async () => {
  const { service, calls } = buildAuthHarness({
    account: makeCustomerAccount({ email_verified_at: null }),
    orderSummary: { activeCount: 0, totalCount: 0 },
  });
  await service.deleteAccountByCredentials({
    email: 'cust@example.com',
    password: 'Password123',
  });
  assert.deepEqual(calls, [
    'lockCustomer',
    'clearCart',
    'deleteAddresses',
    'deleteSessions',
    'deleteDeviceTokens',
    'deleteChallenges',
    'deleteProfile',
    'deleteUser',
  ]);
});
