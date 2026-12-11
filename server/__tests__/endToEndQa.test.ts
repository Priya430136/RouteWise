import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { createApiApp } from '../../server.ts';
import {
  LocationNotFoundError,
  NoRouteFoundError,
  ProviderTimeoutError,
  ProviderUnavailableError,
} from '../routing/errors.ts';
import type { GeocodingProvider, RoutingProvider } from '../routing/providers/base.ts';
import type { RawProviderRoute, ResolvedLocation } from '../routing/types.ts';
import { WeatherForecastCache } from '../weather/cache.ts';
import {
  WeatherProviderRateLimitError,
  WeatherProviderTimeoutError,
  WeatherProviderUnavailableError,
} from '../weather/errors.ts';
import type { WeatherProvider } from '../weather/providers/base.ts';
import { haversineMiles } from '../weather/sampler.ts';

let activeServer: ReturnType<ReturnType<typeof createApiApp>['listen']> | null = null;

async function startServer(deps: Parameters<typeof createApiApp>[0] = {}): Promise<string> {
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
  delete process.env.ROUTING_PROVIDER;
  delete process.env.MAPBOX_ACCESS_TOKEN;
});

const milesPerDeg = haversineMiles(0, 0, 0, 1);

const ORIGIN: ResolvedLocation = {
  id: 'orig-1',
  label: 'Origin Hub, CO',
  short_name: 'Origin Hub',
  latitude: 0,
  longitude: 0,
  coordinates: [0, 0],
  place_type: 'place',
};

const DEST: ResolvedLocation = {
  id: 'dest-1',
  label: 'Destination Hub, WY',
  short_name: 'Destination Hub',
  latitude: 0,
  longitude: 100 / milesPerDeg,
  coordinates: [100 / milesPerDeg, 0],
  place_type: 'place',
};

function makeLinearCoords(latOffset: number): [number, number][] {
  return [
    [0, 0],
    [25 / milesPerDeg, latOffset],
    [50 / milesPerDeg, latOffset],
    [75 / milesPerDeg, latOffset],
    [100 / milesPerDeg, 0],
  ];
}

const okGeocoder: GeocodingProvider = {
  providerName: 'mapbox',
  async geocode(q) {
    return q.toLowerCase().includes('origin') ? [ORIGIN] : [DEST];
  },
};

function makeHourlyWeather(
  departureIso: string,
  fn: (lat: number, lng: number, hourIdx: number) => { wind: number | null; rain: number | null; snow: number | null; temp: number | null },
): WeatherProvider {
  const depMs = Date.parse(departureIso);
  return {
    providerName: 'open-meteo',
    async fetchHourlyForecasts(coords) {
      return coords.map(([lat, lng]) => ({
        latitude: lat,
        longitude: lng,
        hourly: Array.from({ length: 49 }, (_, h) => {
          const vals = fn(lat, lng, h);
          return {
            forecast_timestamp: new Date(depMs + h * 3600 * 1000).toISOString(),
            wind_speed_mph: vals.wind,
            rain_in_hr: vals.rain,
            snow_in_hr: vals.snow,
            temperature_f: vals.temp,
            weather_code: 2,
          };
        }),
      }));
    },
  };
}

