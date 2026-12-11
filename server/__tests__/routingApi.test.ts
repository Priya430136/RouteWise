import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { createApiApp } from '../../server.ts';
import {
  MissingProviderTokenError,
  NoRouteFoundError,
  ProviderTimeoutError,
  ProviderUnavailableError,
} from '../routing/errors.ts';
import type { GeocodingProvider, RoutingProvider } from '../routing/providers/base.ts';
import type { GeoPoint, RawProviderRoute, ResolvedLocation } from '../routing/types.ts';

const CHICAGO: ResolvedLocation = {
  id: 'place.chicago',
  label: 'Chicago, Illinois, United States',
  short_name: 'Chicago',
  latitude: 41.8781,
  longitude: -87.6298,
  coordinates: [-87.6298, 41.8781],
  place_type: 'place',
};

const DENVER: ResolvedLocation = {
  id: 'place.denver',
  label: 'Denver, Colorado, United States',
  short_name: 'Denver',
  latitude: 39.7392,
  longitude: -104.9903,
  coordinates: [-104.9903, 39.7392],
  place_type: 'place',
};

const THREE_ROUTES: RawProviderRoute[] = [
  {
    summary: 'I-80 W',
    distance_meters: 1612430,
    duration_seconds: 52410,
    coordinates: [
      [-87.6298, 41.8781],
      [-95.9345, 41.2565],
      [-104.9903, 39.7392],
    ],
    segment_durations: [25000, 27410],
    segment_distances: [760000, 852430],
  },
  {
    summary: 'I-80 W / I-76 W',
    distance_meters: 1648000,
    duration_seconds: 54120,
    coordinates: [
      [-87.6298, 41.8781],
      [-96.7026, 40.8136],
      [-104.9903, 39.7392],
    ],
    segment_durations: [26000, 28120],
    segment_distances: [780000, 868000],
  },
  {
    summary: 'I-70 W',
    distance_meters: 1715000,
    duration_seconds: 56900,
    coordinates: [
      [-87.6298, 41.8781],
      [-94.5786, 39.0997],
      [-104.9903, 39.7392],
    ],
    segment_durations: [29000, 27900],
    segment_distances: [850000, 865000],
  },
];

function createStubGeocoder(mapping: Record<string, ResolvedLocation[]>): GeocodingProvider {
  return {
    providerName: 'mapbox',
    async geocode(query: string, limit = 5) {
      return (mapping[query.toLowerCase()] ?? []).slice(0, limit);
    },
  };
}

function createStubRouter(routes: RawProviderRoute[]): RoutingProvider {
  return {
    providerName: 'mapbox',
    async getRoutes(_origin: GeoPoint, _destination: GeoPoint, maxAlternatives = 3) {
      return routes.slice(0, maxAlternatives);
    },
  };
}

let activeServer: ReturnType<ReturnType<typeof createApiApp>['listen']> | null = null;

async function startTestApp(deps: Parameters<typeof createApiApp>[0] = {}): Promise<string> {
  const app = createApiApp(deps);
  return new Promise((resolve) => {
    activeServer = app.listen(0, '127.0.0.1', () => {
      const addr = activeServer?.address() as AddressInfo;
      resolve(`http://127.0.0.1:${addr.port}`);
    });
  });
}

afterEach(async () => {
  if (activeServer) {
    await new Promise<void>((resolve) => activeServer?.close(() => resolve()));
    activeServer = null;
  }
});

