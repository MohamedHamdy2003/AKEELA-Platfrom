import { Injectable, Logger } from '@nestjs/common';
import { DataSource, EntityManager, In } from 'typeorm';
import { ApiError } from '../../common/http/api-error';
import { AuthActor } from '../../common/http/current-actor.decorator';
import { Semaphore } from '../../common/concurrency';
import { FixedWindowRateLimiter } from '../../common/http/fixed-window-rate-limiter';
import { UsersService } from '../users/users.service';
import { RestaurantsService } from '../restaurants/restaurants.service';
import { DeliveryService } from '../delivery/delivery.service';
import { Order, OrderStatus } from '../orders/entities/order.entity';
import { DeviceToken } from './entities/device-token.entity';
import { FcmClient } from './fcm.client';
import {
  AdminSendNotificationDto,
  RegisterDeviceTokenDto,
} from './notifications.dto';

const MAX_TOKENS_PER_USER = 15;
const ORDER_SEND_CONCURRENCY = 8;
const BROADCAST_SEND_CONCURRENCY = 6;
const ROLE_BATCH_SIZE = 1000;
const SYNC_BROADCAST_TOKEN_CAP = 50;
const ADMIN_BROADCAST_LIMIT = 20;
const ADMIN_BROADCAST_WINDOW_MS = 5 * 60 * 1000;
const RESERVED_FCM_DATA_KEYS = new Set([
  'from',
  'notification',
  'message_type',
]);

export interface PushPayload {
  title: string;
  body: string;
  data?: Record<string, string>;
}