describe('Phase 8 End-to-End Integration & QA Suite', () => {
  const departureIso = '2026-12-12T08:00:00.000Z';

  it('1. Displays and ranks 3 alternative routes in exact Spotter priority order', async () => {
    const router: RoutingProvider = {
      providerName: 'mapbox',
      async getRoutes(): Promise<RawProviderRoute[]> {
        return [
          {
            summary: 'I-80 Direct (Fastest, Severe Wind)',
            distance_meters: 160934,
            duration_seconds: 5400,
            coordinates: makeLinearCoords(0.3),
            segment_durations: [],
            segment_distances: [],
          },
          {
            summary: 'US-30 Mid (High Rain)',
            distance_meters: 165000,
            duration_seconds: 6300,
            coordinates: makeLinearCoords(0.0),
            segment_durations: [],
            segment_distances: [],
          },
          {
            summary: 'I-70 South (Longest, Calm)',
            distance_meters: 175000,
            duration_seconds: 7200,
            coordinates: makeLinearCoords(-0.3),
            segment_durations: [],
            segment_distances: [],
          },
        ];
      },
    };

    const weather = makeHourlyWeather(departureIso, (lat) => {
      if (lat > 0.15) return { wind: 48, rain: 0, snow: 0, temp: 34 }; // Severe for 25k lb
      if (lat > -0.15) return { wind: 15, rain: 0.35, snow: 0, temp: 40 }; // High rain
      return { wind: 12, rain: 0, snow: 0, temp: 44 }; // Low
    });

    const baseUrl = await startServer({
      geocodingProvider: okGeocoder,
      routingProvider: router,
      weatherProvider: weather,
      weatherCache: new WeatherForecastCache(),
    });

    const res = await fetch(`${baseUrl}/api/v1/routes/analyze/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        origin: 'Origin Hub',
        destination: 'Destination Hub',
        departure_time: departureIso,
        load_weight_lbs: 25_000,
        checkpoint_interval_miles: 25,
      }),
    });

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.route_count).toBe(3);
    expect(body.routes).toHaveLength(3);
    expect(body.recommendation.recommended_route_id).toBe('route-3');
    expect(body.routes.map((r: { route_id: string }) => r.route_id)).toEqual([
      'route-3',
      'route-2',
      'route-1',
    ]);
    expect(body.routes[0].is_recommended).toBe(true);
    expect(body.routes[1].is_recommended).toBe(false);
    expect(body.routes[2].is_recommended).toBe(false);
  });

  it('2. Rejects invalid inputs with structured 400 VALIDATION_ERROR', async () => {
    const baseUrl = await startServer({
      geocodingProvider: okGeocoder,
      weatherCache: new WeatherForecastCache(),
    });

    const badPayloadRes = await fetch(`${baseUrl}/api/v1/routes/analyze/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        origin: 'A',
        destination: 'A',
        departure_time: 'not-a-date',
        load_weight_lbs: -500,
        checkpoint_interval_miles: 15,
      }),
    });

    expect(badPayloadRes.status).toBe(400);
    const badBody = await badPayloadRes.json();
    expect(badBody.code).toBe('VALIDATION_ERROR');
    expect(badBody.errors).toHaveProperty('origin');
    expect(badBody.errors).toHaveProperty('departure_time');
    expect(badBody.errors).toHaveProperty('load_weight_lbs');
    expect(badBody.errors).toHaveProperty('checkpoint_interval_miles');

    const sameEndpointsRes = await fetch(`${baseUrl}/api/v1/routes/analyze/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        origin: 'Chicago, IL',
        destination: 'chicago, il',
        departure_time: departureIso,
        load_weight_lbs: 30_000,
        checkpoint_interval_miles: 25,
      }),
    });
    expect(sameEndpointsRes.status).toBe(400);
    const sameBody = await sameEndpointsRes.json();
    expect(sameBody.errors).toHaveProperty('destination');
  });

  it('3. Fails honestly with 503 MISSING_PROVIDER_TOKEN when Mapbox is required without token', async () => {
    process.env.ROUTING_PROVIDER = 'mapbox';
    process.env.MAPBOX_ACCESS_TOKEN = '';

    const baseUrl = await startServer({ weatherCache: new WeatherForecastCache() });
    const res = await fetch(`${baseUrl}/api/v1/routes/analyze/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        origin: 'Denver, CO',
        destination: 'Cheyenne, WY',
        departure_time: departureIso,
        load_weight_lbs: 35_000,
        checkpoint_interval_miles: 25,
      }),
    });

    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body.code).toBe('MISSING_PROVIDER_TOKEN');
  });

  it('4. Propagates routing and weather API failures honestly (never hides errors)', async () => {
    // 4a. Routing timeout -> 504
    const timeoutUrl = await startServer({
      geocodingProvider: okGeocoder,
      routingProvider: {
        providerName: 'mapbox',
        async getRoutes() {
          throw new ProviderTimeoutError('Mapbox Directions timed out.');
        },
      },
      weatherCache: new WeatherForecastCache(),
    });
    const rTimeout = await fetch(`${timeoutUrl}/api/v1/routes/analyze/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        origin: 'Origin Hub',
        destination: 'Destination Hub',
        departure_time: departureIso,
        load_weight_lbs: 35_000,
        checkpoint_interval_miles: 25,
      }),
    });
    expect(rTimeout.status).toBe(504);
    expect((await rTimeout.json()).code).toBe('PROVIDER_TIMEOUT');
    await new Promise<void>((resolve) => activeServer?.close(() => resolve()));
    activeServer = null;

    // 4b. Unresolvable location -> 404
    const notFoundUrl = await startServer({
      geocodingProvider: {
        providerName: 'mapbox',
        async geocode() {
          throw new LocationNotFoundError('Location not found.');
        },
      },
      weatherCache: new WeatherForecastCache(),
    });
    const rNotFound = await fetch(`${notFoundUrl}/api/v1/routes/analyze/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        origin: 'Atlantis Nowhere',
        destination: 'Destination Hub',
        departure_time: departureIso,
        load_weight_lbs: 35_000,
        checkpoint_interval_miles: 25,
      }),
    });
    expect(rNotFound.status).toBe(404);
    expect((await rNotFound.json()).code).toBe('LOCATION_NOT_FOUND');
    await new Promise<void>((resolve) => activeServer?.close(() => resolve()));
    activeServer = null;

    // 4c. Weather provider rate limit -> 503 & timeout -> 504 & outage -> 502
    const singleRouteProvider: RoutingProvider = {
      providerName: 'mapbox',
      async getRoutes() {
        return [
          {
            summary: 'I-80',
            distance_meters: 160934,
            duration_seconds: 6000,
            coordinates: makeLinearCoords(0),
            segment_durations: [],
            segment_distances: [],
          },
        ];
      },
    };

    const cases = [
      { err: new WeatherProviderRateLimitError('Rate limited'), status: 503, code: 'WEATHER_PROVIDER_RATE_LIMITED' },
      { err: new WeatherProviderTimeoutError('Open-Meteo timeout'), status: 504, code: 'WEATHER_PROVIDER_TIMEOUT' },
      { err: new WeatherProviderUnavailableError('Open-Meteo 502'), status: 502, code: 'WEATHER_PROVIDER_ERROR' },
      { err: new ProviderUnavailableError('Routing down'), status: 502, code: 'PROVIDER_ERROR' },
      { err: new NoRouteFoundError('No highway'), status: 404, code: 'NO_ROUTE_FOUND' },
    ];

    for (const c of cases) {
      const url = await startServer({
        geocodingProvider: okGeocoder,
        routingProvider: singleRouteProvider,
        weatherProvider: {
          providerName: 'open-meteo',
          async fetchHourlyForecasts() {
            throw c.err;
          },
        },
        weatherCache: new WeatherForecastCache(),
      });
      const res = await fetch(`${url}/api/v1/routes/analyze/`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          origin: 'Origin Hub',
          destination: 'Destination Hub',
          departure_time: departureIso,
          load_weight_lbs: 35_000,
          checkpoint_interval_miles: 25,
        }),
      });
      expect(res.status).toBe(c.status);
      expect((await res.json()).code).toBe(c.code);
      await new Promise<void>((resolve) => activeServer?.close(() => resolve()));
      activeServer = null;
    }
  });

  it('5. Does not fabricate alternatives when provider returns only 1 route', async () => {
    const baseUrl = await startServer({
      geocodingProvider: okGeocoder,
      routingProvider: {
        providerName: 'mapbox',
        async getRoutes() {
          return [
            {
              summary: 'I-25 Sole Corridor',
              distance_meters: 160934,
              duration_seconds: 6000,
              coordinates: makeLinearCoords(0),
              segment_durations: [],
              segment_distances: [],
            },
          ];
        },
      },
      weatherProvider: makeHourlyWeather(departureIso, () => ({
        wind: 14,
        rain: 0,
        snow: 0,
        temp: 45,
      })),
      weatherCache: new WeatherForecastCache(),
    });

    const res = await fetch(`${baseUrl}/api/v1/routes/analyze/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        origin: 'Origin Hub',
        destination: 'Destination Hub',
        departure_time: departureIso,
        load_weight_lbs: 35_000,
        checkpoint_interval_miles: 25,
      }),
    });

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.route_count).toBe(1);
    expect(body.routes).toHaveLength(1);
    expect(body.alternatives_notice).toBeTruthy();
    expect(body.recommendation.deciding_factor).toBe('single_route');
  });

  it('6. Handles missing weather data cleanly without fabricating Low risk', async () => {
    const baseUrl = await startServer({
      geocodingProvider: okGeocoder,
      routingProvider: {
        providerName: 'mapbox',
        async getRoutes() {
          return [
            {
              summary: 'I-80 Missing Weather',
              distance_meters: 160934,
              duration_seconds: 6000,
              coordinates: makeLinearCoords(0),
              segment_durations: [],
              segment_distances: [],
            },
          ];
        },
      },
      weatherProvider: {
        providerName: 'open-meteo',
        async fetchHourlyForecasts(coords) {
          return coords.map(([lat, lng]) => ({
            latitude: lat,
            longitude: lng,
            hourly: [],
          }));
        },
      },
      weatherCache: new WeatherForecastCache(),
    });

    const res = await fetch(`${baseUrl}/api/v1/routes/analyze/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        origin: 'Origin Hub',
        destination: 'Destination Hub',
        departure_time: departureIso,
        load_weight_lbs: 35_000,
        checkpoint_interval_miles: 50,
      }),
    });

    expect(res.status).toBe(200);
    const body = await res.json();
    const route = body.routes[0];
    expect(route.available_weather_count).toBe(0);
    expect(route.missing_weather_count).toBe(route.checkpoint_count);
    expect(route.risk_summary.average_risk_score).toBeNull();
    expect(route.checkpoints[0].weather_status).toBe('missing_data');
    expect(route.checkpoints[0].risk.risk_status).toBe('unavailable');
    expect(route.checkpoints[0].risk.overall_risk).toBeNull();
  });

  it('7. Flags all routes unsafe with null recommended_route_id when every route hits No Travel', async () => {
    const baseUrl = await startServer({
      geocodingProvider: okGeocoder,
      routingProvider: {
        providerName: 'mapbox',
        async getRoutes() {
          return [
            {
              summary: 'I-80 Blizzard',
              distance_meters: 160934,
              duration_seconds: 6000,
              coordinates: makeLinearCoords(0.2),
              segment_durations: [],
              segment_distances: [],
            },
            {
              summary: 'I-70 Gale',
              distance_meters: 170000,
              duration_seconds: 7200,
              coordinates: makeLinearCoords(-0.2),
              segment_durations: [],
              segment_distances: [],
            },
          ];
        },
      },
      weatherProvider: makeHourlyWeather(departureIso, (lat) =>
        lat > 0
          ? { wind: 20, rain: 0, snow: 3.5, temp: 18 } // Snow > 3.0 -> No Travel
          : { wind: 58, rain: 0, snow: 0, temp: 25 }, // Wind >= 55 -> No Travel
      ),
      weatherCache: new WeatherForecastCache(),
    });

    const res = await fetch(`${baseUrl}/api/v1/routes/analyze/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        origin: 'Origin Hub',
        destination: 'Destination Hub',
        departure_time: departureIso,
        load_weight_lbs: 20_000,
        checkpoint_interval_miles: 25,
      }),
    });

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.recommendation.all_routes_unsafe).toBe(true);
    expect(body.recommendation.recommended_route_id).toBeNull();
    expect(body.recommendation.safety_advisory).toContain('No safe route available');
    expect(body.routes.every((r: { is_recommended: boolean }) => !r.is_recommended)).toBe(true);
    expect(
      body.routes.every((r: { safety_status: string }) => r.safety_status === 'unsafe_no_travel'),
    ).toBe(true);
  });

  it('8. Applies truck load weight rules and 10 / 25 / 50 mile intervals accurately with progressive ETAs', async () => {
    const router: RoutingProvider = {
      providerName: 'mapbox',
      async getRoutes() {
        return [
          {
            summary: 'I-80 Wind Corridor',
            distance_meters: 160934, // 100 mi
            duration_seconds: 7200, // 2h
            coordinates: makeLinearCoords(0.1),
            segment_durations: [],
            segment_distances: [],
          },
        ];
      },
    };
    const weather = makeHourlyWeather(departureIso, () => ({
      wind: 40, // High normally; Severe for >40,000 lb
      rain: 0,
      snow: 0,
      temp: 38,
    }));

    const baseUrl = await startServer({
      geocodingProvider: okGeocoder,
      routingProvider: router,
      weatherProvider: weather,
      weatherCache: new WeatherForecastCache(),
    });

    // Test 10, 25, 50 mile intervals + progressive ETAs
    const countsByInterval: Record<number, number> = {};
    for (const interval of [10, 25, 50] as const) {
      const res = await fetch(`${baseUrl}/api/v1/routes/analyze/`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          origin: 'Origin Hub',
          destination: 'Destination Hub',
          departure_time: departureIso,
          load_weight_lbs: 35_000,
          checkpoint_interval_miles: interval,
        }),
      });
      expect(res.status).toBe(200);
      const body = await res.json();
      const cps = body.routes[0].checkpoints;
      countsByInterval[interval] = cps.length;
      expect(body.routes[0].risk_summary.highest_risk).toBe('high');
      expect(body.routes[0].risk_summary.severe_risk_miles).toBe(0);
      // Verify ETAs progress monotonically (not identical departure time)
      expect(Date.parse(cps[cps.length - 1].estimated_arrival_time)).toBeGreaterThan(
        Date.parse(cps[0].estimated_arrival_time),
      );
    }

    expect(countsByInterval[10]).toBeGreaterThan(countsByInterval[25]);
    expect(countsByInterval[25]).toBeGreaterThan(countsByInterval[50]);

    // Same 40 mph wind with 45,000 lb load MUST escalate to Severe!
    const heavyRes = await fetch(`${baseUrl}/api/v1/routes/analyze/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        origin: 'Origin Hub',
        destination: 'Destination Hub',
        departure_time: departureIso,
        load_weight_lbs: 45_000,
        checkpoint_interval_miles: 25,
      }),
    });
    const heavyBody = await heavyRes.json();
    expect(heavyBody.routes[0].risk_summary.highest_risk).toBe('severe');
    expect(heavyBody.routes[0].risk_summary.severe_risk_miles).toBeGreaterThan(95);
  });

  it('9. Enforces defensive security headers, CORS allowlist, malformed JSON 400, and API 404', async () => {
    const baseUrl = await startServer({ weatherCache: new WeatherForecastCache() });

    const healthRes = await fetch(`${baseUrl}/api/v1/health/`, {
      headers: { Origin: 'http://localhost:3000' },
    });
    expect(healthRes.status).toBe(200);
    expect(healthRes.headers.get('x-content-type-options')).toBe('nosniff');
    expect(healthRes.headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin');
    expect(healthRes.headers.get('x-powered-by')).toBeNull();
    expect(healthRes.headers.get('access-control-allow-origin')).toBe('http://localhost:3000');

    const disallowedOriginRes = await fetch(`${baseUrl}/api/v1/health/`, {
      headers: { Origin: 'https://untrusted.example.com' },
    });
    expect(disallowedOriginRes.headers.get('access-control-allow-origin')).toBeNull();

    const badJsonRes = await fetch(`${baseUrl}/api/v1/routes/analyze/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{"origin": "Chicago", bad json',
    });
    expect(badJsonRes.status).toBe(400);
    expect((await badJsonRes.json()).code).toBe('INVALID_JSON');

    const notFoundRes = await fetch(`${baseUrl}/api/v1/nonexistent-endpoint/`);
    expect(notFoundRes.status).toBe(404);
    expect((await notFoundRes.json()).code).toBe('ENDPOINT_NOT_FOUND');
  });
});
