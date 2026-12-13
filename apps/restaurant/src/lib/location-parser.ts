export type ParsedLocationResult =
  | { kind: 'ok'; latitude: string; longitude: string }
  | { kind: 'short_link' }
  | { kind: 'invalid' };

function normalizeDigits(input: string): string {
  return input
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/\u066B/g, '.')
    .replace(/[\u060C\u066C]/g, ',')
    .trim();
}

function buildValid(latRaw: string, lngRaw: string): ParsedLocationResult {
  const lat = Number(latRaw);
  const lng = Number(lngRaw);
  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    Math.abs(lat) > 90 ||
    Math.abs(lng) > 180
  ) {
    return { kind: 'invalid' };
  }
  return {
    kind: 'ok',
    latitude: lat.toFixed(7),
    longitude: lng.toFixed(7),
  };
}

/**
 * Extracts coordinates from raw "lat, lng" text, Google Maps URLs,
 * or OpenStreetMap URLs. Detects short Google Maps links that cannot
 * be resolved directly in the browser.
 */
export function parseLocationInput(raw: string): ParsedLocationResult {
  const normalized = normalizeDigits(raw);
  if (!normalized) return { kind: 'invalid' };

  let decoded = normalized;
  try {
    decoded = decodeURIComponent(normalized);
  } catch {
    // Keep normalized string if percent-encoding is malformed.
  }

  // 1. Google Maps exact pin (!3dLAT!4dLNG) — most accurate for place links.
  const googlePin = decoded.match(
    /!3d(-?\d{1,2}(?:\.\d+)?)!4d(-?\d{1,3}(?:\.\d+)?)/,
  );
  if (googlePin) return buildValid(googlePin[1]!, googlePin[2]!);

  // 2. Query parameter (?q=lat,lng, ?query=lat,lng, ?ll=lat,lng, ?center=lat,lng, ?destination=lat,lng)
  const queryCoords = decoded.match(
    /[?&](?:q|query|ll|center|destination)=(-?\d{1,2}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)/i,
  );
  if (queryCoords) return buildValid(queryCoords[1]!, queryCoords[2]!);

  // 3. Google Maps viewport (@lat,lng)
  const atCoords = decoded.match(
    /@(-?\d{1,2}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)/,
  );
  if (atCoords) return buildValid(atCoords[1]!, atCoords[2]!);

  // 4. OpenStreetMap (?mlat=...&mlon=... or #map=zoom/lat/lng)
  const osmMlat = decoded.match(/[?&]mlat=(-?\d{1,2}(?:\.\d+)?)/i);
  const osmMlon = decoded.match(/[?&]mlon=(-?\d{1,3}(?:\.\d+)?)/i);
  if (osmMlat && osmMlon) return buildValid(osmMlat[1]!, osmMlon[1]!);

  const osmHash = decoded.match(
    /#map=\d+\/(-?\d{1,2}(?:\.\d+)?)\/(-?\d{1,3}(?:\.\d+)?)/i,
  );
  if (osmHash) return buildValid(osmHash[1]!, osmHash[2]!);

  // 5. Short redirect Google Maps links (cannot be expanded client-side due to CORS).
  if (/\b(?:maps\.app\.goo\.gl|goo\.gl\/maps)\b/i.test(decoded)) {
    return { kind: 'short_link' };
  }

  // 6. Plain coordinates ("30.5965, 32.2723" or "30.5965 32.2723")
  const plain = normalized.match(
    /^(-?\d{1,2}(?:\.\d+)?)\s*[,\s]+\s*(-?\d{1,3}(?:\.\d+)?)$/,
  );
  if (plain) return buildValid(plain[1]!, plain[2]!);

  return { kind: 'invalid' };
}

export function buildGoogleMapsUrl(
  latitude: string,
  longitude: string,
): string {
  const lat = Number(latitude);
  const lng = Number(longitude);
  if (
    latitude.trim() &&
    longitude.trim() &&
    Number.isFinite(lat) &&
    Math.abs(lat) <= 90 &&
    Number.isFinite(lng) &&
    Math.abs(lng) <= 180
  ) {
    return `https://www.google.com/maps/search/?api=1&query=${lat.toFixed(7)},${lng.toFixed(7)}`;
  }
  return 'https://www.google.com/maps';
}
