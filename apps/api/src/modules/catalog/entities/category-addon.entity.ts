import {
  Entity,
  PrimaryColumn,
  CreateDateColumn,
  ForeignKey,
  Index,
} from 'typeorm';

@Entity('category_addons')
@Index('ix_category_addons_rest_addon', ['rest_id', 'addon_id'])
@ForeignKey('categories', ['rest_id', 'cat_id'], ['rest_id', 'cat_id'], {
  name: 'fk_category_addons_category',
  onDelete: 'CASCADE',
  onUpdate: 'RESTRICT',
})
@ForeignKey('addons', ['rest_id', 'addon_id'], ['rest_id', 'addon_id'], {
  name: 'fk_category_addons_addon',
  onDelete: 'CASCADE',
  onUpdate: 'RESTRICT',
})
export class CategoryAddon {
  @PrimaryColumn({ type: 'bigint' })
  rest_id!: string;

  @PrimaryColumn({ type: 'bigint' })
  cat_id!: string;

  @PrimaryColumn({ type: 'bigint' })
  addon_id!: string;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at!: Date;
}
