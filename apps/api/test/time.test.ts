import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import {
  cairoDateString,
  cairoDayStartUtc,
  cairoTimestamp,
  msUntilNextCairoMidnight,
} from '../src/common/time';
test('Cairo timestamps preserve instants and use winter/summer offsets', () => {
  for (const [input, expected] of [
    ['2026-01-15T22:30:00.123Z', '2026-01-16T00:30:00.123+02:00'],
    ['2026-07-15T22:30:00.123Z', '2026-07-16T01:30:00.123+03:00'],
  ] as const) {
    const output = cairoTimestamp(new Date(input));
    assert.equal(output, expected);
    assert.equal(Date.parse(output), Date.parse(input));
  }
});
test('Cairo date string and next-midnight delay handle winter and summer offsets', () => {
  assert.equal(
    cairoDateString(new Date('2026-01-15T22:30:00.000Z')),
    '2026-01-16',
  );
  assert.equal(
    cairoDateString(new Date('2026-07-15T20:30:00.000Z')),
    '2026-07-15',
  );
  // 2026-01-16 23:59:00+02:00 = 2026-01-16T21:59:00Z -> next 00:00:05 Cairo is 65s away
  const delay = msUntilNextCairoMidnight(new Date('2026-01-16T21:59:00.000Z'));
  assert.equal(delay, 65_000);
});
test('cairoDayStartUtc resolves exact Africa/Cairo midnight across winter, summer, and DST transitions', () => {
  // Winter (+02:00)
  assert.equal(
    cairoDayStartUtc('2026-01-15').toISOString(),
    '2026-01-14T22:00:00.000Z',
  );
  // Summer (+03:00)
  assert.equal(
    cairoDayStartUtc('2026-07-15').toISOString(),
    '2026-07-14T21:00:00.000Z',
  );
  // Egypt spring-forward day (last Friday of April 2026 = 2026-04-24, 00:00 jumps to 01:00+03:00)
  assert.equal(
    cairoDayStartUtc('2026-04-24').toISOString(),
    '2026-04-23T22:00:00.000Z',
  );
  // Egypt fall-back day (last Friday of October 2026 = 2026-10-30, 00:00 is +02:00)
  assert.equal(
    cairoDayStartUtc('2026-10-30').toISOString(),
    '2026-10-29T22:00:00.000Z',
  );
});
