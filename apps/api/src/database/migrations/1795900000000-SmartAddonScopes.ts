import { MigrationInterface, QueryRunner } from 'typeorm';

export class SmartAddonScopes1795900000000 implements MigrationInterface {
  name = 'SmartAddonScopes1795900000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      -- 1. Add scope column on addons (existing rows default to 'products' for full backward compatibility).
      ALTER TABLE addons
        ADD COLUMN IF NOT EXISTS scope varchar(20) NOT NULL DEFAULT 'products';

      ALTER TABLE addons
        ADD CONSTRAINT ck_addons_scope
        CHECK (scope IN ('all', 'categories', 'products'));

      CREATE INDEX IF NOT EXISTS ix_addons_rest_scope_active
        ON addons (rest_id, is_active, scope, addon_id);

      -- 2. Create category_addons join table for category-scoped addons.
      CREATE TABLE IF NOT EXISTS category_addons (
        rest_id bigint NOT NULL,
        cat_id bigint NOT NULL,
        addon_id bigint NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT pk_category_addons PRIMARY KEY (rest_id, cat_id, addon_id),
        CONSTRAINT fk_category_addons_category
          FOREIGN KEY (rest_id, cat_id) REFERENCES categories(rest_id, cat_id)
          ON DELETE CASCADE ON UPDATE RESTRICT,
        CONSTRAINT fk_category_addons_addon
          FOREIGN KEY (rest_id, addon_id) REFERENCES addons(rest_id, addon_id)
          ON DELETE CASCADE ON UPDATE RESTRICT
      );

      CREATE INDEX IF NOT EXISTS ix_category_addons_rest_addon
        ON category_addons (rest_id, addon_id);

      -- 3. Update cart_item_addons FK so restaurant-wide and category-scoped addons
      --    can be added to carts without requiring a product_addons row, while preserving
      --    same-restaurant referential integrity via addons(rest_id, addon_id).
      DROP INDEX IF EXISTS ix_cart_item_addons_link;
      ALTER TABLE cart_item_addons DROP CONSTRAINT IF EXISTS fk_cart_item_addons_link;
      ALTER TABLE cart_item_addons
        ADD CONSTRAINT fk_cart_item_addons_addon
        FOREIGN KEY (rest_id, addon_id) REFERENCES addons(rest_id, addon_id)
        ON DELETE CASCADE ON UPDATE RESTRICT;

      CREATE INDEX IF NOT EXISTS ix_cart_item_addons_rest_addon
        ON cart_item_addons (rest_id, addon_id);
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP INDEX IF EXISTS ix_cart_item_addons_rest_addon;
      ALTER TABLE cart_item_addons DROP CONSTRAINT IF EXISTS fk_cart_item_addons_addon;
      DELETE FROM cart_items ci
        WHERE ci.cart_item_id IN (
          SELECT DISTINCT cia.cart_item_id
          FROM cart_item_addons cia
          WHERE NOT EXISTS (
            SELECT 1
            FROM product_addons pa
            WHERE pa.rest_id = cia.rest_id
              AND pa.prod_id = cia.prod_id
              AND pa.addon_id = cia.addon_id
          )
        );
      DELETE FROM carts c
        WHERE NOT EXISTS (
          SELECT 1 FROM cart_items ci WHERE ci.cart_id = c.cart_id
        );
      CREATE INDEX IF NOT EXISTS ix_cart_item_addons_link
        ON cart_item_addons (rest_id, prod_id, addon_id);
      ALTER TABLE cart_item_addons
        ADD CONSTRAINT fk_cart_item_addons_link
        FOREIGN KEY (rest_id, prod_id, addon_id) REFERENCES product_addons(rest_id, prod_id, addon_id)
        ON DELETE CASCADE ON UPDATE RESTRICT;

      UPDATE addons a
        SET is_active = false, updated_at = NOW()
        WHERE a.scope <> 'products'
          AND a.is_active = true
          AND NOT EXISTS (
            SELECT 1
            FROM product_addons pa
            WHERE pa.rest_id = a.rest_id
              AND pa.addon_id = a.addon_id
              AND pa.is_active = true
          );

      DROP TABLE IF EXISTS category_addons;
      DROP INDEX IF EXISTS ix_addons_rest_scope_active;
      ALTER TABLE addons DROP CONSTRAINT IF EXISTS ck_addons_scope;
      ALTER TABLE addons DROP COLUMN IF EXISTS scope;
    `);
  }
}
