import { MigrationInterface, QueryRunner } from 'typeorm';

export class HardenIntegrityIndexesAndOrderPickup1795500000000 implements MigrationInterface {
  name = 'HardenIntegrityIndexesAndOrderPickup1795500000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      -- 1. Enforce direct restaurant FK on products even when cat_id IS NULL (closes MATCH SIMPLE bypass).
      ALTER TABLE products
        ADD CONSTRAINT fk_products_restaurant
        FOREIGN KEY (rest_id) REFERENCES restaurant_profiles(rest_id)
        ON DELETE RESTRICT ON UPDATE RESTRICT;

      -- 2. Enforce soft-deleted user invariants, single-Admin uniqueness, and filtered admin user listing indexes.
      ALTER TABLE users
        ADD CONSTRAINT ck_users_deleted_state
        CHECK (deleted_at IS NULL OR (is_active = false AND email_verified_at IS NULL));

      CREATE UNIQUE INDEX IF NOT EXISTS uq_users_single_admin
        ON users (role)
        WHERE role = 'Admin';

      CREATE INDEX IF NOT EXISTS ix_users_active_role_created_id
        ON users (role, created_at, user_id)
        WHERE deleted_at IS NULL;

      CREATE INDEX IF NOT EXISTS ix_users_active_flag_created_id
        ON users (is_active, created_at, user_id)
        WHERE deleted_at IS NULL;

      CREATE INDEX IF NOT EXISTS ix_users_active_created_id
        ON users (created_at, user_id)
        WHERE deleted_at IS NULL;

      -- Pure-expression GIN trigram indexes for admin restaurant review search.
      CREATE INDEX IF NOT EXISTS ix_search_users_fullname_trgm
        ON users
        USING GIN (normalize_search_text(full_name) gin_trgm_ops)
        WHERE deleted_at IS NULL;

      CREATE INDEX IF NOT EXISTS ix_search_restaurants_all_title_trgm
        ON restaurant_profiles
        USING GIN (normalize_search_text(rest_title) gin_trgm_ops);

      -- 3. Bind device_tokens.session_id strictly to the same user_id in auth_sessions.
      CREATE UNIQUE INDEX IF NOT EXISTS uq_auth_sessions_user_session
        ON auth_sessions (user_id, session_id);

      ALTER TABLE device_tokens DROP CONSTRAINT IF EXISTS fk_device_tokens_session;
      ALTER TABLE device_tokens
        ADD CONSTRAINT fk_device_tokens_session
        FOREIGN KEY (user_id, session_id) REFERENCES auth_sessions(user_id, session_id)
        ON DELETE CASCADE ON UPDATE RESTRICT;

      -- 4. Enforce trimmed case-insensitive category title uniqueness per restaurant.
      UPDATE categories
        SET cat_title = btrim(cat_title)
        WHERE cat_title <> btrim(cat_title);

      ALTER TABLE categories
        ADD CONSTRAINT ck_categories_title_trimmed
        CHECK (cat_title = btrim(cat_title));

      CREATE UNIQUE INDEX IF NOT EXISTS uq_categories_rest_title_norm
        ON categories ((rest_id::text || ':' || lower(btrim(cat_title))));

      -- 5. Optimize offers active window, expiration sweeps, and restaurant offer listings.
      DROP INDEX IF EXISTS ix_offers_active_expires;
      DROP INDEX IF EXISTS ix_offers_public_active_window;
      CREATE INDEX ix_offers_public_active_window
        ON offers (expires_at, starts_at, rest_id)
        WHERE is_active = true;

      DROP INDEX IF EXISTS ix_offers_rest_active_window;
      CREATE INDEX ix_offers_rest_active_window
        ON offers (rest_id, expires_at, starts_at)
        WHERE is_active = true;

      CREATE INDEX IF NOT EXISTS ix_offers_rest_starts_id
        ON offers (rest_id, starts_at, offer_id);

      -- 6. Track explicit picked_up_at timestamp and optimize order/item/addon indexes.
      ALTER TABLE orders
        ADD COLUMN IF NOT EXISTS picked_up_at timestamptz;

