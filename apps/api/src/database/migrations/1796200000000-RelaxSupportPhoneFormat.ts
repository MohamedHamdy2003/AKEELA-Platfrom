import { MigrationInterface, QueryRunner } from 'typeorm';

export class RelaxSupportPhoneFormat1796200000000 implements MigrationInterface {
  name = 'RelaxSupportPhoneFormat1796200000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE support_phones
        DROP CONSTRAINT IF EXISTS ck_support_phones_number_format,
        DROP CONSTRAINT IF EXISTS ck_support_phones_whatsapp_e164;

      ALTER TABLE support_phones
        ADD CONSTRAINT ck_support_phones_number_format
          CHECK (phone_number ~ '^\\+?[0-9]{4,15}$'),
        ADD CONSTRAINT ck_support_phones_whatsapp_e164
          CHECK (NOT has_whatsapp OR phone_number ~ '^\\+?[0-9]{8,15}$');

      UPDATE support_phones
        SET is_active = true, updated_at = NOW()
        WHERE is_active = false;
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE support_phones
        DROP CONSTRAINT IF EXISTS ck_support_phones_number_format,
        DROP CONSTRAINT IF EXISTS ck_support_phones_whatsapp_e164;

      ALTER TABLE support_phones
        ADD CONSTRAINT ck_support_phones_number_format
          CHECK (phone_number ~ '^(\\+[1-9][0-9]{7,14}|[1-9][0-9]{3,5})$'),
        ADD CONSTRAINT ck_support_phones_whatsapp_e164
          CHECK (NOT has_whatsapp OR phone_number ~ '^\\+[1-9][0-9]{7,14}$');
    `);
  }
}
