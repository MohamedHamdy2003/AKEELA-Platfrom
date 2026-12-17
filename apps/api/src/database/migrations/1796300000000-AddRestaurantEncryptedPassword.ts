import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddRestaurantEncryptedPassword1796300000000 implements MigrationInterface {
  name = 'AddRestaurantEncryptedPassword1796300000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE restaurant_profiles
        ADD COLUMN IF NOT EXISTS portal_password_enc TEXT NULL;
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE restaurant_profiles
        DROP COLUMN IF EXISTS portal_password_enc;
    `);
  }
}
