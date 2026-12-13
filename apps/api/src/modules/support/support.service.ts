import { Injectable } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { ApiError } from '../../common/http/api-error';
import { AuthActor } from '../../common/http/current-actor.decorator';
import { UsersService } from '../users/users.service';
import { SupportPhone } from './entities/support-phone.entity';
import {
  CreateSupportPhoneDto,
  E164_PHONE_PATTERN,
  ListAdminSupportPhonesQuery,
  UpdateSupportPhoneDto,
} from './support.dto';

export interface SupportPhoneView {
  phone_id: string;
  label: string;
  phone_number: string;
  has_whatsapp: boolean;
  working_hours: string | null;
  display_order: number;
  is_active: boolean;
  created_at: Date;
  updated_at: Date;
}

const PUBLIC_CACHE_TTL_MS = 30_000;

@Injectable()
export class SupportService {
  private publicCache: { expiresAt: number; value: SupportPhoneView[] } | null =
    null;

  constructor(
    private readonly db: DataSource,
    private readonly users: UsersService,
  ) {}

  invalidatePublicCache(): void {
    this.publicCache = null;
  }

  private serialize(row: SupportPhone): SupportPhoneView {
    return {
      phone_id: row.phone_id,
      label: row.label,
      phone_number: row.phone_number,
      has_whatsapp: row.has_whatsapp,
      working_hours: row.working_hours ?? null,
      display_order: row.display_order,
      is_active: row.is_active,
      created_at: row.created_at,
      updated_at: row.updated_at,
    };
  }

  private assertWhatsappCompatible(
    phoneNumber: string,
    hasWhatsapp: boolean,
  ): void {
    if (hasWhatsapp && !E164_PHONE_PATTERN.test(phoneNumber)) {
      throw new ApiError(
        422,
        'VALIDATION_ERROR',
        'WhatsApp requires an international phone number starting with +.',
        {
          has_whatsapp: [
            'WhatsApp requires an international phone number starting with +.',
          ],
        },
      );
    }
  }

  private async assertActiveAdmin(
    actor: AuthActor,
    manager: EntityManager,
    lock = true,
  ): Promise<void> {
    if (actor.role !== 'Admin') {
      throw new ApiError(403, 'FORBIDDEN', 'Admin access required.');
    }
    if (!lock) return;
    const account = await this.users.byId(actor.userId, manager, 'share');
    if (
      !account ||
      account.role !== 'Admin' ||
      !account.is_active ||
      !account.email_verified_at ||
      account.deleted_at !== null
    ) {
      throw new ApiError(
        403,
        'FORBIDDEN',
        'An active verified Admin account is required.',
      );
    }
  }

  private async normalizeOrder(
    manager: EntityManager,
    movedPhoneId?: string,
    targetOrder?: number,
  ): Promise<void> {
    const repo = manager.getRepository(SupportPhone);
    const all = await repo
      .createQueryBuilder('sp')
      .orderBy('sp.display_order', 'ASC')
      .addOrderBy('sp.phone_id', 'ASC')
      .setLock('pessimistic_write')
      .getMany();

    if (movedPhoneId !== undefined && targetOrder !== undefined) {
      const idx = all.findIndex((item) => item.phone_id === movedPhoneId);
      if (idx !== -1) {
        const [moved] = all.splice(idx, 1);
        const clamped = Math.max(1, Math.min(targetOrder, all.length + 1));
        all.splice(clamped - 1, 0, moved!);
      }
    }

    const toSave: SupportPhone[] = [];
    for (let i = 0; i < all.length; i += 1) {
      const expected = i + 1;
      if (all[i]!.display_order !== expected) {
        all[i]!.display_order = expected;
        toSave.push(all[i]!);
      }
    }
    if (toSave.length) {
      await repo.save(toSave);
    }
  }

  async listPublic(): Promise<SupportPhoneView[]> {
    const now = Date.now();
    if (this.publicCache && this.publicCache.expiresAt > now) {
      return this.publicCache.value;
    }

    const rows = await this.db.getRepository(SupportPhone).find({
      where: { is_active: true },
      order: { display_order: 'ASC', phone_id: 'ASC' },
    });
    const result = rows.map((row) => this.serialize(row));
    this.publicCache = {
      expiresAt: now + PUBLIC_CACHE_TTL_MS,
      value: result,
    };
    return result;
  }

  async listAdmin(
    actor: AuthActor,
    query: ListAdminSupportPhonesQuery = {},
  ): Promise<SupportPhoneView[]> {
    await this.assertActiveAdmin(actor, this.db.manager, false);
    const qb = this.db.getRepository(SupportPhone).createQueryBuilder('sp');
    if (query.is_active !== undefined) {
      qb.andWhere('sp.is_active = :active', { active: query.is_active });
    }
    const rows = await qb
      .orderBy('sp.display_order', 'ASC')
      .addOrderBy('sp.phone_id', 'ASC')
      .getMany();
    return rows.map((row) => this.serialize(row));
  }

