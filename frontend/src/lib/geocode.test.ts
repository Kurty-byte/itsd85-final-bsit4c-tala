import { afterEach, describe, expect, it, vi } from 'vitest';
import { formatDistance, searchPlaces } from './geocode';

describe('searchPlaces', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('returns an empty array without fetching for queries shorter than 2 characters', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    expect(await searchPlaces('')).toEqual([]);
    expect(await searchPlaces(' a ')).toEqual([]);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('builds the Photon URL with bias coordinates and parses/deduplicates features', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          features: [
            {
              geometry: { coordinates: [125.05151234, 7.85961234] },
              properties: {
                osm_id: 101,
                osm_type: 'W',
                name: 'CISC Building',
                street: 'University Ave',
                city: 'Maramag',
                state: 'Bukidnon',
                country: 'Philippines',
              },
            },
            // Duplicate label should be skipped
            {
              geometry: { coordinates: [125.05151234, 7.85961234] },
              properties: {
                osm_id: 102,
                osm_type: 'W',
                name: 'CISC Building',
                street: 'University Ave',
                city: 'Maramag',
                state: 'Bukidnon',
                country: 'Philippines',
              },
            },
            // Invalid coordinates should be ignored
            {
              geometry: { coordinates: [999, 7.8] },
              properties: { name: 'Bad Point' },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    const results = await searchPlaces('CISC', { bias: [7.8596, 125.0515], limit: 5 });

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const url = new URL(fetchSpy.mock.calls[0][0] as string);
    expect(url.origin + url.pathname).toBe('https://photon.komoot.io/api/');
    expect(url.searchParams.get('q')).toBe('CISC');
    expect(url.searchParams.get('limit')).toBe('5');
    expect(url.searchParams.get('lat')).toBe('7.8596');
    expect(url.searchParams.get('lon')).toBe('125.0515');

    expect(results).toEqual([
      {
        id: 'W-101-0',
        name: 'CISC Building',
        subtitle: 'University Ave, Maramag, Bukidnon, Philippines',
        lat: 7.859612,
        lng: 125.051512,
      },
    ]);
  });

  it('throws on non-OK HTTP responses', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('error', { status: 503 }));
    await expect(searchPlaces('Campus')).rejects.toThrow('Place search failed (503)');
  });
});

describe('formatDistance', () => {
  it('formats meters and kilometers clearly', () => {
    expect(formatDistance(0)).toBe('0 m');
    expect(formatDistance(42.4)).toBe('42 m');
    expect(formatDistance(999.4)).toBe('999 m');
    expect(formatDistance(1250)).toBe('1.25 km');
  });
});
