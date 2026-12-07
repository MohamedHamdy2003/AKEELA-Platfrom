import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddUserDeletedAt1795400000000 implements MigrationInterface {
  name = 'AddUserDeletedAt1795400000000';

  async up(q: QueryRunner): Promise<void> {
    await q.query(
      `ALTER TABLE users ADD COLUMN IF NOT EXISTS deleted_at timestamptz`,
    );
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE users DROP COLUMN IF EXISTS deleted_at`);
  }
}
