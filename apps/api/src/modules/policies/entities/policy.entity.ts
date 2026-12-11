import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  Unique,
  UpdateDateColumn,
} from 'typeorm';

export const POLICY_CATEGORIES = ['legal', 'operational'] as const;
export type PolicyCategory = (typeof POLICY_CATEGORIES)[number];

@Entity('policies')
@Unique('uq_policies_slug', ['slug'])
@Index('ix_policies_active_order', ['is_active', 'display_order', 'policy_id'])
@Check('ck_policies_slug_format', "slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'")
@Check('ck_policies_category', "category IN ('legal', 'operational')")
@Check('ck_policies_title_trimmed', 'length(btrim(title)) > 0')
@Check('ck_policies_summary_trimmed', 'length(btrim(summary)) > 0')
@Check('ck_policies_display_order', 'display_order >= 1')
@Check('ck_policies_version', 'version >= 1')
export class Policy {
  @PrimaryGeneratedColumn('identity', { type: 'bigint' })
  policy_id!: string;

  @Column({ type: 'varchar', length: 80 })
  slug!: string;

  @Column({ type: 'varchar', length: 20 })
  category!: PolicyCategory;

  @Column({ type: 'varchar', length: 150 })
  title!: string;

  @Column({ type: 'varchar', length: 500 })
  summary!: string;

  @Column({ type: 'int', default: 1 })
  display_order!: number;

  @Column({ type: 'int', default: 1 })
  version!: number;

  @Column({ type: 'boolean', default: true })
  is_active!: boolean;

  @Column({ type: 'boolean', default: false })
  is_system!: boolean;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at!: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at!: Date;
}
