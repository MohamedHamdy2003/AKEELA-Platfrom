import 'reflect-metadata';
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
  AddCartItemDto,
  UpdateCartItemDto,
} from '../src/modules/cart/cart.dto';

test('AddCartItemDto & UpdateCartItemDto trim optional per-item notes, convert blank to null, and enforce 500-char max', async () => {
  const withNote = plainToInstance(AddCartItemDto, {
    rest_id: '10',
    prod_id: '200',
    quantity: 1,
    notes: '  بدون بصل  ',
  });
  assert.equal(withNote.notes, 'بدون بصل');
  assert.deepEqual(
    await validate(withNote, { whitelist: true, forbidNonWhitelisted: true }),
    [],
  );

  const blankNote = plainToInstance(AddCartItemDto, {
    rest_id: '10',
    prod_id: '200',
    quantity: 1,
    notes: '   ',
  });
  assert.equal(blankNote.notes, null);
  assert.deepEqual(
    await validate(blankNote, { whitelist: true, forbidNonWhitelisted: true }),
    [],
  );

  const tooLong = plainToInstance(AddCartItemDto, {
    rest_id: '10',
    prod_id: '200',
    quantity: 1,
    notes: 'x'.repeat(501),
  });
  const tooLongErrors = await validate(tooLong, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  assert.ok(tooLongErrors.some((e) => e.property === 'notes'));

  const clearOnPatch = plainToInstance(UpdateCartItemDto, { notes: null });
  assert.equal(clearOnPatch.notes, null);
  assert.deepEqual(
    await validate(clearOnPatch, {
      whitelist: true,
      forbidNonWhitelisted: true,
    }),
    [],
  );

  const nonStringOnPatch = plainToInstance(UpdateCartItemDto, { notes: 12345 });
  const nonStringErrors = await validate(nonStringOnPatch, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  assert.ok(nonStringErrors.some((e) => e.property === 'notes'));
});
