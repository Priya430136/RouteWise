import type { GeocodingProvider, RoutingProvider } from './base.ts';
import { MapboxDirectionsProvider } from './mapboxDirections.ts';
import { MapboxGeocodingProvider } from './mapboxGeocoding.ts';
import { NominatimGeocodingProvider } from './nominatimGeocoding.ts';
import { OsrmDirectionsProvider } from './osrmDirections.ts';

function shouldUseOsrmFallback(token: string): boolean {
  const forced = (process.env.ROUTING_PROVIDER ?? '').trim().toLowerCase();
  if (forced === 'mapbox') return false;
  if (forced === 'osrm') return true;
  const allowFallback = (process.env.ALLOW_OSRM_FALLBACK ?? 'true').trim().toLowerCase();
  return !token.trim() && ['1', 'true', 'yes'].includes(allowFallback);
}

export function getActiveRoutingProviderName(): string {
  const token = process.env.MAPBOX_ACCESS_TOKEN ?? '';
  return shouldUseOsrmFallback(token) ? 'osrm' : 'mapbox';
}

export function createGeocodingProvider(): GeocodingProvider {
  const token = process.env.MAPBOX_ACCESS_TOKEN ?? '';
  if (shouldUseOsrmFallback(token)) {
    return new NominatimGeocodingProvider();
  }
  return new MapboxGeocodingProvider(token);
}

export function createRoutingProvider(): RoutingProvider {
  const token = process.env.MAPBOX_ACCESS_TOKEN ?? '';
  if (shouldUseOsrmFallback(token)) {
    return new OsrmDirectionsProvider();
  }
  return new MapboxDirectionsProvider(token);
}
