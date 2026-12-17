import { Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { randomBytes, randomUUID } from 'node:crypto';
import { DataSource, EntityManager, IsNull } from 'typeorm';
import { Environment } from '../../config/environment';
import { ApiError } from '../../common/http/api-error';
import { encryptRestaurantPassword } from '../../common/crypto/credential-vault';
import { AuthActor } from '../../common/http/current-actor.decorator';
import { UsersService } from '../users/users.service';
import { Account } from '../users/account.types';
import { CustomersService } from '../customers/customers.service';
import { RestaurantsService } from '../restaurants/restaurants.service';
import { DeliveryService } from '../delivery/delivery.service';
import { CartService } from '../cart/cart.service';
import { NotificationsService } from '../notifications/notifications.service';
import { ImagesCleanupService } from '../images/images-cleanup.service';
import {
  AuthChallenge,
  ChallengePurpose,
} from './entities/auth-challenge.entity';
import { AuthSession } from './entities/auth-session.entity';
import { AuthCryptoService } from './auth-crypto.service';
import { OtpMailService } from './otp-mail.service';
import {
  ChangePasswordDto,
  DeleteAccountDto,
  DeleteMeDto,
  PatchMeDto,
  RegisterDto,
  RestaurantProfileDto,
  ResetPasswordDto,
} from './auth.dto';

export type CustomerOrderSummaryResolver = (
  customerId: string,
  manager: EntityManager,
) => Promise<{ activeCount: number; totalCount: number }>;

export type SessionRevokedHook = (sessionId: string) => void;
export type UserRevokedHook = (userId: string) => void;

const ACCESS_CACHE_TTL_MS = 8_000;
const ACCESS_CACHE_MAX_ENTRIES = 2_000;

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  private customerOrderSummaryResolver?: CustomerOrderSummaryResolver;
  private sessionRevokedHook?: SessionRevokedHook;
  private userRevokedHook?: UserRevokedHook;
  private readonly accessCache = new Map<
    string,
    { cachedUntil: number; sessionExpiresAt: number; actor: AuthActor }
  >();

  constructor(
    private readonly db: DataSource,
    private readonly users: UsersService,
    private readonly customers: CustomersService,
    private readonly restaurants: RestaurantsService,
    private readonly delivery: DeliveryService,
    private readonly cart: CartService,
    private readonly notifications: NotificationsService,
    private readonly crypto: AuthCryptoService,
    private readonly mail: OtpMailService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService<Environment, true>,
    @Optional() private readonly imagesCleanup?: ImagesCleanupService,
  ) {}

  registerCustomerOrderSummary(resolver: CustomerOrderSummaryResolver): void {
    this.customerOrderSummaryResolver = resolver;
  }

  registerSessionRevokedHook(hook: SessionRevokedHook): void {
    this.sessionRevokedHook = hook;
  }

  registerUserRevokedHook(hook: UserRevokedHook): void {
    this.userRevokedHook = hook;
  }

  invalidateSessionCache(sessionId: string): void {
    this.accessCache.delete(sessionId);
  }

  invalidateUserCache(userId: string): void {
    for (const [sid, entry] of this.accessCache) {
      if (entry.actor.userId === userId) {
        this.accessCache.delete(sid);
      }
    }
  }

  invalidateRestaurantCache(restId: string): void {
    for (const [sid, entry] of this.accessCache) {
      if (entry.actor.restId === restId) {
        this.accessCache.delete(sid);
      }
    }
  }

  async revokeUserSessionsInTransaction(
    userId: string,
    manager: EntityManager,
  ): Promise<void> {
    await this.revokeAll(userId, manager);
    await manager
      .getRepository(AuthChallenge)
      .update(
        { user_id: userId, consumed_at: IsNull() },
        { consumed_at: new Date() },
      );
  }

  private unauthorized(): never {
    throw new ApiError(
      401,
      'UNAUTHENTICATED',
      'Invalid or expired credentials.',
    );
  }
  private checkAccount(
    account: Pick<Account, 'is_active' | 'email_verified_at'>,
  ): void {
    if (!account.is_active)
      throw new ApiError(403, 'FORBIDDEN', 'This account is inactive.');
    if (!account.email_verified_at)
      throw new ApiError(
        403,
        'EMAIL_NOT_VERIFIED',
        'Verify your email before login.',
      );
  }
  async register(input: RegisterDto, restaurant?: RestaurantProfileDto) {
    if (restaurant && restaurant.opens_at === restaurant.closes_at) {
      throw new ApiError(
        422,
        'VALIDATION_ERROR',
        'Opening and closing times must differ.',
        { 'profile.closes_at': ['Must differ from opens_at.'] },
      );
    }
    const passwordHash = await this.crypto.hashPassword(input.password);
    const result = await this.db.transaction(async (manager) => {
      const account = await this.users.create(
        {
          full_name: input.full_name,
          email: input.email,
          phone_number: input.phone,
          password_hash: passwordHash,
          role: restaurant ? 'Restaurant' : 'Customer',
        },
        manager,
      );
      if (restaurant) {
        const encryptedPassword = encryptRestaurantPassword(
          input.password,
          account.user_id,
          this.config.get('JWT_SECRET', { infer: true }),
        );
        await this.restaurants.create(
          account.user_id,
          restaurant,
          manager,
          encryptedPassword,
        );
      } else await this.customers.create(account.user_id, manager);
      const code = await this.issueCode(account, 'Email_Verification', manager);
      return { account, code };
    });
    const delivered = await this.mail.send(
      result.account.email,
      'Email_Verification',
      result.code!,
    );
    return { user: await this.userData(result.account), delivered };
  }

  // All challenge/session mutations lock the user first, then their own row.
  private async issueCode(
    account: Account,
    purpose: ChallengePurpose,
    manager: EntityManager,
  ): Promise<string | null> {
    const repo = manager.getRepository(AuthChallenge);
    const previous = await repo
      .createQueryBuilder('c')
      .addSelect('c.otp_hash')
      .where('c.user_id = :userId AND c.purpose = :purpose', {
        userId: account.user_id,
        purpose,
      })
      .setLock('pessimistic_write')
      .getOne();
    const now = new Date();
    if (previous && previous.next_send_at > now) return null;
    let code = this.crypto.newOtp();
    while (
      previous &&
      this.crypto.matchesOtp(account.user_id, purpose, code, previous.otp_hash)
    )
      code = this.crypto.newOtp();
    await repo.save(
      repo.create({
        user_id: account.user_id,
        purpose,
        otp_hash: this.crypto.otpHash(account.user_id, purpose, code),
        attempt_count: 0,
        consumed_at: null,
        created_at: now,
        updated_at: now,
        expires_at: new Date(
          now.getTime() +
            this.config.get('OTP_TTL_SECONDS', { infer: true }) * 1000,
        ),
        next_send_at: new Date(
          now.getTime() +
            this.config.get('OTP_RESEND_SECONDS', { infer: true }) * 1000,
        ),
      }),
    );
    return code;
  }

  async requestCode(email: string, purpose: ChallengePurpose): Promise<void> {
    const candidate = await this.users.byEmail(email);
    if (!candidate) return;
    const result = await this.db.transaction(async (manager) => {
      const account = await this.users.byId(
        candidate.user_id,
        manager,
        true,
        true,
      );
      if (
        !account?.is_active ||
        (purpose === 'Email_Verification' && account.email_verified_at)
      )
        return null;
      const code = await this.issueCode(account, purpose, manager);
      return code ? { email: account.email, code } : null;
    });
    if (result) {
      if (this.config.get('NODE_ENV', { infer: true }) === 'test') {
        await this.mail.send(result.email, purpose, result.code);
      } else {
        // Dispatch asynchronously outside test mode so unknown/ineligible emails
        // cannot be distinguished by SMTP response latency.
        void this.mail.send(result.email, purpose, result.code).catch((err) => {
          this.logger.warn(
            `Background OTP email delivery failed (${purpose}): ${String(err)}`,
          );
        });
      }
    }
  }

  private async incrementAttemptIfMatchesHash(
    userId: string,
    purpose: ChallengePurpose,
    expectedHash: string,
    manager: EntityManager,
  ): Promise<void> {
    const repo = manager.getRepository(AuthChallenge);
    const challenge = await repo
      .createQueryBuilder('c')
      .addSelect('c.otp_hash')
      .where('c.user_id = :userId AND c.purpose = :purpose', {
        userId,
        purpose,
      })
      .setLock('pessimistic_write')
      .getOne();
    if (
      !challenge ||
      challenge.consumed_at ||
      challenge.expires_at <= new Date() ||
      challenge.otp_hash !== expectedHash
    ) {
      return;
    }
    challenge.attempt_count += 1;
    await repo.save(challenge);
  }

  private async consumeCode(
    account: Account,
    purpose: ChallengePurpose,
    code: string,
    manager: EntityManager,
  ): Promise<boolean> {
    const repo = manager.getRepository(AuthChallenge);
    const challenge = await repo
      .createQueryBuilder('c')
      .addSelect('c.otp_hash')
      .where('c.user_id = :userId AND c.purpose = :purpose', {
        userId: account.user_id,
        purpose,
      })
      .setLock('pessimistic_write')
      .getOne();
    if (
      !challenge ||
      challenge.consumed_at ||
      challenge.expires_at <= new Date() ||
      challenge.attempt_count >=
        this.config.get('OTP_MAX_ATTEMPTS', { infer: true })
    )
      return false;
    if (
      !this.crypto.matchesOtp(
        account.user_id,
        purpose,
        code,
        challenge.otp_hash,
      )
    ) {
      challenge.attempt_count += 1;
      await repo.save(challenge);
      return false; // Commit failed attempts; throw only after transaction returns.
    }
    challenge.consumed_at = new Date();
    await repo.save(challenge);
    return true;
  }

  private invalidOtp(): never {
    throw new ApiError(
      400,
      'OTP_INVALID_OR_EXPIRED',
      'The code is invalid, expired, used, or locked.',
    );
  }
  async verifyEmail(email: string, code: string): Promise<void> {
    const candidate = await this.users.byEmail(email);
    if (!candidate) this.invalidOtp();
    const success = await this.db.transaction(async (manager) => {
      const account = await this.users.byId(
        candidate.user_id,
        manager,
        true,
        true,
      );
      if (!account?.is_active || account.email_verified_at) return false;
      if (
        !(await this.consumeCode(account, 'Email_Verification', code, manager))
      )
        return false;
      await this.users.update(
        account.user_id,
        { email_verified_at: new Date() },
        manager,
      );
      return true;
    });
    if (!success) this.invalidOtp();
  }

  async login(email: string, password: string) {
    const candidate = await this.users.byEmail(email);
    if (
      !(await this.crypto.verifyPassword(
        password,
        candidate?.password_hash ?? null,
      )) ||
      !candidate
    )
      this.unauthorized();
    this.checkAccount(candidate);
    const result = await this.db.transaction(async (manager) => {
      const account = await this.users.byId(
        candidate.user_id,
        manager,
        true,
        true,
      );
      if (!account || account.password_hash !== candidate.password_hash)
        this.unauthorized();
      this.checkAccount(account);
      const refresh = this.crypto.newRefresh();
      const repo = manager.getRepository(AuthSession);
      const session = await repo.save(
        repo.create({
          session_id: randomUUID(),
          user_id: account.user_id,
          refresh_token_hash: this.crypto.tokenHash(refresh),
          revoked_at: null,
          expires_at: new Date(
            Date.now() +
              this.config.get('AUTH_REFRESH_TTL_SECONDS', { infer: true }) *
                1000,
          ),
        }),
      );
      return {
        account,
        tokens: await this.tokens(account.user_id, session, refresh),
      };
    });
    return { user: await this.userData(result.account), tokens: result.tokens };
  }

  private async tokens(userId: string, session: AuthSession, refresh: string) {
    const remaining = Math.max(
      1,
      Math.floor((session.expires_at.getTime() - Date.now()) / 1000),
    );
    const ttl = Math.min(
      this.config.get('JWT_ACCESS_TTL_SECONDS', { infer: true }),
      remaining,
    );
    const access = await this.jwt.signAsync(
      { sub: userId, sid: session.session_id },
      {
        algorithm: 'HS256',
        secret: this.config.get('JWT_SECRET', { infer: true }),
        expiresIn: ttl,
        issuer: this.config.get('JWT_ISSUER', { infer: true }),
        audience: this.config.get('JWT_AUDIENCE', { infer: true }),
      },
    );
    return {
      token_type: 'Bearer',
      access_token: access,
      expires_in: ttl,
      refresh_token: refresh,
      refresh_expires_in: remaining,
    };
  }

  async refresh(raw: string) {
    const hash = this.crypto.tokenHash(raw);
    const candidate = await this.db
      .getRepository(AuthSession)
      .findOneBy({ refresh_token_hash: hash });
    if (!candidate) this.unauthorized();
    return this.db.transaction(async (manager) => {
      const account = await this.users.byId(
        candidate.user_id,
        manager,
        'share',
        false,
      );
      if (!account) this.unauthorized();
      const repo = manager.getRepository(AuthSession);
      const session = await repo.findOne({
        where: { session_id: candidate.session_id, refresh_token_hash: hash },
        lock: { mode: 'pessimistic_write' },
      });
      if (!session || session.revoked_at || session.expires_at <= new Date())
        this.unauthorized();
      this.checkAccount(account);
      const refresh = this.crypto.newRefresh();
      const nextHash = this.crypto.tokenHash(refresh);
      await repo.update(
        { session_id: session.session_id },
        { refresh_token_hash: nextHash },
      );
      session.refresh_token_hash = nextHash;
      return this.tokens(account.user_id, session, refresh);
    });
  }

  async authenticate(token: string): Promise<AuthActor> {
    return (await this.authenticateAccess(token)).actor;
  }

  async authenticateAccess(
    token: string,
  ): Promise<{ actor: AuthActor; expiresAt: number }> {
    let payload: { sub?: unknown; sid?: unknown; exp?: unknown };
    try {
      payload = await this.jwt.verifyAsync(token, {
        algorithms: ['HS256'],
        secret: this.config.get('JWT_SECRET', { infer: true }),
        issuer: this.config.get('JWT_ISSUER', { infer: true }),
        audience: this.config.get('JWT_AUDIENCE', { infer: true }),
      });
    } catch {
      this.unauthorized();
    }
    if (
      typeof payload.sub !== 'string' ||
      !/^[1-9]\d{0,18}$/.test(payload.sub) ||
      BigInt(payload.sub) > 9223372036854775807n ||
      typeof payload.exp !== 'number' ||
      typeof payload.sid !== 'string' ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
        payload.sid,
      )
    )
      this.unauthorized();
    const useCache = process.env.NODE_ENV !== 'test';
    const now = Date.now();
    if (useCache) {
      const cached = this.accessCache.get(payload.sid);
      if (
        cached &&
        cached.cachedUntil > now &&
        cached.sessionExpiresAt > now &&
        cached.actor.userId === payload.sub
      ) {
        return {
          actor: cached.actor,
          expiresAt: payload.exp * 1000,
        };
      }
      if (cached) this.accessCache.delete(payload.sid);
    }

    const [row] = (await this.db.query(
      `SELECT
        s.session_id::text AS session_id,
        s.expires_at AS session_expires_at,
        u.user_id::text AS user_id,
        u.role AS role,
        u.is_active AS is_active,
        u.email_verified_at AS email_verified_at,
        r.rest_id::text AS rest_id,
        r.activation_status AS rest_activation_status,
        dc.company_id::text AS company_id,
        dc.is_active AS company_is_active
      FROM auth_sessions s
      INNER JOIN users u
        ON u.user_id = s.user_id
       AND u.deleted_at IS NULL
      LEFT JOIN restaurant_profiles r
        ON u.role = 'Restaurant' AND r.user_id = u.user_id
      LEFT JOIN delivery_company_profiles dc
        ON u.role = 'Delivery_Company' AND dc.user_id = u.user_id
      WHERE s.session_id = $1
        AND s.user_id = $2
        AND s.revoked_at IS NULL
        AND s.expires_at > NOW()
      LIMIT 1`,
      [payload.sid, payload.sub],
    )) as Array<{
      session_id: string;
      session_expires_at: Date;
      user_id: string;
      role: AuthActor['role'];
      is_active: boolean;
      email_verified_at: Date | null;
      rest_id: string | null;
      rest_activation_status: 'Pending' | 'Active' | 'Suspended' | null;
      company_id: string | null;
      company_is_active: boolean | null;
    }>;
    if (!row) this.unauthorized();
    this.checkAccount(row);
    const actor: AuthActor = {
      userId: row.user_id,
      sessionId: row.session_id,
      role: row.role,
      ...(row.rest_id ? { restId: row.rest_id } : {}),
      ...(row.rest_activation_status
        ? { restActivationStatus: row.rest_activation_status }
        : {}),
      ...(row.company_id ? { companyId: row.company_id } : {}),
      ...(row.company_is_active !== null && row.company_is_active !== undefined
        ? { companyIsActive: Boolean(row.company_is_active) }
        : {}),
    };
    if (useCache) {
      if (this.accessCache.size >= ACCESS_CACHE_MAX_ENTRIES) {
        for (const [k, v] of this.accessCache) {
          if (v.cachedUntil <= now || v.sessionExpiresAt <= now) {
            this.accessCache.delete(k);
          }
        }
        while (this.accessCache.size >= ACCESS_CACHE_MAX_ENTRIES) {
          const oldest = this.accessCache.keys().next().value;
          if (oldest === undefined) break;
          this.accessCache.delete(oldest);
        }
      }
      this.accessCache.set(row.session_id, {
        cachedUntil: now + ACCESS_CACHE_TTL_MS,
        sessionExpiresAt: new Date(row.session_expires_at).getTime(),
        actor,
      });
    }
    return {
      actor,
      expiresAt: payload.exp * 1000,
    };
  }

  private async revokeAll(
    userId: string,
    manager: EntityManager,
  ): Promise<void> {
    await manager
      .getRepository(AuthSession)
      .update(
        { user_id: userId, revoked_at: IsNull() },
        { revoked_at: new Date() },
      );
    this.invalidateUserCache(userId);
  }
  async logout(actor: AuthActor): Promise<void> {
    await this.db.transaction(async (manager) => {
      await this.users.byId(actor.userId, manager, 'share');
      await manager
        .getRepository(AuthSession)
        .update(
          { session_id: actor.sessionId, user_id: actor.userId },
          { revoked_at: new Date() },
        );
    });
    this.invalidateSessionCache(actor.sessionId);
    this.sessionRevokedHook?.(actor.sessionId);
  }
  async resetPassword(input: ResetPasswordDto): Promise<void> {
    const candidate = await this.users.byEmail(input.email);
    if (!candidate || !candidate.is_active) this.invalidOtp();
    // Verify OTP validity before running expensive scrypt hashing to prevent
    // unauthenticated CPU/memory DoS and account-existence timing leaks.
    const precheck = await this.db
      .getRepository(AuthChallenge)
      .createQueryBuilder('c')
      .addSelect('c.otp_hash')
      .where('c.user_id = :userId AND c.purpose = :purpose', {
        userId: candidate.user_id,
        purpose: 'Password_Reset',
      })
      .getOne();
    if (
      !precheck ||
      precheck.consumed_at ||
      precheck.expires_at <= new Date() ||
      precheck.attempt_count >=
        this.config.get('OTP_MAX_ATTEMPTS', { infer: true })
    )
      this.invalidOtp();
    if (
      !this.crypto.matchesOtp(
        candidate.user_id,
        'Password_Reset',
        input.otp,
        precheck.otp_hash,
      )
    ) {
      // Only increment attempts if the locked challenge still holds the exact
      // prechecked hash so a newly issued OTP is never consumed and burned.
      await this.db.transaction(async (manager) => {
        const account = await this.users.byId(
          candidate.user_id,
          manager,
          true,
          true,
        );
        if (account?.is_active) {
          await this.incrementAttemptIfMatchesHash(
            account.user_id,
            'Password_Reset',
            precheck.otp_hash,
            manager,
          );
        }
      });
      this.invalidOtp();
    }
    const hash = await this.crypto.hashPassword(input.new_password);
    const success = await this.db.transaction(async (manager) => {
      const account = await this.users.byId(
        candidate.user_id,
        manager,
        true,
        true,
      );
      if (
        !account?.is_active ||
        !(await this.consumeCode(account, 'Password_Reset', input.otp, manager))
      )
        return false;
      await this.users.update(
        account.user_id,
        {
          password_hash: hash,
          ...(!account.email_verified_at
            ? { email_verified_at: new Date() }
            : {}),
        },
        manager,
      );
      if (account.role === 'Restaurant') {
        await this.restaurants.updatePortalPassword(
          account.user_id,
          encryptRestaurantPassword(
            input.new_password,
            account.user_id,
            this.config.get('JWT_SECRET', { infer: true }),
          ),
          manager,
        );
      }
      await this.revokeAll(account.user_id, manager);
      return true;
    });
    if (!success) this.invalidOtp();
    this.userRevokedHook?.(candidate.user_id);
  }
  async changePassword(
    actor: AuthActor,
    input: ChangePasswordDto,
  ): Promise<void> {
    // Perform both scrypt derivations outside the DB transaction so no pool
    // connection or pessimistic user row lock is held during hashing.
    const candidate = await this.users.byId(
      actor.userId,
      undefined,
      false,
      true,
    );
    if (!candidate) this.unauthorized();
    if (
      !(await this.crypto.verifyPassword(
        input.current_password,
        candidate.password_hash,
      ))
    ) {
      throw new ApiError(
        401,
        'INVALID_CURRENT_PASSWORD',
        'Current password is incorrect.',
      );
    }
    const hash = await this.crypto.hashPassword(input.new_password);
    await this.db.transaction(async (manager) => {
      const account = await this.users.byId(actor.userId, manager, true, true);
      if (!account || account.password_hash !== candidate.password_hash)
        this.unauthorized();
      await this.assertLiveSession(actor, manager);
      this.checkAccount(account);
      await this.users.update(
        account.user_id,
        { password_hash: hash },
        manager,
      );
      if (account.role === 'Restaurant') {
        await this.restaurants.updatePortalPassword(
          account.user_id,
          encryptRestaurantPassword(
            input.new_password,
            account.user_id,
            this.config.get('JWT_SECRET', { infer: true }),
          ),
          manager,
        );
      }
      await this.revokeAll(account.user_id, manager);
      await manager.getRepository(AuthChallenge).update(
        {
          user_id: account.user_id,
          purpose: 'Password_Reset',
          consumed_at: IsNull(),
        },
        { consumed_at: new Date() },
      );
    });
    this.userRevokedHook?.(actor.userId);
  }
  private async assertLiveSession(
    actor: AuthActor,
    manager: EntityManager,
  ): Promise<void> {
    const session = await manager
      .getRepository(AuthSession)
      .findOneBy({ session_id: actor.sessionId, user_id: actor.userId });
    if (!session || session.revoked_at || session.expires_at <= new Date())
      this.unauthorized();
  }

  async me(actor: AuthActor) {
    const account = await this.users.byId(actor.userId);
    if (!account) this.unauthorized();
    this.checkAccount(account);
    return this.userData(account);
  }
  async patchMe(actor: AuthActor, input: PatchMeDto) {
    const account = await this.db.transaction(async (manager) => {
      const current = await this.users.byId(actor.userId, manager, true);
      if (!current) this.unauthorized();
      this.checkAccount(current);
      await this.assertLiveSession(actor, manager);
      if (current.role === 'Restaurant') {
        const profile = await this.restaurants.profile(
          current.user_id,
          manager,
        );
        if (profile?.activation_status !== 'Active')
          throw new ApiError(
            403,
            'RESTAURANT_NOT_ACTIVE',
            'Restaurant management is not active.',
          );
      }
      if (input.full_name !== undefined || input.phone !== undefined)
        await this.users.update(
          current.user_id,
          {
            ...(input.full_name !== undefined
              ? { full_name: input.full_name }
              : {}),
            ...(input.phone !== undefined ? { phone_number: input.phone } : {}),
          },
          manager,
        );
      return (await this.users.byId(current.user_id, manager))!;
    });
    return this.userData(account);
  }

  private async executeCustomerDeletion(
    account: Account,
    manager: EntityManager,
    options?: { allowUnverified?: boolean },
  ): Promise<string | null> {
    if (account.role !== 'Customer') {
      throw new ApiError(
        403,
        'FORBIDDEN',
        'Only customer accounts can be self-deleted. Contact platform administration for business account closure.',
      );
    }

    await this.customers.lockForCart(account.user_id, manager, {
      allowUnverified: options?.allowUnverified,
    });
    const summary = this.customerOrderSummaryResolver
      ? await this.customerOrderSummaryResolver(account.user_id, manager)
      : await this.fallbackCustomerOrderSummary(account.user_id, manager);
    if (summary.activeCount > 0) {
      throw new ApiError(
        409,
        'ACTIVE_ORDER_EXISTS',
        'Complete or cancel your active orders before deleting your account.',
      );
    }

    const profile = await this.customers.profile(account.user_id, manager);
    const avatarUrl = profile?.cus_avatar_url ?? null;

    await this.cart.clearInTransaction(account.user_id, manager);
    await this.customers.deleteAllAddresses(account.user_id, manager);
    // Delete AuthSession before DeviceToken to match AuthCleanupService CASCADE lock order
    // (auth_sessions -> device_tokens) and avoid 40P01 deadlocks.
    await manager
      .getRepository(AuthSession)
      .delete({ user_id: account.user_id });
    await this.notifications.deleteAllForUser(account.user_id, manager);
    await manager
      .getRepository(AuthChallenge)
      .delete({ user_id: account.user_id });

    if (summary.totalCount === 0) {
      await this.customers.deleteProfile(account.user_id, manager);
      await this.users.deleteUser(account.user_id, manager);
    } else {
      await this.customers.setAvatar(account.user_id, null, manager);
      const suffix = randomBytes(6).toString('hex');
      await this.users.update(
        account.user_id,
        {
          full_name: 'Deleted Account',
          email: `deleted-${account.user_id}-${suffix}@deleted.akeela.invalid`,
          phone_number: `del-${account.user_id}`,
          password_hash: '!deleted!',
          is_active: false,
          email_verified_at: null,
          deleted_at: new Date(),
        },
        manager,
      );
    }

    return avatarUrl;
  }

  async deleteMe(actor: AuthActor, input: DeleteMeDto): Promise<void> {
    if (actor.role !== 'Customer') {
      throw new ApiError(
        403,
        'FORBIDDEN',
        'Only customer accounts can be self-deleted. Contact platform administration for business account closure.',
      );
    }
    // Verify current password outside the DB transaction so no pool connection
    // or pessimistic row lock is held during scrypt verification.
    const candidate = await this.users.byId(
      actor.userId,
      undefined,
      false,
      true,
    );
    if (!candidate) this.unauthorized();
    if (candidate.role !== 'Customer') {
      throw new ApiError(
        403,
        'FORBIDDEN',
        'Only customer accounts can be self-deleted. Contact platform administration for business account closure.',
      );
    }
    if (
      !(await this.crypto.verifyPassword(
        input.password,
        candidate.password_hash,
      ))
    )
      this.unauthorized();

    const previousAvatarUrl = await this.db.transaction(async (manager) => {
      const account = await this.users.byId(actor.userId, manager, true, true);
      if (!account || account.password_hash !== candidate.password_hash)
        this.unauthorized();
      await this.assertLiveSession(actor, manager);
      this.checkAccount(account);
      return this.executeCustomerDeletion(account, manager);
    });

    this.userRevokedHook?.(actor.userId);
    if (previousAvatarUrl) {
      await this.imagesCleanup?.deleteManagedImageIfUnreferenced(
        previousAvatarUrl,
      );
    }
  }

  async deleteAccountByCredentials(input: DeleteAccountDto): Promise<void> {
    const candidate = await this.users.byEmail(input.email);
    const valid = await this.crypto.verifyPassword(
      input.password,
      candidate?.password_hash ?? null,
    );
    if (!candidate || !valid) this.unauthorized();
    if (!candidate.is_active || candidate.deleted_at !== null) {
      throw new ApiError(403, 'FORBIDDEN', 'This account is inactive.');
    }
    if (candidate.role !== 'Customer') {
      throw new ApiError(
        403,
        'FORBIDDEN',
        'Only customer accounts can be self-deleted. Contact platform administration for business account closure.',
      );
    }

    const previousAvatarUrl = await this.db.transaction(async (manager) => {
      const account = await this.users.byId(
        candidate.user_id,
        manager,
        true,
        true,
      );
      if (!account || account.password_hash !== candidate.password_hash)
        this.unauthorized();
      if (!account.is_active || account.deleted_at !== null) {
        throw new ApiError(403, 'FORBIDDEN', 'This account is inactive.');
      }
      return this.executeCustomerDeletion(account, manager, {
        allowUnverified: true,
      });
    });

    this.userRevokedHook?.(candidate.user_id);
    if (previousAvatarUrl) {
      await this.imagesCleanup?.deleteManagedImageIfUnreferenced(
        previousAvatarUrl,
      );
    }
  }

  private async fallbackCustomerOrderSummary(
    customerId: string,
    manager: EntityManager,
  ): Promise<{ activeCount: number; totalCount: number }> {
    const [row] = (await manager.query(
      `SELECT
        COUNT(*)::int AS total_count,
        COUNT(*) FILTER (WHERE status IN ('Pending', 'Accepted', 'Picked_Up'))::int AS active_count
       FROM orders
       WHERE customer_id = $1`,
      [customerId],
    )) as Array<{
      total_count: number | string;
      active_count: number | string;
    }>;
    return {
      totalCount: Number(row?.total_count ?? 0),
      activeCount: Number(row?.active_count ?? 0),
    };
  }

  async createAccountByAdmin(input: {
    full_name: string;
    email: string;
    phone: string;
    password: string;
    role: 'Delivery_Company' | 'Admin';
    profile?: {
      company_name: string;
      company_phone: string;
      company_email?: string | null;
      company_address: string;
      is_active?: boolean;
    };
  }) {
    if (input.role === 'Admin') {
      throw new ApiError(
        409,
        'CONFLICT',
        'An Admin account already exists. Only one Admin is permitted and must be created via CLI.',
      );
    }
    const email = input.email.trim().toLowerCase();
    const passwordHash = await this.crypto.hashPassword(input.password);
    const account = await this.db.transaction(async (manager) => {
      const created = await this.users.create(
        {
          full_name: input.full_name,
          email,
          phone_number: input.phone,
          password_hash: passwordHash,
          role: input.role,
        },
        manager,
      );
      if (input.role === 'Delivery_Company' && input.profile) {
        await this.delivery.create(created.user_id, input.profile, manager);
      }
      return created;
    });
    return this.userData(account);
  }

  async getProfileFor(account: Account, manager?: EntityManager) {
    return account.role === 'Customer'
      ? await this.customers.profile(account.user_id, manager)
      : account.role === 'Restaurant'
        ? await this.restaurants.profile(account.user_id, manager)
        : account.role === 'Delivery_Company'
          ? await this.delivery.profile(account.user_id, manager)
          : await this.users.adminProfile(account.user_id, manager);
  }

  async getProfilesFor(
    accounts: Account[],
    manager?: EntityManager,
  ): Promise<Map<string, unknown>> {
    const customerIds: string[] = [];
    const restaurantIds: string[] = [];
    const companyIds: string[] = [];
    const adminIds: string[] = [];
    for (const account of accounts) {
      if (account.role === 'Customer') customerIds.push(account.user_id);
      else if (account.role === 'Restaurant')
        restaurantIds.push(account.user_id);
      else if (account.role === 'Delivery_Company')
        companyIds.push(account.user_id);
      else adminIds.push(account.user_id);
    }
    const [customers, restaurants, companies, admins] = await Promise.all([
      this.customers.profilesByUserIds(customerIds, manager),
      this.restaurants.profilesByUserIds(restaurantIds, manager),
      this.delivery.profilesByUserIds(companyIds, manager),
      this.users.adminProfilesByIds(adminIds, manager),
    ]);
    const result = new Map<string, unknown>();
    for (const account of accounts) {
      result.set(
        account.user_id,
        account.role === 'Customer'
          ? (customers.get(account.user_id) ?? null)
          : account.role === 'Restaurant'
            ? (restaurants.get(account.user_id) ?? null)
            : account.role === 'Delivery_Company'
              ? (companies.get(account.user_id) ?? null)
              : (admins.get(account.user_id) ?? null),
      );
    }
    return result;
  }

  async userData(account: Account) {
    const profile = await this.getProfileFor(account);
    return {
      user_id: account.user_id,
      full_name: account.full_name,
      email: account.email,
      phone: account.phone_number,
      role: account.role,
      is_active: account.is_active,
      email_verified_at: account.email_verified_at,
      deleted_at: account.deleted_at ?? null,
      profile,
      created_at: account.created_at,
      updated_at: account.updated_at,
    };
  }
}
