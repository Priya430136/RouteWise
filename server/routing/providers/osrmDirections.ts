import {
  NoRouteFoundError,
  ProviderTimeoutError,
  ProviderUnavailableError,
} from '../errors.ts';
import type { GeoPoint, RawProviderRoute } from '../types.ts';
import type { RoutingProvider } from './base.ts';

const OSRM_DIRECTIONS_BASE_URL = 'https://router.project-osrm.org/route/v1/driving';

export class OsrmDirectionsProvider implements RoutingProvider {
  public readonly providerName = 'osrm';
  private readonly baseUrl: string;
  private readonly timeoutMs: number;

  constructor(baseUrl = OSRM_DIRECTIONS_BASE_URL, timeoutMs = 15_000) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.timeoutMs = timeoutMs;
  }

  public async getRoutes(
    origin: GeoPoint,
    destination: GeoPoint,
    maxAlternatives = 3,
  ): Promise<RawProviderRoute[]> {
    const coords =
      `${origin.longitude.toFixed(6)},${origin.latitude.toFixed(6)};` +
      `${destination.longitude.toFixed(6)},${destination.latitude.toFixed(6)}`;

    const url = new URL(`${this.baseUrl}/${coords}`);
    url.searchParams.set('alternatives', String(Math.max(1, Math.min(maxAlternatives, 3))));
    url.searchParams.set('geometries', 'geojson');
    url.searchParams.set('overview', 'full');
    url.searchParams.set('steps', 'true');
    url.searchParams.set('annotations', 'duration,distance');

    let response: Response;
    try {
      response = await fetch(url, { signal: AbortSignal.timeout(this.timeoutMs) });
    } catch (error: unknown) {
      if (error instanceof DOMException && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
        throw new ProviderTimeoutError('Routing provider timed out while calculating routes.');
      }
      throw new ProviderUnavailableError('Unable to reach OSRM routing service.');
    }

    if (!response.ok) {
      throw new ProviderUnavailableError(`Routing provider returned HTTP ${response.status}.`);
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
        typeof data.message === 'string' ? data.message : `OSRM error: ${code}`,
      );
    }

    const rawRoutes = data.routes;
    if (!Array.isArray(rawRoutes) || rawRoutes.length === 0) {
      throw new NoRouteFoundError('Routing provider returned no drivable routes.');
    }

    const parsed: RawProviderRoute[] = [];
    for (let i = 0; i < Math.min(rawRoutes.length, maxAlternatives); i += 1) {
      const route = rawRoutes[i] as Record<string, unknown>;
      const geom = route?.geometry as Record<string, unknown> | undefined;
      if (!geom || geom.type !== 'LineString' || !Array.isArray(geom.coordinates)) continue;

      const coordinates: [number, number][] = [];
      for (const pair of geom.coordinates) {
        if (!Array.isArray(pair) || pair.length < 2) continue;
        const lng = Number(pair[0]);
        const lat = Number(pair[1]);
        if (Number.isFinite(lng) && Number.isFinite(lat)) coordinates.push([lng, lat]);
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
          const ann = leg.annotation as Record<string, unknown> | undefined;
          if (ann && Array.isArray(ann.duration)) {
            for (const d of ann.duration) {
              if (typeof d === 'number' && Number.isFinite(d)) segmentDurations.push(d);
            }
          }
          if (ann && Array.isArray(ann.distance)) {
            for (const d of ann.distance) {
              if (typeof d === 'number' && Number.isFinite(d)) segmentDistances.push(d);
            }
          }
        }
      }

      const baseSummary = summaries.length > 0 ? summaries.join(' / ') : `Corridor Option ${i + 1}`;
      const alreadyUsed = parsed.some((item) => item.summary === baseSummary);
      parsed.push({
        summary: alreadyUsed ? `${baseSummary} (Alt ${i + 1})` : baseSummary,
        distance_meters: distanceMeters,
        duration_seconds: durationSeconds,
        coordinates,
        segment_durations: segmentDurations,
        segment_distances: segmentDistances,
      });
    }

    if (parsed.length === 0) {
      throw new NoRouteFoundError('Routing provider returned no usable GeoJSON routes.');
    }

    return parsed;
  }
}
