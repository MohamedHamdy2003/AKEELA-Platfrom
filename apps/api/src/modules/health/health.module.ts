import { Controller, Get, Module } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { PublicRoute } from '../../common/http/public-route.decorator';
import { ApiError, reply } from '../../common/http/api-error';

const READY_CACHE_MS = 1_500;

@Controller('health')
@PublicRoute()
export class HealthController {
  private lastReadyAt = 0;
  private inflightCheck: Promise<void> | null = null;

  constructor(private readonly db: DataSource) {}

  @Get('live')
  live() {
    return reply({ status: 'ok', checked_at: new Date() });
  }

  @Get('ready')
  async ready() {
    const now = Date.now();
    if (now - this.lastReadyAt >= READY_CACHE_MS) {
      if (!this.inflightCheck) {
        this.inflightCheck = this.db
          .query('SELECT 1')
          .then(() => {
            this.lastReadyAt = Date.now();
          })
          .finally(() => {
            this.inflightCheck = null;
          });
      }
      try {
        await this.inflightCheck;
      } catch {
        this.lastReadyAt = 0;
        throw new ApiError(503, 'NOT_READY', 'Database is unavailable.');
      }
    }
    return reply({ status: 'ok', checked_at: new Date() });
  }
}

@Module({ controllers: [HealthController] })
export class HealthModule {}
