import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource, EntityManager, In } from 'typeorm';
import { ApiError } from '../../common/http/api-error';
import { AuthActor } from '../../common/http/current-actor.decorator';
import { Environment } from '../../config/environment';
import { UsersService } from '../users/users.service';
import { Policy, PolicyCategory } from './entities/policy.entity';
import { PolicySection } from './entities/policy-section.entity';
import {
  CreatePolicyDto,
  CreatePolicySectionDto,
  ListAdminPoliciesQuery,
  ListPublicPoliciesQuery,
  UpdatePolicyDto,
  UpdatePolicySectionDto,
} from './policies.dto';

export interface PolicySectionView {
  section_id: string;
  policy_id: string;
  title: string;
  content: string;
  display_order: number;
  created_at: Date;
  updated_at: Date;
}

export interface PolicySummaryView {
  policy_id: string;
  slug: string;
  category: PolicyCategory;
  title: string;
  summary: string;
  display_order: number;
  version: number;
  is_active: boolean;
  is_system: boolean;
  sections_count: number;
  public_url: string;
  created_at: Date;
  updated_at: Date;
  sections?: PolicySectionView[];
}

export interface PolicyDetailView extends PolicySummaryView {
  sections: PolicySectionView[];
}

interface CacheEntry<T> {
  expiresAt: number;
  value: T;
}

const PUBLIC_CACHE_TTL_MS = 60_000;
const NEGATIVE_CACHE_TTL_MS = 5_000;
const MAX_DETAIL_CACHE_ENTRIES = 100;
const POLICIES_ORDER_ADVISORY_LOCK = 71042001;

@Injectable()
export class PoliciesService {
  private readonly listCache = new Map<
    string,
    CacheEntry<PolicySummaryView[]>
  >();
  private readonly detailCache = new Map<
    string,
    CacheEntry<PolicyDetailView | null>
  >();

  constructor(
    private readonly db: DataSource,
    private readonly users: UsersService,
    private readonly config: ConfigService<Environment, true>,
  ) {}

  invalidatePublicCache(): void {
    this.listCache.clear();
    this.detailCache.clear();
  }

  private setBoundedDetailCache(
    key: string,
    value: PolicyDetailView | null,
    ttlMs: number,
  ): void {
    const now = Date.now();
    this.detailCache.delete(key);
    if (this.detailCache.size >= MAX_DETAIL_CACHE_ENTRIES) {
      for (const [k, entry] of this.detailCache) {
        if (entry.expiresAt <= now) {
          this.detailCache.delete(k);
        }
      }
      while (this.detailCache.size >= MAX_DETAIL_CACHE_ENTRIES) {
        const oldestKey = this.detailCache.keys().next().value;
        if (oldestKey === undefined) break;
        this.detailCache.delete(oldestKey);
      }
    }
    this.detailCache.set(key, { expiresAt: now + ttlMs, value });
  }

  private publicUrl(slug: string): string {
    const base = this.config
      .get('PUBLIC_BASE_URL', { infer: true })
      .replace(/\/+$/, '');
    return `${base}/legal/${slug}`;
  }

  private serializeSection(section: PolicySection): PolicySectionView {
    return {
      section_id: section.section_id,
      policy_id: section.policy_id,
      title: section.title,
      content: section.content,
      display_order: section.display_order,
      created_at: section.created_at,
      updated_at: section.updated_at,
    };
  }