  async create(
    actor: AuthActor,
    input: CreateSupportPhoneDto,
  ): Promise<SupportPhoneView> {
    const hasWhatsapp = input.has_whatsapp ?? false;
    this.assertWhatsappCompatible(input.phone_number, hasWhatsapp);

    const created = await this.db.transaction(async (manager) => {
      await this.assertActiveAdmin(actor, manager, true);
      const repo = manager.getRepository(SupportPhone);

      const existing = await repo.findOneBy({
        phone_number: input.phone_number,
      });
      if (existing) {
        throw new ApiError(
          409,
          'CONFLICT',
          'This support phone number already exists.',
        );
      }

      const currentCount = await repo.count();
      const desiredOrder = input.display_order ?? currentCount + 1;

      const saved = await repo.save(
        repo.create({
          label: input.label,
          phone_number: input.phone_number,
          has_whatsapp: hasWhatsapp,
          working_hours: input.working_hours ?? null,
          display_order: Math.max(1, Math.min(desiredOrder, currentCount + 1)),
          is_active: input.is_active ?? true,
        }),
      );

      await this.normalizeOrder(manager, saved.phone_id, desiredOrder);
      const refreshed = (await repo.findOneBy({ phone_id: saved.phone_id }))!;
      return this.serialize(refreshed);
    });

    this.invalidatePublicCache();
    return created;
  }

  async update(
    actor: AuthActor,
    phoneId: string,
    input: UpdateSupportPhoneDto,
  ): Promise<SupportPhoneView> {
    if (
      input.label === undefined &&
      input.phone_number === undefined &&
      input.has_whatsapp === undefined &&
      input.working_hours === undefined &&
      input.display_order === undefined &&
      input.is_active === undefined
    ) {
      throw new ApiError(
        422,
        'VALIDATION_ERROR',
        'Provide at least one field to update.',
      );
    }

    const updated = await this.db.transaction(async (manager) => {
      await this.assertActiveAdmin(actor, manager, true);
      if (input.display_order !== undefined) {
        await manager.query('SELECT pg_advisory_xact_lock($1)', [71042002]);
      }
      const repo = manager.getRepository(SupportPhone);

      const row = await repo
        .createQueryBuilder('sp')
        .where('sp.phone_id = :id', { id: phoneId })
        .setLock('pessimistic_write')
        .getOne();
      if (!row) {
        throw new ApiError(404, 'NOT_FOUND', 'Support phone not found.');
      }

      const nextNumber = input.phone_number ?? row.phone_number;
      const nextWhatsapp = input.has_whatsapp ?? row.has_whatsapp;
      this.assertWhatsappCompatible(nextNumber, nextWhatsapp);

      if (
        input.phone_number !== undefined &&
        input.phone_number !== row.phone_number
      ) {
        const duplicate = await repo.findOneBy({
          phone_number: input.phone_number,
        });
        if (duplicate && duplicate.phone_id !== row.phone_id) {
          throw new ApiError(
            409,
            'CONFLICT',
            'This support phone number already exists.',
          );
        }
        row.phone_number = input.phone_number;
      }

      if (input.label !== undefined) row.label = input.label;
      if (input.has_whatsapp !== undefined)
        row.has_whatsapp = input.has_whatsapp;
      if (input.working_hours !== undefined)
        row.working_hours = input.working_hours;
      if (input.is_active !== undefined) row.is_active = input.is_active;

      await repo.save(row);

      if (input.display_order !== undefined) {
        await this.normalizeOrder(manager, row.phone_id, input.display_order);
      }

      const refreshed = (await repo.findOneBy({ phone_id: row.phone_id }))!;
      return this.serialize(refreshed);
    });

    this.invalidatePublicCache();
    return updated;
  }

  async remove(
    actor: AuthActor,
    phoneId: string,
  ): Promise<{ phone_id: string; deleted: boolean }> {
    const result = await this.db.transaction(async (manager) => {
      await this.assertActiveAdmin(actor, manager, true);
      await manager.query('SELECT pg_advisory_xact_lock($1)', [71042002]);
      const repo = manager.getRepository(SupportPhone);

      const row = await repo
        .createQueryBuilder('sp')
        .where('sp.phone_id = :id', { id: phoneId })
        .setLock('pessimistic_write')
        .getOne();
      if (!row) {
        throw new ApiError(404, 'NOT_FOUND', 'Support phone not found.');
      }

      await repo.delete({ phone_id: row.phone_id });
      await this.normalizeOrder(manager);
      return { phone_id: row.phone_id, deleted: true };
    });

    this.invalidatePublicCache();
    return result;
  }
}
