import {
  MissingProviderTokenError,
  NoRouteFoundError,
  ProviderTimeoutError,
  ProviderUnavailableError,
} from '../errors.ts';
import type { GeoPoint, RawProviderRoute } from '../types.ts';
import type { RoutingProvider } from './base.ts';

const MAPBOX_DIRECTIONS_BASE_URL = 'https://api.mapbox.com/directions/v5/mapbox/driving';

export class MapboxDirectionsProvider implements RoutingProvider {
  public readonly providerName = 'mapbox';
  private readonly accessToken: string;
  private readonly timeoutMs: number;

  constructor(accessToken: string, timeoutMs = 15_000) {
    this.accessToken = accessToken.trim();
    this.timeoutMs = timeoutMs;
  }

  public async getRoutes(
    origin: GeoPoint,
    destination: GeoPoint,
    maxAlternatives = 3,
  ): Promise<RawProviderRoute[]> {
    if (!this.accessToken) {
      throw new MissingProviderTokenError(
        'Mapbox access token is not configured on the server. Set MAPBOX_ACCESS_TOKEN in the backend environment.',
      );
    }

    const coordsSegment =
      `${origin.longitude.toFixed(6)},${origin.latitude.toFixed(6)};` +
      `${destination.longitude.toFixed(6)},${destination.latitude.toFixed(6)}`;

    const url = new URL(`${MAPBOX_DIRECTIONS_BASE_URL}/${coordsSegment}`);
    url.searchParams.set('access_token', this.accessToken);
    url.searchParams.set('alternatives', 'true');
    url.searchParams.set('geometries', 'geojson');
    url.searchParams.set('overview', 'full');
    url.searchParams.set('steps', 'true');
    url.searchParams.set('annotations', 'duration,distance');

    let response: Response;
    try {
      response = await fetch(url, { signal: AbortSignal.timeout(this.timeoutMs) });
    } catch (error: unknown) {
      if (error instanceof DOMException && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
        throw new ProviderTimeoutError(
          'Routing provider timed out while calculating alternative routes.',
        );
      }
      throw new ProviderUnavailableError('Unable to communicate with the routing provider.');
    }

    if (response.status === 401 || response.status === 403) {
      throw new MissingProviderTokenError(
        'Mapbox rejected the configured access token. Verify MAPBOX_ACCESS_TOKEN.',
      );
    }
    if (response.status === 422) {
      throw new NoRouteFoundError('Unable to compute a drivable route between these coordinates.');
    }
    if (response.status === 429) {
      throw new ProviderUnavailableError(
        'Routing provider rate limit reached. Please retry shortly.',
        503,
        'PROVIDER_RATE_LIMITED',
      );
    }
    if (!response.ok) {
      throw new ProviderUnavailableError(
        `Routing provider returned an error (HTTP ${response.status}).`,
      );
    }

    let data: Record<string, unknown>;
    try {
      data = (await response.json()) as Record<string, unknown>;
    } catch {
      throw new ProviderUnavailableError('Routing provider returned malformed JSON.');
    }

    const code = typeof data.code === 'string' ? data.code : '';
    if (code === 'NoRoute' || code === 'NoSegment') {
      throw new NoRouteFoundError(
        'No drivable highway route was found between the specified origin and destination.',
      );
    }
    if (code && code !== 'Ok') {
      throw new ProviderUnavailableError(
        typeof data.message === 'string' ? data.message : `Routing provider returned code '${code}'.`,
      );
    }

    const rawRoutes = data.routes;
    if (!Array.isArray(rawRoutes) || rawRoutes.length === 0) {
      throw new NoRouteFoundError('Routing provider returned no drivable routes for this trip.');
    }

    const parsed: RawProviderRoute[] = [];
    for (let i = 0; i < Math.min(rawRoutes.length, maxAlternatives); i += 1) {
      const route = rawRoutes[i] as Record<string, unknown>;
      const geometry = route?.geometry as Record<string, unknown> | undefined;
      if (!geometry || geometry.type !== 'LineString' || !Array.isArray(geometry.coordinates)) {
        continue;
      }

      const coordinates: [number, number][] = [];
      for (const pair of geometry.coordinates) {
        if (!Array.isArray(pair) || pair.length < 2) continue;
        const lng = Number(pair[0]);
        const lat = Number(pair[1]);
        if (Number.isFinite(lng) && Number.isFinite(lat)) {
          coordinates.push([lng, lat]);
        }
      }
      if (coordinates.length < 2) continue;

      const distanceMeters = Number(route.distance);
      const durationSeconds = Number(route.duration);
      if (!Number.isFinite(distanceMeters) || !Number.isFinite(durationSeconds)) continue;

      const summaries: string[] = [];
      const segmentDurations: number[] = [];
      const segmentDistances: number[] = [];

      if (Array.isArray(route.legs)) {
        for (const rawLeg of route.legs) {
          if (!rawLeg || typeof rawLeg !== 'object') continue;
          const leg = rawLeg as Record<string, unknown>;
          if (typeof leg.summary === 'string' && leg.summary.trim()) {
            summaries.push(leg.summary.trim());
          }
          const annotation = leg.annotation as Record<string, unknown> | undefined;
          if (annotation && Array.isArray(annotation.duration)) {
            for (const d of annotation.duration) {
              if (typeof d === 'number' && Number.isFinite(d)) segmentDurations.push(d);
            }
          }
          if (annotation && Array.isArray(annotation.distance)) {
            for (const d of annotation.distance) {
              if (typeof d === 'number' && Number.isFinite(d)) segmentDistances.push(d);
            }
          }
        }
      }

      parsed.push({
        summary: summaries.length > 0 ? summaries.join(' / ') : `Route Option ${i + 1}`,
        distance_meters: distanceMeters,
        duration_seconds: durationSeconds,
        coordinates,
        segment_durations: segmentDurations,
        segment_distances: segmentDistances,
      });
    }

    if (parsed.length === 0) {
      throw new NoRouteFoundError('Routing provider returned routes without usable GeoJSON geometry.');
    }

    return parsed;
  }
}
