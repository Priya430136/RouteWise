import {
  MissingProviderTokenError,
  ProviderTimeoutError,
  ProviderUnavailableError,
} from '../errors.ts';
import type { ResolvedLocation } from '../types.ts';
import type { GeocodingProvider } from './base.ts';

const MAPBOX_GEOCODING_BASE_URL = 'https://api.mapbox.com/geocoding/v5/mapbox.places';

export class MapboxGeocodingProvider implements GeocodingProvider {
  public readonly providerName = 'mapbox';
  private readonly accessToken: string;
  private readonly timeoutMs: number;

  constructor(accessToken: string, timeoutMs = 10_000) {
    this.accessToken = accessToken.trim();
    this.timeoutMs = timeoutMs;
  }

  public async geocode(query: string, limit = 5): Promise<ResolvedLocation[]> {
    if (!this.accessToken) {
      throw new MissingProviderTokenError(
        'Mapbox access token is not configured on the server. Set MAPBOX_ACCESS_TOKEN in the backend environment.',
      );
    }

    const clampedLimit = Math.max(1, Math.min(limit, 10));
    const url = new URL(`${MAPBOX_GEOCODING_BASE_URL}/${encodeURIComponent(query.trim())}.json`);
    url.searchParams.set('access_token', this.accessToken);
    url.searchParams.set('limit', String(clampedLimit));
    url.searchParams.set('types', 'address,place,postcode,locality,region,poi');
    url.searchParams.set('autocomplete', 'true');

    let response: Response;
    try {
      response = await fetch(url, { signal: AbortSignal.timeout(this.timeoutMs) });
    } catch (error: unknown) {
      if (error instanceof DOMException && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
        throw new ProviderTimeoutError('Geocoding provider timed out while validating the location.');
      }
      throw new ProviderUnavailableError('Unable to communicate with the geocoding provider.');
    }

    if (response.status === 401 || response.status === 403) {
      throw new MissingProviderTokenError(
        'Mapbox rejected the configured access token. Verify MAPBOX_ACCESS_TOKEN.',
      );
    }
    if (response.status === 429) {
      throw new ProviderUnavailableError(
        'Geocoding provider rate limit reached. Please retry shortly.',
        503,
        'PROVIDER_RATE_LIMITED',
      );
    }
    if (!response.ok) {
      throw new ProviderUnavailableError(
        `Geocoding provider returned an error (HTTP ${response.status}).`,
      );
    }

    let data: { features?: unknown[] };
    try {
      data = (await response.json()) as { features?: unknown[] };
    } catch {
      throw new ProviderUnavailableError('Geocoding provider returned malformed JSON.');
    }

    if (!Array.isArray(data.features)) {
      return [];
    }

    const results: ResolvedLocation[] = [];
    for (const rawFeature of data.features) {
      if (!rawFeature || typeof rawFeature !== 'object') continue;
      const feature = rawFeature as Record<string, unknown>;
      const center = feature.center;
      if (!Array.isArray(center) || center.length < 2) continue;

      const lng = Number(center[0]);
      const lat = Number(center[1]);
      if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;

      const label = String(feature.place_name ?? feature.text ?? '').trim();
      if (!label) continue;

      const shortName = String(feature.text ?? label).trim();
      const placeTypes = feature.place_type;
      const placeType =
        Array.isArray(placeTypes) && placeTypes.length > 0 ? String(placeTypes[0]) : 'place';

      results.push({
        id: String(feature.id ?? `mapbox-${lng.toFixed(5)}-${lat.toFixed(5)}`),
        label,
        short_name: shortName,
        latitude: lat,
        longitude: lng,
        coordinates: [lng, lat],
        place_type: placeType,
      });
    }

    return results;
  }
}