      UPDATE orders
        SET picked_up_at = updated_at
        WHERE status = 'Picked_Up' AND picked_up_at IS NULL;

      DROP INDEX IF EXISTS ix_orders_picked_up_updated;
      CREATE INDEX ix_orders_picked_up_at
        ON orders (picked_up_at, updated_at)
        WHERE status = 'Picked_Up';

      DROP INDEX IF EXISTS ix_orders_rest_status;
      CREATE INDEX ix_orders_rest_status
        ON orders (rest_id, status, created_at, order_id);

      DROP INDEX IF EXISTS ix_orders_company_driver;
      CREATE INDEX ix_orders_company_driver
        ON orders (company_id, driver_id)
        WHERE driver_id IS NOT NULL;

      CREATE INDEX IF NOT EXISTS ix_orders_customer_status_created
        ON orders (customer_id, status, created_at, order_id);

      CREATE INDEX IF NOT EXISTS ix_order_items_rest_prod
        ON order_items (rest_id, prod_id)
        WHERE prod_id IS NOT NULL;

      CREATE INDEX IF NOT EXISTS ix_order_items_order_offer
        ON order_items (order_id, offer_id)
        WHERE offer_id IS NOT NULL;

      CREATE INDEX IF NOT EXISTS ix_order_item_addons_rest_addon
        ON order_item_addons (rest_id, addon_id)
        WHERE addon_id IS NOT NULL;
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP INDEX IF EXISTS ix_order_item_addons_rest_addon;
      DROP INDEX IF EXISTS ix_order_items_order_offer;
      DROP INDEX IF EXISTS ix_order_items_rest_prod;

      DROP INDEX IF EXISTS ix_orders_customer_status_created;
      DROP INDEX IF EXISTS ix_orders_company_driver;
      CREATE INDEX ix_orders_company_driver
        ON orders (company_id, driver_id);

      DROP INDEX IF EXISTS ix_orders_rest_status;
      CREATE INDEX ix_orders_rest_status
        ON orders (rest_id, status, created_at);

      DROP INDEX IF EXISTS ix_orders_picked_up_at;
      CREATE INDEX ix_orders_picked_up_updated
        ON orders (updated_at)
        WHERE status = 'Picked_Up';

      ALTER TABLE orders DROP COLUMN IF EXISTS picked_up_at;

      DROP INDEX IF EXISTS ix_offers_rest_starts_id;
      DROP INDEX IF EXISTS ix_offers_rest_active_window;
      CREATE INDEX ix_offers_rest_active_window
        ON offers (rest_id, is_active, starts_at, expires_at);

      DROP INDEX IF EXISTS ix_offers_public_active_window;
      CREATE INDEX ix_offers_public_active_window
        ON offers (starts_at, expires_at, rest_id)
        WHERE is_active = true;

      CREATE INDEX IF NOT EXISTS ix_offers_active_expires
        ON offers (expires_at)
        WHERE is_active = true;

      DROP INDEX IF EXISTS uq_categories_rest_title_norm;
      ALTER TABLE categories DROP CONSTRAINT IF EXISTS ck_categories_title_trimmed;

      ALTER TABLE device_tokens DROP CONSTRAINT IF EXISTS fk_device_tokens_session;
      ALTER TABLE device_tokens
        ADD CONSTRAINT fk_device_tokens_session
        FOREIGN KEY (session_id) REFERENCES auth_sessions(session_id)
        ON DELETE CASCADE ON UPDATE RESTRICT;
      DROP INDEX IF EXISTS uq_auth_sessions_user_session;

      DROP INDEX IF EXISTS ix_search_restaurants_all_title_trgm;
      DROP INDEX IF EXISTS ix_search_users_fullname_trgm;
      DROP INDEX IF EXISTS ix_users_active_created_id;
      DROP INDEX IF EXISTS ix_users_active_flag_created_id;
      DROP INDEX IF EXISTS ix_users_active_role_created_id;
      DROP INDEX IF EXISTS uq_users_single_admin;
      ALTER TABLE users DROP CONSTRAINT IF EXISTS ck_users_deleted_state;

      ALTER TABLE products DROP CONSTRAINT IF EXISTS fk_products_restaurant;
    `);
  }
}
