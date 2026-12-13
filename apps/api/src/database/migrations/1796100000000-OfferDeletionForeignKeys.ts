import { MigrationInterface, QueryRunner } from 'typeorm';

export class OfferDeletionForeignKeys1796100000000 implements MigrationInterface {
  name = 'OfferDeletionForeignKeys1796100000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
ALTER TABLE cart_items DROP CONSTRAINT fk_cart_items_offer;
ALTER TABLE cart_items
  ADD CONSTRAINT fk_cart_items_offer
  FOREIGN KEY (rest_id, offer_id) REFERENCES offers(rest_id, offer_id)
  ON DELETE CASCADE ON UPDATE RESTRICT;

ALTER TABLE order_items DROP CONSTRAINT fk_order_items_offer;
ALTER TABLE order_items
  ADD CONSTRAINT fk_order_items_offer
  FOREIGN KEY (rest_id, offer_id) REFERENCES offers(rest_id, offer_id)
  ON DELETE SET NULL (offer_id) ON UPDATE RESTRICT;
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
ALTER TABLE order_items DROP CONSTRAINT fk_order_items_offer;
ALTER TABLE order_items
  ADD CONSTRAINT fk_order_items_offer
  FOREIGN KEY (rest_id, offer_id) REFERENCES offers(rest_id, offer_id)
  ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE cart_items DROP CONSTRAINT fk_cart_items_offer;
ALTER TABLE cart_items
  ADD CONSTRAINT fk_cart_items_offer
  FOREIGN KEY (rest_id, offer_id) REFERENCES offers(rest_id, offer_id)
  ON DELETE RESTRICT ON UPDATE RESTRICT;
    `);
  }
}