  private serializePolicy(
    policy: Policy,
    sectionsCount: number,
    sections?: PolicySectionView[],
  ): PolicySummaryView {
    const base: PolicySummaryView = {
      policy_id: policy.policy_id,
      slug: policy.slug,
      category: policy.category,
      title: policy.title,
      summary: policy.summary,
      display_order: policy.display_order,
      version: policy.version,
      is_active: policy.is_active,
      is_system: policy.is_system,
      sections_count: sectionsCount,
      public_url: this.publicUrl(policy.slug),
      created_at: policy.created_at,
      updated_at: policy.updated_at,
    };
    if (sections !== undefined) {
      base.sections = sections;
    }
    return base;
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

  private async loadSectionCounts(
    policyIds: string[],
    manager: EntityManager = this.db.manager,
  ): Promise<Map<string, number>> {
    const map = new Map<string, number>();
    if (!policyIds.length) return map;
    const rows = (await manager
      .getRepository(PolicySection)
      .createQueryBuilder('s')
      .select('s.policy_id', 'policy_id')
      .addSelect('COUNT(*)::int', 'count')
      .where('s.policy_id IN (:...ids)', { ids: policyIds })
      .groupBy('s.policy_id')
      .getRawMany()) as Array<{ policy_id: string; count: number | string }>;
    for (const row of rows) {
      map.set(String(row.policy_id), Number(row.count));
    }
    return map;
  }

  private async loadSectionsByPolicy(
    policyIds: string[],
    manager: EntityManager = this.db.manager,
  ): Promise<Map<string, PolicySectionView[]>> {
    const map = new Map<string, PolicySectionView[]>();
    if (!policyIds.length) return map;
    const rows = await manager.getRepository(PolicySection).find({
      where: { policy_id: In(policyIds) },
      order: { display_order: 'ASC', section_id: 'ASC' },
    });
    for (const row of rows) {
      const list = map.get(row.policy_id);
      const serialized = this.serializeSection(row);
      if (list) list.push(serialized);
      else map.set(row.policy_id, [serialized]);
    }
    return map;
  }

  private async normalizePolicyOrder(
    manager: EntityManager,
    movedPolicyId?: string,
    targetOrder?: number,
  ): Promise<void> {
    const repo = manager.getRepository(Policy);
    const all = await repo
      .createQueryBuilder('p')
      .orderBy('p.display_order', 'ASC')
      .addOrderBy('p.policy_id', 'ASC')
      .setLock('pessimistic_write')
      .getMany();

    if (movedPolicyId !== undefined && targetOrder !== undefined) {
      const index = all.findIndex((item) => item.policy_id === movedPolicyId);
      if (index !== -1) {
        const [moved] = all.splice(index, 1);
        const clamped = Math.max(1, Math.min(targetOrder, all.length + 1));
        all.splice(clamped - 1, 0, moved!);
      }
    }

    const toSave: Policy[] = [];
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

  private async normalizeSectionOrder(
    manager: EntityManager,
    policyId: string,
    movedSectionId?: string,
    targetOrder?: number,
  ): Promise<PolicySection[]> {
    const repo = manager.getRepository(PolicySection);
    const all = await repo
      .createQueryBuilder('s')
      .where('s.policy_id = :policyId', { policyId })
      .orderBy('s.display_order', 'ASC')
      .addOrderBy('s.section_id', 'ASC')
      .setLock('pessimistic_write')
      .getMany();

    if (movedSectionId !== undefined && targetOrder !== undefined) {
      const index = all.findIndex((item) => item.section_id === movedSectionId);
      if (index !== -1) {
        const [moved] = all.splice(index, 1);
        const clamped = Math.max(1, Math.min(targetOrder, all.length + 1));
        all.splice(clamped - 1, 0, moved!);
      }
    }

    const toSave: PolicySection[] = [];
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
    return all;
  }

  async listPublic(
    query: ListPublicPoliciesQuery = {},
  ): Promise<PolicySummaryView[]> {
    const cacheKey = `${query.category ?? 'all'}:${query.include_sections ? '1' : '0'}`;
    const now = Date.now();
    const cached = this.listCache.get(cacheKey);
    if (cached && cached.expiresAt > now) {
      return cached.value;
    }

    const qb = this.db
      .getRepository(Policy)
      .createQueryBuilder('p')
      .where('p.is_active = true');
    if (query.category) {
      qb.andWhere('p.category = :category', { category: query.category });
    }
    const policies = await qb
      .orderBy('p.display_order', 'ASC')
      .addOrderBy('p.policy_id', 'ASC')
      .getMany();

    const ids = policies.map((p) => p.policy_id);
    let result: PolicySummaryView[];
    if (query.include_sections) {
      const sectionsMap = await this.loadSectionsByPolicy(ids);
      result = policies.map((p) => {
        const sections = sectionsMap.get(p.policy_id) ?? [];
        return this.serializePolicy(p, sections.length, sections);
      });
    } else {
      const counts = await this.loadSectionCounts(ids);
      result = policies.map((p) =>
        this.serializePolicy(p, counts.get(p.policy_id) ?? 0),
      );
    }

    this.listCache.set(cacheKey, {
      expiresAt: now + PUBLIC_CACHE_TTL_MS,
      value: result,
    });
    return result;
  }

  async findPublicBySlug(slug: string): Promise<PolicyDetailView | null> {
    const normalized = slug.trim().toLowerCase();
    const now = Date.now();
    const cached = this.detailCache.get(normalized);
    if (cached && cached.expiresAt > now) {
      return cached.value;
    }

    const policy = await this.db.getRepository(Policy).findOne({
      where: { slug: normalized, is_active: true },
    });
    if (!policy) {
      this.setBoundedDetailCache(normalized, null, NEGATIVE_CACHE_TTL_MS);
      return null;
    }

    const sections = await this.db.getRepository(PolicySection).find({
      where: { policy_id: policy.policy_id },
      order: { display_order: 'ASC', section_id: 'ASC' },
    });
    const serializedSections = sections.map((s) => this.serializeSection(s));
    const detail = this.serializePolicy(
      policy,
      serializedSections.length,
      serializedSections,
    ) as PolicyDetailView;

    this.setBoundedDetailCache(normalized, detail, PUBLIC_CACHE_TTL_MS);
    return detail;
  }

  async getPublicBySlug(slug: string): Promise<PolicyDetailView> {
    const detail = await this.findPublicBySlug(slug);
    if (!detail) {
      throw new ApiError(404, 'NOT_FOUND', 'Policy not found.');
    }
    return detail;
  }

  async listAdmin(
    actor: AuthActor,
    query: ListAdminPoliciesQuery = {},
  ): Promise<PolicySummaryView[]> {
    await this.assertActiveAdmin(actor, this.db.manager, false);
    const qb = this.db.getRepository(Policy).createQueryBuilder('p');
    if (query.category) {
      qb.andWhere('p.category = :category', { category: query.category });
    }
    if (query.is_active !== undefined) {
      qb.andWhere('p.is_active = :active', { active: query.is_active });
    }
    const policies = await qb
      .orderBy('p.display_order', 'ASC')
      .addOrderBy('p.policy_id', 'ASC')
      .getMany();

    const ids = policies.map((p) => p.policy_id);
    const counts = await this.loadSectionCounts(ids);
    return policies.map((p) =>
      this.serializePolicy(p, counts.get(p.policy_id) ?? 0),
    );
  }

  async getAdminById(
    actor: AuthActor,
    policyId: string,
  ): Promise<PolicyDetailView> {
    await this.assertActiveAdmin(actor, this.db.manager, false);
    const policy = await this.db
      .getRepository(Policy)
      .findOneBy({ policy_id: policyId });
    if (!policy) {
      throw new ApiError(404, 'NOT_FOUND', 'Policy not found.');
    }
    const sections = await this.db.getRepository(PolicySection).find({
      where: { policy_id: policy.policy_id },
      order: { display_order: 'ASC', section_id: 'ASC' },
    });
    const serializedSections = sections.map((s) => this.serializeSection(s));
    return this.serializePolicy(
      policy,
      serializedSections.length,
      serializedSections,
    ) as PolicyDetailView;
  }

  async createPolicy(
    actor: AuthActor,
    input: CreatePolicyDto,
  ): Promise<PolicyDetailView> {
    const created = await this.db.transaction(async (manager) => {
      await this.assertActiveAdmin(actor, manager);
      const policyRepo = manager.getRepository(Policy);
      const sectionRepo = manager.getRepository(PolicySection);

      const existing = await policyRepo.findOneBy({ slug: input.slug });
      if (existing) {
        throw new ApiError(
          409,
          'CONFLICT',
          'A policy with this slug already exists.',
        );
      }

      const currentCount = await policyRepo.count();
      const desiredOrder = input.display_order ?? currentCount + 1;

      const policy = await policyRepo.save(
        policyRepo.create({
          slug: input.slug,
          category: input.category,
          title: input.title,
          summary: input.summary,
          display_order: Math.max(1, Math.min(desiredOrder, currentCount + 1)),
          version: 1,
          is_active: input.is_active ?? true,
          is_system: false,
        }),
      );

      await this.normalizePolicyOrder(manager, policy.policy_id, desiredOrder);

      let savedSections: PolicySection[] = [];
      if (input.sections?.length) {
        const sortedInput = [...input.sections].sort(
          (a, b) => (a.display_order ?? 9999) - (b.display_order ?? 9999),
        );
        savedSections = await sectionRepo.save(
          sortedInput.map((item, idx) =>
            sectionRepo.create({
              policy_id: policy.policy_id,
              title: item.title,
              content: item.content,
              display_order: idx + 1,
            }),
          ),
        );
      }

      const refreshed = (await policyRepo.findOneBy({
        policy_id: policy.policy_id,
      }))!;
      const serializedSections = savedSections.map((s) =>
        this.serializeSection(s),
      );
      return this.serializePolicy(
        refreshed,
        serializedSections.length,
        serializedSections,
      ) as PolicyDetailView;
    });

    this.invalidatePublicCache();
    return created;
  }

  async updatePolicy(
    actor: AuthActor,
    policyId: string,
    input: UpdatePolicyDto,
  ): Promise<PolicyDetailView> {
    if (
      input.category === undefined &&
      input.title === undefined &&
      input.summary === undefined &&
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
      await this.assertActiveAdmin(actor, manager);
      if (input.display_order !== undefined) {
        await manager.query('SELECT pg_advisory_xact_lock($1)', [
          POLICIES_ORDER_ADVISORY_LOCK,
        ]);
      }
      const policyRepo = manager.getRepository(Policy);
      const sectionRepo = manager.getRepository(PolicySection);

      const policy = await policyRepo
        .createQueryBuilder('p')
        .where('p.policy_id = :id', { id: policyId })
        .setLock('pessimistic_write')
        .getOne();
      if (!policy) {
        throw new ApiError(404, 'NOT_FOUND', 'Policy not found.');
      }

      if (policy.is_system && input.is_active === false) {
        throw new ApiError(
          409,
          'SYSTEM_POLICY_PROTECTED',
          'Store-required legal policies cannot be deactivated or deleted.',
        );
      }

      let contentChanged = false;
      if (input.category !== undefined && input.category !== policy.category) {
        policy.category = input.category;
        contentChanged = true;
      }
      if (input.title !== undefined && input.title !== policy.title) {
        policy.title = input.title;
        contentChanged = true;
      }
      if (input.summary !== undefined && input.summary !== policy.summary) {
        policy.summary = input.summary;
        contentChanged = true;
      }
      if (
        input.is_active !== undefined &&
        input.is_active !== policy.is_active
      ) {
        policy.is_active = input.is_active;
      }
      if (contentChanged) {
        policy.version += 1;
      }

      await policyRepo.save(policy);

      if (input.display_order !== undefined) {
        await this.normalizePolicyOrder(
          manager,
          policy.policy_id,
          input.display_order,
        );
      }

      const refreshed = (await policyRepo.findOneBy({
        policy_id: policy.policy_id,
      }))!;
      const sections = await sectionRepo.find({
        where: { policy_id: policy.policy_id },
        order: { display_order: 'ASC', section_id: 'ASC' },
      });
      const serializedSections = sections.map((s) => this.serializeSection(s));
      return this.serializePolicy(
        refreshed,
        serializedSections.length,
        serializedSections,
      ) as PolicyDetailView;
    });

    this.invalidatePublicCache();
    return updated;
  }

  async deletePolicy(
    actor: AuthActor,
    policyId: string,
  ): Promise<{ policy_id: string; deleted: boolean }> {
    const result = await this.db.transaction(async (manager) => {
      await this.assertActiveAdmin(actor, manager);
      await manager.query('SELECT pg_advisory_xact_lock($1)', [
        POLICIES_ORDER_ADVISORY_LOCK,
      ]);
      const policyRepo = manager.getRepository(Policy);

      const policy = await policyRepo
        .createQueryBuilder('p')
        .where('p.policy_id = :id', { id: policyId })
        .setLock('pessimistic_write')
        .getOne();
      if (!policy) {
        throw new ApiError(404, 'NOT_FOUND', 'Policy not found.');
      }
      if (policy.is_system) {
        throw new ApiError(
          409,
          'SYSTEM_POLICY_PROTECTED',
          'Store-required legal policies cannot be deactivated or deleted.',
        );
      }

      await policyRepo.delete({ policy_id: policy.policy_id });
      await this.normalizePolicyOrder(manager);
      return { policy_id: policy.policy_id, deleted: true };
    });

    this.invalidatePublicCache();
    return result;
  }

  async addSection(
    actor: AuthActor,
    policyId: string,
    input: CreatePolicySectionDto,
  ): Promise<PolicySectionView> {
    const section = await this.db.transaction(async (manager) => {
      await this.assertActiveAdmin(actor, manager);
      const policyRepo = manager.getRepository(Policy);
      const sectionRepo = manager.getRepository(PolicySection);

      const policy = await policyRepo
        .createQueryBuilder('p')
        .where('p.policy_id = :id', { id: policyId })
        .setLock('pessimistic_write')
        .getOne();
      if (!policy) {
        throw new ApiError(404, 'NOT_FOUND', 'Policy not found.');
      }

      const existingCount = await sectionRepo.count({
        where: { policy_id: policy.policy_id },
      });
      const desiredOrder = input.display_order ?? existingCount + 1;

      const created = await sectionRepo.save(
        sectionRepo.create({
          policy_id: policy.policy_id,
          title: input.title,
          content: input.content,
          display_order: Math.max(1, Math.min(desiredOrder, existingCount + 1)),
        }),
      );

      await this.normalizeSectionOrder(
        manager,
        policy.policy_id,
        created.section_id,
        desiredOrder,
      );

      policy.version += 1;
      policy.updated_at = new Date();
      await policyRepo.save(policy);

      const refreshed = (await sectionRepo.findOneBy({
        section_id: created.section_id,
      }))!;
      return this.serializeSection(refreshed);
    });

    this.invalidatePublicCache();
    return section;
  }

  async updateSection(
    actor: AuthActor,
    policyId: string,
    sectionId: string,
    input: UpdatePolicySectionDto,
  ): Promise<PolicySectionView> {
    if (
      input.title === undefined &&
      input.content === undefined &&
      input.display_order === undefined
    ) {
      throw new ApiError(
        422,
        'VALIDATION_ERROR',
        'Provide at least one field to update.',
      );
    }

    const section = await this.db.transaction(async (manager) => {
      await this.assertActiveAdmin(actor, manager);
      const policyRepo = manager.getRepository(Policy);
      const sectionRepo = manager.getRepository(PolicySection);

      const policy = await policyRepo
        .createQueryBuilder('p')
        .where('p.policy_id = :id', { id: policyId })
        .setLock('pessimistic_write')
        .getOne();
      if (!policy) {
        throw new ApiError(404, 'NOT_FOUND', 'Policy not found.');
      }

      const row = await sectionRepo
        .createQueryBuilder('s')
        .where('s.policy_id = :policyId AND s.section_id = :sectionId', {
          policyId: policy.policy_id,
          sectionId,
        })
        .setLock('pessimistic_write')
        .getOne();
      if (!row) {
        throw new ApiError(404, 'NOT_FOUND', 'Policy clause not found.');
      }

      let changed = false;
      if (input.title !== undefined && input.title !== row.title) {
        row.title = input.title;
        changed = true;
      }
      if (input.content !== undefined && input.content !== row.content) {
        row.content = input.content;
        changed = true;
      }
      if (changed) {
        await sectionRepo.save(row);
      }

      if (
        input.display_order !== undefined &&
        input.display_order !== row.display_order
      ) {
        await this.normalizeSectionOrder(
          manager,
          policy.policy_id,
          row.section_id,
          input.display_order,
        );
        changed = true;
      }

      if (changed) {
        policy.version += 1;
        policy.updated_at = new Date();
        await policyRepo.save(policy);
      }

      const refreshed = (await sectionRepo.findOneBy({
        section_id: row.section_id,
      }))!;
      return this.serializeSection(refreshed);
    });

    this.invalidatePublicCache();
    return section;
  }

  async deleteSection(
    actor: AuthActor,
    policyId: string,
    sectionId: string,
  ): Promise<{ section_id: string; policy_id: string; deleted: boolean }> {
    const result = await this.db.transaction(async (manager) => {
      await this.assertActiveAdmin(actor, manager);
      await manager.query('SELECT pg_advisory_xact_lock($1)', [
        POLICIES_ORDER_ADVISORY_LOCK,
      ]);
      const policyRepo = manager.getRepository(Policy);
      const sectionRepo = manager.getRepository(PolicySection);

      const policy = await policyRepo
        .createQueryBuilder('p')
        .where('p.policy_id = :id', { id: policyId })
        .setLock('pessimistic_write')
        .getOne();
      if (!policy) {
        throw new ApiError(404, 'NOT_FOUND', 'Policy not found.');
      }

      const existing = await sectionRepo.find({
        where: { policy_id: policy.policy_id },
        order: { display_order: 'ASC', section_id: 'ASC' },
      });
      const target = existing.find((item) => item.section_id === sectionId);
      if (!target) {
        throw new ApiError(404, 'NOT_FOUND', 'Policy clause not found.');
      }
      if (policy.is_system && existing.length <= 1) {
        throw new ApiError(
          409,
          'POLICY_REQUIRES_SECTION',
          'Store-required legal policies must retain at least one clause.',
        );
      }

      await sectionRepo.delete({ section_id: target.section_id });
      await this.normalizeSectionOrder(manager, policy.policy_id);

      policy.version += 1;
      policy.updated_at = new Date();
      await policyRepo.save(policy);

      return {
        section_id: target.section_id,
        policy_id: policy.policy_id,
        deleted: true,
      };
    });

    this.invalidatePublicCache();
    return result;
  }
}
