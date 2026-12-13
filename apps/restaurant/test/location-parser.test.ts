import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import {
  buildGoogleMapsUrl,
  parseLocationInput,
} from '../src/lib/location-parser.ts';

test('parseLocationInput extracts coordinates from Google Maps URLs, OSM URLs, and raw text', () => {
  // Exact place pin (!3d...!4d...) takes precedence over viewport (@lat,lng)
  assert.deepEqual(
    parseLocationInput(
      'https://www.google.com/maps/place/Test/@30.1000,31.2000,17z/data=!3m1!4b1!4m6!3m5!1s0x0!8m2!3d30.5965123!4d32.2723456',
    ),
    { kind: 'ok', latitude: '30.5965123', longitude: '32.2723456' },
  );

  // Google Maps ?q= and @lat,lng formats
  assert.deepEqual(
    parseLocationInput(
      'https://www.google.com/maps/search/?api=1&query=30.5965%2C32.2723',
    ),
    { kind: 'ok', latitude: '30.5965000', longitude: '32.2723000' },
  );
  assert.deepEqual(
    parseLocationInput('https://www.google.com/maps/@30.0444,31.2357,18z'),
    { kind: 'ok', latitude: '30.0444000', longitude: '31.2357000' },
  );

  // OpenStreetMap URL
  assert.deepEqual(
    parseLocationInput(
      'https://www.openstreetmap.org/?mlat=30.5965&mlon=32.2723#map=18/30.5965/32.2723',
    ),
    { kind: 'ok', latitude: '30.5965000', longitude: '32.2723000' },
  );

  // Plain text including Arabic digits and comma
  assert.deepEqual(parseLocationInput(' ٣٠.٥٩٦٥ ، ٣٢.٢٧٢٣ '), {
    kind: 'ok',
    latitude: '30.5965000',
    longitude: '32.2723000',
  });

  // Short Google Maps links report short_link guidance
  assert.deepEqual(parseLocationInput('https://maps.app.goo.gl/AbCdEf123456'), {
    kind: 'short_link',
  });

  // Out-of-range or garbage returns invalid
  assert.deepEqual(parseLocationInput('95.0, 32.0'), { kind: 'invalid' });
  assert.deepEqual(parseLocationInput('not a location'), { kind: 'invalid' });
});

test('buildGoogleMapsUrl formats valid coordinates or falls back to Google Maps home', () => {
  assert.equal(
    buildGoogleMapsUrl('30.5965', '32.2723'),
    'https://www.google.com/maps/search/?api=1&query=30.5965000,32.2723000',
  );
  assert.equal(buildGoogleMapsUrl('', ''), 'https://www.google.com/maps');
});
