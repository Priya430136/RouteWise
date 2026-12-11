import type { GeoPoint, RawProviderRoute, ResolvedLocation } from '../types.ts';

export interface GeocodingProvider {
  readonly providerName: string;
  geocode(query: string, limit?: number): Promise<ResolvedLocation[]>;
}

export interface RoutingProvider {
  readonly providerName: string;
  getRoutes(
    origin: GeoPoint,
    destination: GeoPoint,
    maxAlternatives?: number,
  ): Promise<RawProviderRoute[]>;
}
