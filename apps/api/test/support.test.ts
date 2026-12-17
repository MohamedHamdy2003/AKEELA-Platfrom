import 'reflect-metadata';
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
  CreateSupportPhoneDto,
  ListAdminSupportPhonesQuery,
  UpdateSupportPhoneDto,
  normalizeSupportPhone,
} from '../src/modules/support/support.dto';

test('normalizeSupportPhone strips separators and converts Arabic/Persian digits', () => {
  assert.equal(normalizeSupportPhone(' +٢٠ ١٠٠-١٢٣ (٤٥٦٧) '), '+201001234567');
  assert.equal(normalizeSupportPhone(' ٠١٠٠-١٢٣-٤٥٦٧ '), '01001234567');
  assert.equal(normalizeSupportPhone('۱۹۱۲۳'), '19123');
});

test('CreateSupportPhoneDto validates local numbers without +, international numbers, hotlines, and nullable hours', async () => {
  const local = plainToInstance(CreateSupportPhoneDto, {
    label: 'خدمة العملاء',
    phone_number: '0100-123-4567',
    has_whatsapp: true,
  });
  assert.equal(local.phone_number, '01001234567');
  assert.equal((await validate(local)).length, 0);

  const intl = plainToInstance(CreateSupportPhoneDto, {
    label: '  خدمة العملاء الرئيسية  ',
    phone_number: '+20 100-123-4567',
    has_whatsapp: true,
    working_hours: '   ',
  });
  assert.equal(intl.label, 'خدمة العملاء الرئيسية');
  assert.equal(intl.phone_number, '+201001234567');
  assert.equal(intl.working_hours, null);
  assert.equal((await validate(intl)).length, 0);

  const hotline = plainToInstance(CreateSupportPhoneDto, {
    label: 'الخط الساخن',
    phone_number: '19123',
    has_whatsapp: false,
    working_hours: '24 ساعة',
  });
  assert.equal((await validate(hotline)).length, 0);

  const invalid = plainToInstance(CreateSupportPhoneDto, {
    label: 'أ',
    phone_number: '123',
  });
  const errs = await validate(invalid);
  assert.equal(errs.length, 2);

  const invalidChars = plainToInstance(CreateSupportPhoneDto, {
    label: 'دعم',
    phone_number: '010abc1234',
  });
  assert.equal((await validate(invalidChars)).length, 1);

  const update = plainToInstance(UpdateSupportPhoneDto, {
    working_hours: null,
    display_order: 2,
  });
  assert.equal((await validate(update)).length, 0);

  const nullNonNullableUpdate = plainToInstance(UpdateSupportPhoneDto, {
    label: null,
    phone_number: null,
    display_order: null,
    is_active: null,
  });
  assert.equal((await validate(nullNonNullableUpdate)).length, 4);

  const q = plainToInstance(ListAdminSupportPhonesQuery, {
    is_active: 'false',
  });
  assert.equal(q.is_active, false);
  assert.equal((await validate(q)).length, 0);
});
