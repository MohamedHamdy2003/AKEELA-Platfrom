import 'reflect-metadata';
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
  OperationalOrdersQuery,
  normalizeOrderIdQuery,
} from '../src/modules/orders/orders.dto';

test('normalizeOrderIdQuery strips hash prefix, whitespace, and converts Arabic/Persian digits', () => {
  assert.equal(normalizeOrderIdQuery(' #1248 '), '1248');
  assert.equal(normalizeOrderIdQuery('#١٢٤٨'), '1248');
  assert.equal(normalizeOrderIdQuery('۱۲۴۸'), '1248');
  assert.equal(normalizeOrderIdQuery('   '), undefined);
  assert.equal(normalizeOrderIdQuery('###'), undefined);
});

test('OperationalOrdersQuery validates order_id search and sort options', async () => {
  for (const sort of ['newest', 'oldest', 'order_id_desc', 'order_id_asc']) {
    const valid = plainToInstance(OperationalOrdersQuery, {
      order_id: '#١٢٤٨',
      sort,
    });
    assert.equal(valid.order_id, '1248');
    assert.equal(valid.sort, sort);
    assert.equal((await validate(valid)).length, 0);
  }

  const invalidOrderId = plainToInstance(OperationalOrdersQuery, {
    order_id: 'abc',
  });
  assert.equal((await validate(invalidOrderId)).length, 1);

  const zeroOrderId = plainToInstance(OperationalOrdersQuery, {
    order_id: '0',
  });
  assert.equal((await validate(zeroOrderId)).length, 1);

  const invalidSort = plainToInstance(OperationalOrdersQuery, {
    sort: 'total_price',
  });
  assert.equal((await validate(invalidSort)).length, 1);
});
