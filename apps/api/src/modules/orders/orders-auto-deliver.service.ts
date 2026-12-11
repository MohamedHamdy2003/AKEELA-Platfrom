import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { Environment } from '../../config/environment';
import { Order } from './entities/order.entity';
import { OrderEventsGateway } from './order-events.gateway';
import { NotificationsService } from '../notifications/notifications.service';

const BATCH_SIZE = 100;
const MAX_BATCHES_PER_TICK = 10;

/** Auto-deliver orders that have been in Picked_Up status for ≥ 90 minutes. */
@Injectable()
export class OrdersAutoDeliverService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(OrdersAutoDeliverService.name);
  private timer?: NodeJS.Timeout;
  private inProgress = false;
  private stopped = false;

  constructor(
    private readonly db: DataSource,
    private readonly events: OrderEventsGateway,
    private readonly notifications: NotificationsService,
    private readonly config: ConfigService<Environment, true>,
  ) {}

  onModuleInit() {
    if (this.config.get('NODE_ENV', { infer: true }) === 'test') return;
    // Check every 5 minutes; first run after 1 minute to let the app warm up.
    this.timer = setTimeout(() => {
      if (this.stopped) return;
      void this.autoDeliver();
      this.timer = setInterval(
        () => {
          void this.autoDeliver();
        },
        5 * 60 * 1000,
      );
      this.timer.unref?.();
    }, 60 * 1000);
    this.timer.unref?.();
  }

  onModuleDestroy() {
    this.stopped = true;
    if (this.timer) {
      clearTimeout(this.timer);
      clearInterval(this.timer);
    }
  }

  private async deliverSingleOrder(
    orderId: string,
    cutoff: Date,
  ): Promise<Order | null> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.db.transaction('SERIALIZABLE', async (m) => {
          const locked = await m
            .getRepository(Order)
            .createQueryBuilder('o')
            .where('o.order_id = :id', { id: orderId })
            .andWhere("o.status = 'Picked_Up'")
            .andWhere('COALESCE(o.picked_up_at, o.updated_at) <= :cutoff', {
              cutoff,
            })
            .setLock('pessimistic_write')
            .getOne();
          if (!locked) return null; // already transitioned by another operation
          locked.status = 'Delivered';
          return m.getRepository(Order).save(locked);
        });
      } catch (err) {
        const code = (err as { driverError?: { code?: string } }).driverError
          ?.code;
        if (!['40001', '40P01'].includes(code ?? '') || attempt >= 2) {
          throw err;
        }
      }
    }
  }

  async autoDeliver(): Promise<void> {
    if (this.inProgress || this.stopped) return;
    this.inProgress = true;
    try {
      const cutoff = new Date(Date.now() - 90 * 60 * 1000);
      const repo = this.db.getRepository(Order);

      for (let batch = 0; batch < MAX_BATCHES_PER_TICK; batch++) {
        if (this.stopped) break;
        const stale = await repo
          .createQueryBuilder('o')
          .select(['o.order_id'])
          .where("o.status = 'Picked_Up'")
          .andWhere('COALESCE(o.picked_up_at, o.updated_at) <= :cutoff', {
            cutoff,
          })
          .orderBy('COALESCE(o.picked_up_at, o.updated_at)', 'ASC')
          .skip(0)
          .take(BATCH_SIZE)
          .getMany();

        if (!stale.length) break;

        this.logger.log(
          `Auto-delivering ${stale.length} stale Picked_Up order(s).`,
        );

        let progressed = 0;
        for (const order of stale) {
          if (this.stopped) break;
          try {
            const saved = await this.deliverSingleOrder(order.order_id, cutoff);
            if (!saved) continue;
            progressed += 1;
            void this.events
              .notify('order.updated', saved)
              .catch(() => this.events.reportFailure());
            void this.notifications.notifyOrderEvent(
              'order.updated',
              saved,
              'Picked_Up',
            );
          } catch (err) {
            this.logger.warn(
              `Failed to auto-deliver order ${order.order_id}: ${String(err)}`,
            );
          }
        }
        if (stale.length < BATCH_SIZE || progressed === 0) break;
      }
    } catch (err) {
      this.logger.error(`Auto-deliver scan failed: ${String(err)}`);
    } finally {
      this.inProgress = false;
    }
  }
}
