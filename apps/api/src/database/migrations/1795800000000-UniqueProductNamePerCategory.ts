import { MigrationInterface, QueryRunner } from 'typeorm';

export class UniqueProductNamePerCategory1795800000000 implements MigrationInterface {
  name = 'UniqueProductNamePerCategory1795800000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      -- 1. Trim leading and trailing whitespace on existing product names.
      UPDATE products
        SET prod_name = btrim(prod_name)
        WHERE prod_name <> btrim(prod_name);

      -- 2. Safely unlink any pre-existing duplicate categorized products within the same
      --    (rest_id, cat_id, normalize_search_text(prod_name)) while keeping the active/oldest row linked.
      WITH ranked AS (
        SELECT
          prod_id,
          ROW_NUMBER() OVER (
            PARTITION BY rest_id, cat_id, normalize_search_text(prod_name)
            ORDER BY is_active DESC, prod_id ASC
          ) AS rn
        FROM products
        WHERE cat_id IS NOT NULL
      )
      UPDATE products p
        SET cat_id = NULL, is_active = false, updated_at = NOW()
        FROM ranked
        WHERE p.prod_id = ranked.prod_id AND ranked.rn > 1;

      -- 3. Enforce trimmed product names and normalized uniqueness per (rest_id, cat_id) for categorized products.
      ALTER TABLE products
        ADD CONSTRAINT ck_products_name_trimmed
        CHECK (prod_name = btrim(prod_name));

      CREATE UNIQUE INDEX IF NOT EXISTS uq_products_rest_cat_name_norm
        ON products ((rest_id::text || ':' || cat_id::text || ':' || normalize_search_text(prod_name)))
        WHERE cat_id IS NOT NULL;
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP INDEX IF EXISTS uq_products_rest_cat_name_norm;
      ALTER TABLE products DROP CONSTRAINT IF EXISTS ck_products_name_trimmed;
    `);
  }
}