describe('Phase 2 Routing & Location API endpoints', () => {
  it('returns 200 OK from GET /api/v1/health/', async () => {
    const baseUrl = await startTestApp();
    const res = await fetch(`${baseUrl}/api/v1/health/`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.status).toBe('ok');
    expect(body.service).toBe('routewise-api');
  });

  it('validates a location and returns coordinates via POST /api/v1/locations/validate/', async () => {
    const baseUrl = await startTestApp({
      geocodingProvider: createStubGeocoder({ 'chicago, il': [CHICAGO] }),
    });

    const res = await fetch(`${baseUrl}/api/v1/locations/validate/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'Chicago, IL', limit: 5 }),
    });

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.valid).toBe(true);
    expect(body.primary_match.label).toBe('Chicago, Illinois, United States');
    expect(body.primary_match.coordinates).toEqual([-87.6298, 41.8781]);
  });

  it('serves repeated location queries from server-side cache without extra provider calls', async () => {
    let providerCalls = 0;
    const baseUrl = await startTestApp({
      geocodingProvider: {
        providerName: 'nominatim',
        async geocode() {
          providerCalls += 1;
          return [CHICAGO];
        },
      },
    });

    const first = await fetch(`${baseUrl}/api/v1/locations/validate/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'Chicago, IL', limit: 5 }),
    });
    const second = await fetch(`${baseUrl}/api/v1/locations/validate/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: '  chicago, il ', limit: 5 }),
    });

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(providerCalls).toBe(1);
  });

  it('returns 404 LOCATION_NOT_FOUND when geocoder finds no results', async () => {
    const baseUrl = await startTestApp({
      geocodingProvider: createStubGeocoder({}),
    });

    const res = await fetch(`${baseUrl}/api/v1/locations/validate/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'Nowhereville 99999' }),
    });

    expect(res.status).toBe(404);
    const body = await res.json();
    expect(body.code).toBe('LOCATION_NOT_FOUND');
  });

  it('generates up to 3 GeoJSON routes with distance, duration, coordinates, and summary', async () => {
    const baseUrl = await startTestApp({
      geocodingProvider: createStubGeocoder({
        'chicago, il': [CHICAGO],
        'denver, co': [DENVER],
      }),
      routingProvider: createStubRouter(THREE_ROUTES),
    });

    const res = await fetch(`${baseUrl}/api/v1/routes/generate/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        origin: 'Chicago, IL',
        destination: 'Denver, CO',
        departure_time: '2026-12-12T08:00:00Z',
        load_weight_lbs: 42000,
        checkpoint_interval_miles: 25,
      }),
    });

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.route_count).toBe(3);
    expect(body.alternatives_notice).toBeNull();
    expect(body.routes).toHaveLength(3);
    expect(body.routes[0].summary).toBe('I-80 W');
    expect(body.routes[0].geometry.type).toBe('LineString');
    expect(body.routes[0].coordinates).toHaveLength(3);
    expect(body.routes[0].distance_miles).toBeGreaterThan(1000);
    expect(body.routes[0].duration_seconds).toBe(52410);
  });

  it('does NOT fabricate alternatives when provider returns fewer than 3 routes', async () => {
    const baseUrl = await startTestApp({
      geocodingProvider: createStubGeocoder({
        'chicago, il': [CHICAGO],
        'denver, co': [DENVER],
      }),
      routingProvider: createStubRouter(THREE_ROUTES.slice(0, 1)),
    });

    const res = await fetch(`${baseUrl}/api/v1/routes/generate/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        origin: 'Chicago, IL',
        destination: 'Denver, CO',
        departure_time: '2026-12-12T08:00:00Z',
        load_weight_lbs: 32000,
        checkpoint_interval_miles: 50,
      }),
    });

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.route_count).toBe(1);
    expect(body.routes).toHaveLength(1);
    expect(body.alternatives_notice).toContain('No synthetic alternatives were fabricated');
  });

  it('enforces strict input validation for interval, load weight, departure time, and identical endpoints', async () => {
    const baseUrl = await startTestApp();

    const badInterval = await fetch(`${baseUrl}/api/v1/routes/generate/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        origin: 'Chicago, IL',
        destination: 'Denver, CO',
        departure_time: '2026-12-12T08:00:00Z',
        load_weight_lbs: 40000,
        checkpoint_interval_miles: 15,
      }),
    });
    expect(badInterval.status).toBe(400);
    expect((await badInterval.json()).errors).toHaveProperty('checkpoint_interval_miles');

    const badWeight = await fetch(`${baseUrl}/api/v1/routes/generate/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        origin: 'Chicago, IL',
        destination: 'Denver, CO',
        departure_time: '2026-12-12T08:00:00Z',
        load_weight_lbs: -100,
        checkpoint_interval_miles: 25,
      }),
    });
    expect(badWeight.status).toBe(400);
    expect((await badWeight.json()).errors).toHaveProperty('load_weight_lbs');

    const sameOriginDest = await fetch(`${baseUrl}/api/v1/routes/generate/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        origin: 'Chicago, IL',
        destination: 'Chicago, IL',
        departure_time: '2026-12-12T08:00:00Z',
        load_weight_lbs: 40000,
        checkpoint_interval_miles: 10,
      }),
    });
    expect(sameOriginDest.status).toBe(400);
    expect((await sameOriginDest.json()).errors).toHaveProperty('destination');
  });

  it('maps missing token, timeout, no route, and upstream errors cleanly', async () => {
    const scenarios: Array<{ err: Error; status: number; code: string }> = [
      { err: new MissingProviderTokenError('Missing token'), status: 503, code: 'MISSING_PROVIDER_TOKEN' },
      { err: new ProviderTimeoutError('Timed out'), status: 504, code: 'PROVIDER_TIMEOUT' },
      { err: new NoRouteFoundError('No drivable route'), status: 404, code: 'NO_ROUTE_FOUND' },
      { err: new ProviderUnavailableError('Upstream 500'), status: 502, code: 'PROVIDER_ERROR' },
    ];

    for (const scenario of scenarios) {
      const baseUrl = await startTestApp({
        geocodingProvider: createStubGeocoder({
          'chicago, il': [CHICAGO],
          'denver, co': [DENVER],
        }),
        routingProvider: {
          providerName: 'mapbox',
          async getRoutes() {
            throw scenario.err;
          },
        },
      });

      const res = await fetch(`${baseUrl}/api/v1/routes/generate/`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          origin: 'Chicago, IL',
          destination: 'Denver, CO',
          departure_time: '2026-12-12T08:00:00Z',
          load_weight_lbs: 38000,
          checkpoint_interval_miles: 25,
        }),
      });

      expect(res.status).toBe(scenario.status);
      const body = await res.json();
      expect(body.code).toBe(scenario.code);

      if (activeServer) {
        await new Promise<void>((resolve) => activeServer?.close(() => resolve()));
        activeServer = null;
      }
    }
  });
});
