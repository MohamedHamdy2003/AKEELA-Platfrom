import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import {
  decryptRestaurantPassword,
  encryptRestaurantPassword,
} from '../src/common/crypto/credential-vault';

const secret = 'test-vault-secret-012345678901234567890123456789';

test('encryptRestaurantPassword and decryptRestaurantPassword roundtrip ASCII and Unicode passwords with unique IVs', () => {
  const first = encryptRestaurantPassword('RestPass!2026', '42', secret);
  const second = encryptRestaurantPassword('RestPass!2026', '42', secret);
  assert.notEqual(first, second);
  assert.ok(first.startsWith('v1:'));
  assert.ok(!first.includes('RestPass!2026'));
  assert.equal(decryptRestaurantPassword(first, '42', secret), 'RestPass!2026');
  assert.equal(
    decryptRestaurantPassword(second, '42', secret),
    'RestPass!2026',
  );

  const arabic = encryptRestaurantPassword('مطعم_أكيلة_2026!', '99', secret);
  assert.equal(
    decryptRestaurantPassword(arabic, '99', secret),
    'مطعم_أكيلة_2026!',
  );
});

test('decryptRestaurantPassword rejects wrong userId AAD, wrong secret, and tampered payloads', () => {
  const encoded = encryptRestaurantPassword('SecretPass123', '42', secret);
  assert.equal(decryptRestaurantPassword(encoded, '43', secret), null);
  assert.equal(
    decryptRestaurantPassword(
      encoded,
      '42',
      'different-secret-0123456789012345',
    ),
    null,
  );

  const parts = encoded.split(':');
  const tamperedTag = `${parts[0]}:${parts[1]}:${Buffer.alloc(16, 7).toString('base64')}:${parts[3]}`;
  assert.equal(decryptRestaurantPassword(tamperedTag, '42', secret), null);
  assert.equal(decryptRestaurantPassword('invalid-format', '42', secret), null);
  assert.equal(decryptRestaurantPassword(null, '42', secret), null);
});
