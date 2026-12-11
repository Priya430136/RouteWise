import type { LocationForecastSeries } from './types.ts';

const DEFAULT_TTL_MS = 15 * 60 * 1000; // 15 minutes
const MAX_CACHE_ENTRIES = 2000;

export function buildWeatherCacheKey(
  latitude: number,
  longitude: number,
  startDateIso: string,
  endDateIso: string,
): string {
  return `rw:weather:v1:${latitude.toFixed(2)}:${longitude.toFixed(2)}:${startDateIso}:${endDateIso}`;
}

export class WeatherForecastCache {
  private readonly store = new Map<string, { value: LocationForecastSeries; expiresAt: number }>();
  private readonly ttlMs: number;

  constructor(ttlMs = DEFAULT_TTL_MS) {
    this.ttlMs = ttlMs;
  }

  public get(
    latitude: number,
    longitude: number,
    startDateIso: string,
    endDateIso: string,
  ): LocationForecastSeries | null {
    const key = buildWeatherCacheKey(latitude, longitude, startDateIso, endDateIso);
    const entry = this.store.get(key);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
      this.store.delete(key);
      return null;
    }
    return entry.value;
  }

  public set(
    latitude: number,
    longitude: number,
    startDateIso: string,
    endDateIso: string,
    value: LocationForecastSeries,
  ): void {
    const key = buildWeatherCacheKey(latitude, longitude, startDateIso, endDateIso);
    if (this.store.size >= MAX_CACHE_ENTRIES && !this.store.has(key)) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey !== undefined) {
        this.store.delete(oldestKey);
      }
    }
    this.store.set(key, { value, expiresAt: Date.now() + this.ttlMs });
  }
}

export const sharedWeatherCache = new WeatherForecastCache();
