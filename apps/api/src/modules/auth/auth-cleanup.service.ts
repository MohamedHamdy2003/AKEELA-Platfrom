import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { Environment } from '../../config/environment';

const FIRST_RUN_DELAY_MS = 5 * 60 * 1000;
const RUN_INTERVAL_MS = 24 * 60 * 60 * 1000;
const SESSION_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
const CHALLENGE_RETENTION_MS = 24 * 60 * 60 * 1000;
const CLEANUP_BATCH_SIZE = 1_000;
const MAX_BATCHES_PER_TABLE = 50;

@Injectable()
export class AuthCleanupService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AuthCleanupService.name);
  private timer?: NodeJS.Timeout;
  private stopped = false;

  constructor(
    private readonly db: DataSource,
    private readonly config: ConfigService<Environment, true>,
  ) {}

  onModuleInit(): void {
    if (this.config.get('NODE_ENV', { infer: true }) === 'test') return;
    this.timer = setTimeout(() => {
      if (this.stopped) return;
      void this.cleanupExpired();
      this.timer = setInterval(() => {
        void this.cleanupExpired();
      }, RUN_INTERVAL_MS);
      this.timer.unref?.();
    }, FIRST_RUN_DELAY_MS);
    this.timer.unref?.();
  }

  onModuleDestroy(): void {
    this.stopped = true;
    if (this.timer) {
      clearTimeout(this.timer);
      clearInterval(this.timer);
    }
  }

  private async deleteBatched(sql: string, params: unknown[]): Promise<number> {
    let total = 0;
    for (let i = 0; i < MAX_BATCHES_PER_TABLE; i += 1) {
      if (this.stopped) break;
      const rows = (await this.db.query(sql, [
        ...params,
        CLEANUP_BATCH_SIZE,
      ])) as Array<{ deleted: number }>;
      const count = Number(rows[0]?.deleted ?? 0);
      total += count;
      if (count < CLEANUP_BATCH_SIZE) break;
    }
    return total;
  }

  async cleanupExpired(): Promise<{ sessions: number; challenges: number }> {
    if (this.stopped) return { sessions: 0, challenges: 0 };
    try {
      const sessionCutoff = new Date(Date.now() - SESSION_RETENTION_MS);
      const challengeCutoff = new Date(Date.now() - CHALLENGE_RETENTION_MS);
      // Run batched deletes sequentially under 10s statement_timeout so large
      // backlogs always make incremental progress without overlapping 40P01 deadlocks.
      const expiredSessions = await this.deleteBatched(
        `WITH batch AS (
           SELECT ctid FROM auth_sessions WHERE expires_at < $1 LIMIT $2
         ), del AS (
           DELETE FROM auth_sessions WHERE ctid IN (SELECT ctid FROM batch) RETURNING 1
         )
         SELECT COUNT(*)::int AS deleted FROM del`,
        [sessionCutoff],
      );
      const revokedSessions = await this.deleteBatched(
        `WITH batch AS (
           SELECT ctid FROM auth_sessions WHERE revoked_at IS NOT NULL AND revoked_at < $1 LIMIT $2
         ), del AS (
           DELETE FROM auth_sessions WHERE ctid IN (SELECT ctid FROM batch) RETURNING 1
         )
         SELECT COUNT(*)::int AS deleted FROM del`,
        [sessionCutoff],
      );
      const challenges = await this.deleteBatched(
        `WITH batch AS (
           SELECT ctid FROM auth_challenges WHERE expires_at < $1 LIMIT $2
         ), del AS (
           DELETE FROM auth_challenges WHERE ctid IN (SELECT ctid FROM batch) RETURNING 1
         )
         SELECT COUNT(*)::int AS deleted FROM del`,
        [challengeCutoff],
      );
      const sessions = expiredSessions + revokedSessions;
      if (sessions > 0 || challenges > 0) {
        this.logger.log(
          `Cleaned ${sessions} expired/revoked session(s) and ${challenges} expired challenge(s).`,
        );
      }
      return { sessions, challenges };
    } catch (error) {
      this.logger.error(`Auth cleanup failed: ${String(error)}`);
      return { sessions: 0, challenges: 0 };
    }
  }
}
