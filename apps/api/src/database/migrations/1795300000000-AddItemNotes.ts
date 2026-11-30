import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddItemNotes1795300000000 implements MigrationInterface {
  name = 'AddItemNotes1795300000000';

  async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE cart_items ADD COLUMN IF NOT EXISTS notes text`);
    await q.query(
      `ALTER TABLE order_items ADD COLUMN IF NOT EXISTS notes text`,
    );
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE order_items DROP COLUMN IF EXISTS notes`);
    await q.query(`ALTER TABLE cart_items DROP COLUMN IF EXISTS notes`);
  }
}
