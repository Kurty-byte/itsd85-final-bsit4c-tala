export interface PlaceSuggestion {
  id: string;
  name: string;
  subtitle: string;
  lat: number;
  lng: number;
}

interface PhotonFeature {
  geometry?: {
    coordinates?: [number, number];
  };
  properties?: {
    osm_id?: number;
    osm_type?: string;
    name?: string;
    housenumber?: string;
    street?: string;
    district?: string;
    locality?: string;
    city?: string;
    county?: string;
    state?: string;
    country?: string;
  };
}

interface PhotonResponse {
  features?: PhotonFeature[];
}

export interface SearchPlacesOptions {
  bias?: [number, number];
  limit?: number;
  signal?: AbortSignal;
}

function roundCoord(value: number): number {
  return Number(value.toFixed(6));
}

function formatPhotonFeature(feature: PhotonFeature, index: number): PlaceSuggestion | null {
  const coords = feature.geometry?.coordinates;
  if (!coords || coords.length < 2) return null;
  const [rawLng, rawLat] = coords;
  if (!Number.isFinite(rawLat) || !Number.isFinite(rawLng)) return null;
  if (Math.abs(rawLat) > 90 || Math.abs(rawLng) > 180) return null;

  const p = feature.properties ?? {};
  const streetLine = [p.housenumber, p.street].filter(Boolean).join(' ').trim();
  const primary = (p.name || streetLine || p.locality || p.city || p.state || p.country || '').trim();
  if (!primary) return null;

  const secondaryParts: string[] = [];
  const seen = new Set<string>([primary.toLowerCase()]);
  for (const part of [streetLine, p.district, p.locality, p.city, p.county, p.state, p.country]) {
    const clean = part?.trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    secondaryParts.push(clean);
  }

  const lat = roundCoord(rawLat);
  const lng = roundCoord(rawLng);
  const id = p.osm_id ? `${p.osm_type ?? 'N'}-${p.osm_id}-${index}` : `${lat},${lng}-${index}`;

  return {
    id,
    name: primary,
    subtitle: secondaryParts.join(', '),
    lat,
    lng,
  };
}

/**
 * Type-ahead place search backed by OpenStreetMap's Photon geocoder.
 * Accepts an optional [lat, lng] bias so nearby campus/local places rank first.
 */
export async function searchPlaces(
  query: string,
  options: SearchPlacesOptions = {},
): Promise<PlaceSuggestion[]> {
  const trimmed = query.trim();
  if (trimmed.length < 2) return [];

  const params = new URLSearchParams({
    q: trimmed,
    limit: String(options.limit ?? 5),
  });
  if (options.bias) {
    const [lat, lng] = options.bias;
    if (Number.isFinite(lat) && Number.isFinite(lng)) {
      params.set('lat', String(lat));
      params.set('lon', String(lng));
    }
  }

  const res = await fetch(`https://photon.komoot.io/api/?${params.toString()}`, {
    signal: options.signal,
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) {
    throw new Error(`Place search failed (${res.status})`);
  }

  const data = (await res.json()) as PhotonResponse;
  const features = Array.isArray(data.features) ? data.features : [];
  const results: PlaceSuggestion[] = [];
  const dedupe = new Set<string>();

  for (let i = 0; i < features.length; i++) {
    const parsed = formatPhotonFeature(features[i], i);
    if (!parsed) continue;
    const key = `${parsed.name.toLowerCase()}|${parsed.subtitle.toLowerCase()}`;
    if (dedupe.has(key)) continue;
    dedupe.add(key);
    results.push(parsed);
  }

  return results;
}

export function formatDistance(meters: number): string {
  if (!Number.isFinite(meters) || meters <= 0) return '0 m';
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(2)} km`;
}
