import { MigrationInterface, QueryRunner } from 'typeorm';

export class PerformanceIndexes1796000000000 implements MigrationInterface {
  name = 'PerformanceIndexes1796000000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS ix_products_rest_created
        ON products (rest_id, created_at, prod_id);

      CREATE INDEX IF NOT EXISTS ix_restaurant_profiles_created
        ON restaurant_profiles (created_at, rest_id);

      CREATE INDEX IF NOT EXISTS ix_addons_rest_scope_id
        ON addons (rest_id, scope, addon_id);
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP INDEX IF EXISTS ix_addons_rest_scope_id;
      DROP INDEX IF EXISTS ix_restaurant_profiles_created;
      DROP INDEX IF EXISTS ix_products_rest_created;
    `);
  }
}
