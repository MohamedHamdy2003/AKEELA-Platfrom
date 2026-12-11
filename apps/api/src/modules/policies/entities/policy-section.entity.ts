import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  ForeignKey,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

@Entity('policy_sections')
@Index('ix_policy_sections_policy_order', [
  'policy_id',
  'display_order',
  'section_id',
])
@ForeignKey('policies', ['policy_id'], ['policy_id'], {
  name: 'fk_policy_sections_policy',
  onDelete: 'CASCADE',
  onUpdate: 'RESTRICT',
})
@Check('ck_policy_sections_title_trimmed', 'length(btrim(title)) > 0')
@Check('ck_policy_sections_content_trimmed', 'length(btrim(content)) > 0')
@Check('ck_policy_sections_display_order', 'display_order >= 1')
export class PolicySection {
  @PrimaryGeneratedColumn('identity', { type: 'bigint' })
  section_id!: string;

  @Column({ type: 'bigint' })
  policy_id!: string;

  @Column({ type: 'varchar', length: 200 })
  title!: string;

  @Column({ type: 'text' })
  content!: string;

  @Column({ type: 'int', default: 1 })
  display_order!: number;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at!: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at!: Date;
}