export interface DispatchSummary {
  fcm_configured: boolean;
  targeted_users: number;
  targeted_tokens: number;
  sent: number;
  failed: number;
  pruned_tokens: number;
}

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);
  private readonly orderSemaphore = new Semaphore(ORDER_SEND_CONCURRENCY, 256);
  private readonly broadcastSemaphore = new Semaphore(
    BROADCAST_SEND_CONCURRENCY,
    512,
  );
  private readonly adminSendLimiter = new FixedWindowRateLimiter(1_000);

  constructor(
    private readonly db: DataSource,
    private readonly users: UsersService,
    private readonly restaurants: RestaurantsService,
    private readonly delivery: DeliveryService,
    private readonly fcm: FcmClient,
  ) {}

  private serializeToken(row: DeviceToken) {
    return {
      token_id: row.token_id,
      platform: row.platform,
      device_label: row.device_label,
      token_preview:
        row.fcm_token.length > 16
          ? `${row.fcm_token.slice(0, 8)}...${row.fcm_token.slice(-6)}`
          : row.fcm_token,
      last_seen_at: row.last_seen_at,
      created_at: row.created_at,
      updated_at: row.updated_at,
    };
  }

  private async assertActiveActor(actor: AuthActor) {
    const account = await this.users.byId(actor.userId);
    if (
      !account ||
      account.role !== actor.role ||
      !account.is_active ||
      !account.email_verified_at ||
      account.deleted_at !== null
    ) {
      throw new ApiError(
        403,
        'FORBIDDEN',
        'An active verified account is required.',
      );
    }
    return account;
  }

  async listOwnTokens(actor: AuthActor) {
    await this.assertActiveActor(actor);
    const rows = await this.db
      .getRepository(DeviceToken)
      .createQueryBuilder('dt')
      .leftJoin('auth_sessions', 's', 's.session_id = dt.session_id')
      .where('dt.user_id = :userId', { userId: actor.userId })
      .andWhere(
        '(dt.session_id IS NULL OR (s.revoked_at IS NULL AND s.expires_at > NOW()))',
      )
      .orderBy('dt.last_seen_at', 'DESC')
      .addOrderBy('dt.token_id', 'DESC')
      .getMany();
    return rows.map((row) => this.serializeToken(row));
  }

  async registerToken(actor: AuthActor, input: RegisterDeviceTokenDto) {
    const saved = await this.db.transaction(async (manager) => {
      // Lock user row first to serialize concurrent token cap pruning and account deletion/deactivation.
      const account = await this.users.byId(
        actor.userId,
        manager,
        'no_key_update',
      );
      if (
        !account ||
        account.role !== actor.role ||
        !account.is_active ||
        !account.email_verified_at ||
        account.deleted_at !== null
      ) {
        throw new ApiError(
          403,
          'FORBIDDEN',
          'An active verified account is required.',
        );
      }

      const [liveSession] = (await manager.query(
        `SELECT 1 AS ok
         FROM auth_sessions
         WHERE session_id = $1
           AND user_id = $2
           AND revoked_at IS NULL
           AND expires_at > NOW()`,
        [actor.sessionId, actor.userId],
      )) as Array<{ ok: number }>;
      if (!liveSession) {
        throw new ApiError(
          401,
          'UNAUTHENTICATED',
          'Invalid or expired credentials.',
        );
      }

      const repo = manager.getRepository(DeviceToken);
      const now = new Date();
      const hasLabel = input.device_label !== undefined;
      const normalizedLabel = hasLabel ? input.device_label || null : null;
      const [row] = (await manager.query(
        `INSERT INTO device_tokens (user_id, session_id, fcm_token, platform, device_label, last_seen_at)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (fcm_token) DO UPDATE SET
           user_id = EXCLUDED.user_id,
           session_id = EXCLUDED.session_id,
           platform = EXCLUDED.platform,
           device_label = CASE
             WHEN device_tokens.user_id IS DISTINCT FROM EXCLUDED.user_id OR $7::boolean
               THEN EXCLUDED.device_label
             ELSE device_tokens.device_label
           END,
           last_seen_at = EXCLUDED.last_seen_at,
           updated_at = NOW()
         RETURNING *`,
        [
          actor.userId,
          actor.sessionId,
          input.fcm_token,
          input.platform,
          normalizedLabel,
          now,
          hasLabel,
        ],
      )) as DeviceToken[];

      // Remove tokens tied to already revoked or expired sessions first so stale
      // sessions never evict active mobile devices under MAX_TOKENS_PER_USER.
      await manager.query(
        `DELETE FROM device_tokens dt
         USING auth_sessions s
         WHERE dt.user_id = $1
           AND dt.session_id = s.session_id
           AND (s.revoked_at IS NOT NULL OR s.expires_at <= NOW())`,
        [actor.userId],
      );

      // Enforce per-user active device token cap by pruning oldest excess tokens.
      const userTokens = await repo.find({
        select: { token_id: true },
        where: { user_id: actor.userId },
        order: { last_seen_at: 'DESC', token_id: 'DESC' },
      });
      if (userTokens.length > MAX_TOKENS_PER_USER) {
        const excessIds = userTokens
          .slice(MAX_TOKENS_PER_USER)
          .map((t) => t.token_id);
        await repo.delete({ token_id: In(excessIds) });
      }
      return row!;
    });
    return this.serializeToken(saved);
  }

  async unregisterToken(actor: AuthActor, tokenId: string): Promise<void> {
    await this.assertActiveActor(actor);
    if (
      !/^[1-9]\d{0,18}$/.test(tokenId) ||
      BigInt(tokenId) > 9223372036854775807n
    ) {
      throw new ApiError(404, 'NOT_FOUND', 'Device token not found.');
    }
    const result = await this.db
      .getRepository(DeviceToken)
      .delete({ token_id: tokenId, user_id: actor.userId });
    if (!result.affected) {
      throw new ApiError(404, 'NOT_FOUND', 'Device token not found.');
    }
  }

  async deleteAllForUser(
    userId: string,
    manager: EntityManager,
  ): Promise<void> {
    await manager.getRepository(DeviceToken).delete({ user_id: userId });
  }

  private async pruneDeadTokens(deadTokenIds: string[]): Promise<void> {
    const repo = this.db.getRepository(DeviceToken);
    for (let i = 0; i < deadTokenIds.length; i += 500) {
      await repo
        .delete({ token_id: In(deadTokenIds.slice(i, i + 500)) })
        .catch(() => undefined);
    }
  }

  private async dispatchBatch(
    tokens: DeviceToken[],
    payload: PushPayload,
    semaphore: Semaphore,
    workerLimit: number,
  ): Promise<{ sent: number; failed: number; pruned: number }> {
    if (!tokens.length || !this.fcm.isConfigured) {
      return { sent: 0, failed: 0, pruned: 0 };
    }
    let sent = 0;
    let failed = 0;
    let cursor = 0;
    const deadTokenIds: string[] = [];

    const workerCount = Math.min(workerLimit, tokens.length);
    await Promise.all(
      Array.from({ length: workerCount }, async () => {
        while (cursor < tokens.length) {
          const row = tokens[cursor++]!;
          await semaphore.run(async () => {
            const result = await this.fcm.send({
              token: row.fcm_token,
              title: payload.title,
              body: payload.body,
              data: payload.data,
            });
            if (result.ok) {
              sent += 1;
            } else {
              failed += 1;
              if (result.unregister) {
                deadTokenIds.push(row.token_id);
              }
            }
          });
        }
      }),
    );

    if (deadTokenIds.length) {
      await this.pruneDeadTokens(deadTokenIds);
    }
    return { sent, failed, pruned: deadTokenIds.length };
  }

  private async dispatchTokens(
    tokens: DeviceToken[],
    targetedUsers: number,
    payload: PushPayload,
    semaphore: Semaphore,
    workerLimit = ORDER_SEND_CONCURRENCY,
  ): Promise<DispatchSummary> {
    if (!tokens.length || !this.fcm.isConfigured) {
      return {
        fcm_configured: this.fcm.isConfigured,
        targeted_users: targetedUsers,
        targeted_tokens: tokens.length,
        sent: 0,
        failed: 0,
        pruned_tokens: 0,
      };
    }

    const { sent, failed, pruned } = await this.dispatchBatch(
      tokens,
      payload,
      semaphore,
      workerLimit,
    );

    return {
      fcm_configured: true,
      targeted_users: targetedUsers,
      targeted_tokens: tokens.length,
      sent,
      failed,
      pruned_tokens: pruned,
    };
  }

  async sendToUsers(
    userIds: string[],
    payload: PushPayload,
    semaphore: Semaphore = this.orderSemaphore,
  ): Promise<DispatchSummary> {
    const uniqueUserIds = [...new Set(userIds.filter(Boolean))];
    if (!uniqueUserIds.length) {
      return {
        fcm_configured: this.fcm.isConfigured,
        targeted_users: 0,
        targeted_tokens: 0,
        sent: 0,
        failed: 0,
        pruned_tokens: 0,
      };
    }

    let eligibleUsers = 0;
    const tokens: DeviceToken[] = [];
    for (let i = 0; i < uniqueUserIds.length; i += 5000) {
      const slice = uniqueUserIds.slice(i, i + 5000);
      const [countRow] = (await this.db.query(
        `SELECT COUNT(*)::int AS count
         FROM users
         WHERE user_id = ANY($1::bigint[])
           AND is_active = true
           AND email_verified_at IS NOT NULL
           AND deleted_at IS NULL`,
        [slice],
      )) as Array<{ count: number }>;
      eligibleUsers += Number(countRow?.count ?? 0);

      const batch = await this.db
        .getRepository(DeviceToken)
        .createQueryBuilder('dt')
        .innerJoin(
          'users',
          'u',
          'u.user_id = dt.user_id AND u.is_active = true AND u.email_verified_at IS NOT NULL AND u.deleted_at IS NULL',
        )
        .leftJoin('auth_sessions', 's', 's.session_id = dt.session_id')
        .where('dt.user_id IN (:...ids)', { ids: slice })
        .andWhere(
          '(dt.session_id IS NULL OR (s.revoked_at IS NULL AND s.expires_at > NOW()))',
        )
        .getMany();
      tokens.push(...batch);
    }

    return this.dispatchTokens(tokens, eligibleUsers, payload, semaphore);
  }

  private async fetchRoleTokenPage(
    role: 'Customer' | 'Restaurant' | 'Delivery_Company' | 'Admin',
    afterTokenId: string,
    limit: number,
  ): Promise<DeviceToken[]> {
    return this.db
      .getRepository(DeviceToken)
      .createQueryBuilder('dt')
      .innerJoin(
        'users',
        'u',
        'u.user_id = dt.user_id AND u.role = :role AND u.is_active = true AND u.email_verified_at IS NOT NULL AND u.deleted_at IS NULL',
        { role },
      )
      .leftJoin('auth_sessions', 's', 's.session_id = dt.session_id')
      .where('dt.token_id > :afterTokenId', { afterTokenId })
      .andWhere(
        '(dt.session_id IS NULL OR (s.revoked_at IS NULL AND s.expires_at > NOW()))',
      )
      .orderBy('dt.token_id', 'ASC')
      .take(limit)
      .getMany();
  }

  private async runRoleBroadcastInBatches(
    role: 'Customer' | 'Restaurant' | 'Delivery_Company' | 'Admin',
    payload: PushPayload,
  ): Promise<{ sent: number; failed: number; pruned: number }> {
    let lastTokenId = '0';
    let sent = 0;
    let failed = 0;
    let pruned = 0;
    while (true) {
      const page = await this.fetchRoleTokenPage(
        role,
        lastTokenId,
        ROLE_BATCH_SIZE,
      );
      if (!page.length) break;
      lastTokenId = page[page.length - 1]!.token_id;
      const result = await this.dispatchBatch(
        page,
        payload,
        this.broadcastSemaphore,
        BROADCAST_SEND_CONCURRENCY,
      );
      sent += result.sent;
      failed += result.failed;
      pruned += result.pruned;
      if (page.length < ROLE_BATCH_SIZE) break;
    }
    return { sent, failed, pruned };
  }

  private async sendToRole(
    role: 'Customer' | 'Restaurant' | 'Delivery_Company' | 'Admin',
    payload: PushPayload,
  ): Promise<DispatchSummary> {
    const [{ count }] = (await this.db.query(
      `SELECT COUNT(*)::int AS count
       FROM users
       WHERE role = $1
         AND is_active = true
         AND email_verified_at IS NOT NULL
         AND deleted_at IS NULL`,
      [role],
    )) as [{ count: number }];
    const targetedUsers = Number(count ?? 0);
    if (!targetedUsers) {
      return {
        fcm_configured: this.fcm.isConfigured,
        targeted_users: 0,
        targeted_tokens: 0,
        sent: 0,
        failed: 0,
        pruned_tokens: 0,
      };
    }

    const [{ token_count }] = (await this.db.query(
      `SELECT COUNT(*)::int AS token_count
       FROM device_tokens dt
       INNER JOIN users u
         ON u.user_id = dt.user_id
        AND u.role = $1
        AND u.is_active = true
        AND u.email_verified_at IS NOT NULL
        AND u.deleted_at IS NULL
       LEFT JOIN auth_sessions s ON s.session_id = dt.session_id
       WHERE dt.session_id IS NULL
          OR (s.revoked_at IS NULL AND s.expires_at > NOW())`,
      [role],
    )) as [{ token_count: number }];
    const targetedTokens = Number(token_count ?? 0);

    if (!targetedTokens || !this.fcm.isConfigured) {
      return {
        fcm_configured: this.fcm.isConfigured,
        targeted_users: targetedUsers,
        targeted_tokens: targetedTokens,
        sent: 0,
        failed: 0,
        pruned_tokens: 0,
      };
    }

    if (targetedTokens > SYNC_BROADCAST_TOKEN_CAP) {
      // Stream large role broadcasts in background batches so HTTP returns well under
      // reverse-proxy timeouts and order pushes stay isolated on orderSemaphore.
      void this.runRoleBroadcastInBatches(role, payload)
        .then((stats) => {
          this.logger.log(
            `Async role broadcast (${role}) finished: sent=${stats.sent}, failed=${stats.failed}, pruned=${stats.pruned}.`,
          );
        })
        .catch((error) => {
          this.logger.warn(
            `Async role broadcast (${role}) failed: ${String(error)}`,
          );
        });
      return {
        fcm_configured: true,
        targeted_users: targetedUsers,
        targeted_tokens: targetedTokens,
        sent: 0,
        failed: 0,
        pruned_tokens: 0,
      };
    }

    const result = await this.runRoleBroadcastInBatches(role, payload);
    return {
      fcm_configured: true,
      targeted_users: targetedUsers,
      targeted_tokens: targetedTokens,
      sent: result.sent,
      failed: result.failed,
      pruned_tokens: result.pruned,
    };
  }

  async notifyOrderEvent(
    event: 'order.created' | 'order.updated',
    order: Order,
    previousStatus?: OrderStatus,
  ): Promise<void> {
    if (!this.fcm.isConfigured) return;
    // Do not resend status-change push alerts when only driver_id changed on Picked_Up.
    if (event === 'order.updated' && previousStatus === order.status) return;
    try {
      const baseData: Record<string, string> = {
        type: event,
        order_id: order.order_id,
        status: order.status,
        rest_id: order.rest_id,
        company_id: order.company_id ?? '',
        driver_id: order.driver_id ?? '',
      };

      const [restaurant, company] = await Promise.all([
        this.restaurants.profileById(order.rest_id),
        order.company_id
          ? this.delivery.profileById(order.company_id)
          : Promise.resolve(null),
      ]);
      const restUserId = restaurant?.user_id ?? null;
      const companyUserId = company?.user_id ?? null;
      const restTitle = restaurant?.rest_title ?? 'المطعم';

      const dispatches: Array<Promise<unknown>> = [];

      if (event === 'order.created') {
        if (restUserId) {
          dispatches.push(
            this.sendToUsers([restUserId], {
              title: `طلب جديد #${order.order_id}`,
              body: `لديك طلب جديد بقيمة ${order.total_price} ج.م بانتظار المراجعة والقبول.`,
              data: baseData,
            }),
          );
        }
        const adminIds = await this.users.activeVerifiedIdsByRole('Admin');
        if (adminIds.length) {
          dispatches.push(
            this.sendToUsers(adminIds, {
              title: `طلب جديد #${order.order_id}`,
              body: `تم إنشاء طلب جديد لدى «${restTitle}» بقيمة ${order.total_price} ج.م.`,
              data: baseData,
            }),
          );
        }
      } else {
        switch (order.status) {
          case 'Accepted':
            dispatches.push(
              this.sendToUsers([order.customer_id], {
                title: `تم قبول طلبك #${order.order_id}`,
                body: `وافق «${restTitle}» على طلبك وجارٍ تحضيره الآن.`,
                data: baseData,
              }),
            );
            if (companyUserId) {
              dispatches.push(
                this.sendToUsers([companyUserId], {
                  title: `طلب جديد للتوصيل #${order.order_id}`,
                  body: `تم إسناد طلب من «${restTitle}» لشركتك وهو جاهز لتعيين سائق.`,
                  data: baseData,
                }),
              );
            }
            break;
          case 'Picked_Up':
            dispatches.push(
              this.sendToUsers([order.customer_id], {
                title: `طلبك في الطريق إليك #${order.order_id}`,
                body: `استلم السائق طلبك من «${restTitle}» وهو في طريقه إليك الآن.`,
                data: baseData,
              }),
            );
            break;
          case 'Delivered':
            dispatches.push(
              this.sendToUsers([order.customer_id], {
                title: `تم توصيل طلبك #${order.order_id}`,
                body: `بالهناء والشفاء! تم تسليم طلبك من «${restTitle}» بنجاح.`,
                data: baseData,
              }),
            );
            if (restUserId) {
              dispatches.push(
                this.sendToUsers([restUserId], {
                  title: `تم تسليم الطلب #${order.order_id}`,
                  body: `تم تسليم الطلب للعميل بنجاح.`,
                  data: baseData,
                }),
              );
            }
            break;
          case 'Rejected':
            dispatches.push(
              this.sendToUsers([order.customer_id], {
                title: `تعذّر قبول طلبك #${order.order_id}`,
                body: `اعتذر «${restTitle}» عن قبول الطلب حالياً.`,
                data: baseData,
              }),
            );
            break;
          case 'Cancelled':
            if (restUserId) {
              dispatches.push(
                this.sendToUsers([restUserId], {
                  title: `تم إلغاء الطلب #${order.order_id}`,
                  body: `قام العميل بإلغاء الطلب قبل بدء التحضير.`,
                  data: baseData,
                }),
              );
            }
            break;
          case 'Failed':
            dispatches.push(
              this.sendToUsers([order.customer_id], {
                title: `تعثّر توصيل الطلب #${order.order_id}`,
                body: `نعتذر، تعذّر إكمال توصيل طلبك. يرجى التواصل مع الدعم.`,
                data: baseData,
              }),
            );
            if (restUserId || companyUserId) {
              dispatches.push(
                this.sendToUsers(
                  [restUserId, companyUserId].filter((id): id is string =>
                    Boolean(id),
                  ),
                  {
                    title: `تعثّر الطلب #${order.order_id}`,
                    body: `تم تسجيل الطلب بحالة متعثر من الإدارة.`,
                    data: baseData,
                  },
                ),
              );
            }
            break;
          default:
            break;
        }
      }

      await Promise.all(dispatches);
    } catch (error) {
      this.logger.warn(
        `Push notification dispatch skipped for order ${order.order_id}: ${String(error)}`,
      );
    }
  }

  async adminSend(
    actor: AuthActor,
    input: AdminSendNotificationDto,
  ): Promise<DispatchSummary> {
    if (actor.role !== 'Admin') {
      throw new ApiError(403, 'FORBIDDEN', 'Admin access required.');
    }
    await this.assertActiveActor(actor);

    if (process.env.NODE_ENV !== 'test') {
      const rate = this.adminSendLimiter.consume(
        actor.userId,
        ADMIN_BROADCAST_LIMIT,
        ADMIN_BROADCAST_WINDOW_MS,
      );
      if (!rate.allowed) {
        throw new ApiError(
          429,
          'RATE_LIMITED',
          'Too many notification broadcasts. Try again in a few minutes.',
        );
      }
    }

    const hasUser = Boolean(input.user_id);
    const hasRole = Boolean(input.role);
    if (hasUser === hasRole) {
      throw new ApiError(
        422,
        'VALIDATION_ERROR',
        'Provide either user_id or role (not both).',
      );
    }

    const sanitizedData: Record<string, string> = {};
    if (input.data) {
      const entries = Object.entries(input.data);
      if (entries.length > 20) {
        throw new ApiError(
          422,
          'VALIDATION_ERROR',
          'data cannot contain more than 20 entries.',
        );
      }
      for (const [k, v] of entries) {
        const lower = k.toLowerCase();
        if (
          typeof v !== 'string' ||
          k.length === 0 ||
          k.length > 64 ||
          v.length > 256 ||
          RESERVED_FCM_DATA_KEYS.has(lower) ||
          lower.startsWith('google.') ||
          lower.startsWith('gcm.')
        ) {
          throw new ApiError(
            422,
            'VALIDATION_ERROR',
            'Each data entry must have a non-empty non-reserved string key (<= 64 chars) and string value (<= 256 chars).',
          );
        }
        sanitizedData[k] = v;
      }
    }

    const payload: PushPayload = {
      title: input.title,
      body: input.body,
      data: Object.keys(sanitizedData).length ? sanitizedData : undefined,
    };

    if (input.user_id) {
      const target = await this.users.byId(input.user_id);
      if (!target || target.deleted_at !== null) {
        throw new ApiError(404, 'NOT_FOUND', 'Target user not found.');
      }
      return this.sendToUsers(
        [target.user_id],
        payload,
        this.broadcastSemaphore,
      );
    }
    return this.sendToRole(input.role!, payload);
  }
}
