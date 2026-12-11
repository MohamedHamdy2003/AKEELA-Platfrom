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

@Entity('support_phones')
@Unique('uq_support_phones_number', ['phone_number'])
@Index('ix_support_phones_active_order', [
  'is_active',
  'display_order',
  'phone_id',
])
@Check('ck_support_phones_label_trimmed', 'length(btrim(label)) > 0')
@Check(
  'ck_support_phones_number_format',
  "phone_number ~ '^(\\+[1-9][0-9]{7,14}|[1-9][0-9]{3,5})$'",
)
@Check(
  'ck_support_phones_whatsapp_e164',
  "NOT has_whatsapp OR phone_number ~ '^\\+[1-9][0-9]{7,14}$'",
)
@Check('ck_support_phones_display_order', 'display_order >= 1')
export class SupportPhone {
  @PrimaryGeneratedColumn('identity', { type: 'bigint' })
  phone_id!: string;

  @Column({ type: 'varchar', length: 100 })
  label!: string;

  @Column({ type: 'varchar', length: 32 })
  phone_number!: string;

  @Column({ type: 'boolean', default: false })
  has_whatsapp!: boolean;

  @Column({ type: 'varchar', length: 120, nullable: true })
  working_hours!: string | null;

  @Column({ type: 'int', default: 1 })
  display_order!: number;

  @Column({ type: 'boolean', default: true })
  is_active!: boolean;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at!: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at!: Date;
}
