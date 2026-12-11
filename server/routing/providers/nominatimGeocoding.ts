import { ProviderTimeoutError, ProviderUnavailableError } from '../errors.ts';
import type { ResolvedLocation } from '../types.ts';
import type { GeocodingProvider } from './base.ts';

const NOMINATIM_SEARCH_URL = 'https://nominatim.openstreetmap.org/search';
const NOMINATIM_MIN_INTERVAL_MS = 1050;

let nominatimQueue: Promise<void> = Promise.resolve();
let lastNominatimRequestAt = 0;

function acquireNominatimSlot(): Promise<void> {
  const next = nominatimQueue.then(async () => {
    const waitMs = NOMINATIM_MIN_INTERVAL_MS - (Date.now() - lastNominatimRequestAt);
    if (waitMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
    lastNominatimRequestAt = Date.now();
  });
  nominatimQueue = next.catch(() => {});
  return next;
}

export class NominatimGeocodingProvider implements GeocodingProvider {
  public readonly providerName = 'nominatim';
  private readonly timeoutMs: number;

  constructor(timeoutMs = 10_000) {
    this.timeoutMs = timeoutMs;
  }

  public async geocode(query: string, limit = 5): Promise<ResolvedLocation[]> {
    const url = new URL(NOMINATIM_SEARCH_URL);
    url.searchParams.set('q', query.trim());
    url.searchParams.set('format', 'jsonv2');
    url.searchParams.set('addressdetails', '1');
    url.searchParams.set('limit', String(Math.max(1, Math.min(limit, 10))));

    let response: Response;
    try {
      await acquireNominatimSlot();
      response = await fetch(url, {
        headers: { 'User-Agent': 'RouteWise-Weather-Truck-Routing/1.0' },
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error: unknown) {
      if (error instanceof DOMException && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
        throw new ProviderTimeoutError('Geocoding provider timed out while validating location.');
      }
      throw new ProviderUnavailableError('Unable to reach Nominatim geocoding service.');
    }

    if (response.status === 429) {
      throw new ProviderUnavailableError(
        'Geocoding provider rate limit reached. Please retry shortly.',
        503,
        'PROVIDER_RATE_LIMITED',
      );
    }
    if (!response.ok) {
      throw new ProviderUnavailableError(`Geocoding provider returned HTTP ${response.status}.`);
    }

    let items: unknown;
    try {
      items = await response.json();
    } catch {
      throw new ProviderUnavailableError('Geocoding provider returned malformed JSON.');
    }

    if (!Array.isArray(items)) return [];

    const results: ResolvedLocation[] = [];
    for (const raw of items) {
      if (!raw || typeof raw !== 'object') continue;
      const item = raw as Record<string, unknown>;
      const lat = Number(item.lat);
      const lng = Number(item.lon);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;

      const label = String(item.display_name ?? '').trim();
      if (!label) continue;
      const shortName = String(item.name || label.split(',')[0]).trim();

      results.push({
        id: `osm.${item.place_id ?? `${lng.toFixed(5)}-${lat.toFixed(5)}`}`,
        label,
        short_name: shortName,
        latitude: lat,
        longitude: lng,
        coordinates: [lng, lat],
        place_type: String(item.addresstype ?? item.type ?? 'place'),
      });
    }
    return results;
  }
}
