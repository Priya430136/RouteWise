import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { evaluateCheckpointWeather } from '../../frontend/src/utils/forecastProjection.ts';
import { createApiApp } from '../../server.ts';
import { WeatherRiskService } from '../risk/riskService.ts';
import type { GeocodingProvider, RoutingProvider } from '../routing/providers/base.ts';
import type { RawProviderRoute, ResolvedLocation } from '../routing/types.ts';
import { WeatherForecastCache } from '../weather/cache.ts';
import type { WeatherProvider } from '../weather/providers/base.ts';
import { haversineMiles } from '../weather/sampler.ts';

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

describe('Cross-stack Spotter risk rule parity (shared/spotter-risk-rules.json)', () => {
  const serverRisk = new WeatherRiskService();

  it('produces identical classifications between server WeatherRiskService and client forecastProjection across all boundaries', () => {
    const matrix: Array<[number, number, number, number]> = [
      // [wind_mph, rain_in_hr, snow_in_hr, load_weight_lbs]
      [24.9, 0.09, 0.49, 25_000],
      [25.0, 0.1, 0.5, 25_000],
      [34.9, 0.24, 0.99, 45_000],
      [35.0, 0.0, 0.0, 40_000],
      [35.0, 0.0, 0.0, 40_001],
      [44.9, 0.25, 1.0, 40_001],
      [45.0, 0.0, 0.0, 30_000],
      [45.0, 0.0, 0.0, 30_001],
      [54.9, 0.5, 2.0, 30_000],
      [55.0, 0.0, 0.0, 0],
      [10.0, 1.0, 0.0, 20_000],
      [10.0, 1.01, 0.0, 20_000],
      [10.0, 0.0, 3.0, 20_000],
      [10.0, 0.0, 3.01, 20_000],
    ];

    for (const [wind, rain, snow, load] of matrix) {
      const serverEval = serverRisk.evaluateCheckpoint({
        wind_speed_mph: wind,
        rain_in_hr: rain,
        snow_in_hr: snow,
        load_weight_lbs: load,
      });
      const clientEval = evaluateCheckpointWeather(wind, rain, snow, load);

      expect(clientEval.overall_risk).toBe(serverEval.overall_risk);
      expect(clientEval.risk_score).toBe(serverEval.risk_score);
      expect(clientEval.is_no_travel).toBe(serverEval.is_no_travel);
      expect(clientEval.load_rule_applied?.rule_id ?? null).toBe(
        serverEval.load_rule_applied?.rule_id ?? null,
      );
    }
  });
});

describe('End-to-end POST /api/v1/routes/analyze/ pipeline', () => {
  it('combines routing, ETA weather, load-weight risk, 48h heatmap, and recommendation', async () => {
    const milesPerDeg = haversineMiles(0, 0, 0, 1);
    const northCoords: [number, number][] = [
      [0, 0],
      [50 / milesPerDeg, 0.2],
      [100 / milesPerDeg, 0],
    ];
    const southCoords: [number, number][] = [
      [0, 0],
      [50 / milesPerDeg, -0.2],
      [100 / milesPerDeg, 0],
    ];

    const origin: ResolvedLocation = {
      id: 'orig',
      label: 'Origin City',
      short_name: 'Origin',
      latitude: 0,
      longitude: 0,
      coordinates: [0, 0],
      place_type: 'place',
    };
    const dest: ResolvedLocation = {
      id: 'dest',
      label: 'Dest City',
      short_name: 'Dest',
      latitude: 0,
      longitude: 100 / milesPerDeg,
      coordinates: [100 / milesPerDeg, 0],
      place_type: 'place',
    };

    const geocoder: GeocodingProvider = {
      providerName: 'mapbox',
      async geocode(q) {
        return q.toLowerCase().includes('origin') ? [origin] : [dest];
      },
    };
    const router: RoutingProvider = {
      providerName: 'mapbox',
      async getRoutes(): Promise<RawProviderRoute[]> {
        return [
          {
            summary: 'North Highway (Fast but Windy)',
            distance_meters: 160934,
            duration_seconds: 6000,
            coordinates: northCoords,
            segment_durations: [],
            segment_distances: [],
          },
          {
            summary: 'South Highway (Slightly Longer but Calm)',
            distance_meters: 165000,
            duration_seconds: 7200,
            coordinates: southCoords,
            segment_durations: [],
            segment_distances: [],
          },
        ];
      },
    };

    const departure = new Date('2026-12-12T08:00:00Z');
    const weather: WeatherProvider = {
      providerName: 'open-meteo',
      async fetchHourlyForecasts(coords) {
        return coords.map(([lat, lng]) => ({
          latitude: lat,
          longitude: lng,
          hourly: Array.from({ length: 49 }, (_, h) => ({
            forecast_timestamp: new Date(departure.getTime() + h * 3600 * 1000).toISOString(),
            // North corridor (lat > 0.05) has 40 mph wind -> escalates to Severe for 45,000 lb load!
            wind_speed_mph: lat > 0.05 ? 40 : 14,
            wind_gusts_mph: lat > 0.05 ? 54 : 21,
            rain_in_hr: 0,
            snow_in_hr: 0,
            temperature_f: 42,
            weather_code: 2,
          })),
        }));
      },
    };

    const baseUrl = await startTestApp({
      geocodingProvider: geocoder,
      routingProvider: router,
      weatherProvider: weather,
      weatherCache: new WeatherForecastCache(),
    });

    const res = await fetch(`${baseUrl}/api/v1/routes/analyze/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        origin: 'Origin City',
        destination: 'Dest City',
        departure_time: '2026-12-12T08:00:00Z',
        load_weight_lbs: 45_000,
        checkpoint_interval_miles: 25,
      }),
    });

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(typeof body.trip_id).toBe('string');
    expect(body.recommendation.all_routes_unsafe).toBe(false);
    expect(body.recommendation.recommended_route_id).toBe('route-2');
    expect(body.recommendation.deciding_factor).toBe('severe_miles');
    expect(body.recommendation.priority_order).toHaveLength(5);
    expect(body.routes[0].route_id).toBe('route-2');
    expect(body.routes[0].rank).toBe(1);
    expect(body.routes[0].is_recommended).toBe(true);
    expect(body.routes[0].safety_status).toBe('safe');
    expect(body.routes[0].checkpoints[0].weather.wind_gusts_mph).toBe(21);
    expect(body.routes[0].comparison_vs_recommended.is_baseline).toBe(true);
    expect(body.routes[1].route_id).toBe('route-1');
    expect(body.routes[1].safety_status).toBe('high_caution');
    expect(body.routes[1].risk_summary.severe_risk_miles).toBeGreaterThan(0);
    expect(body.routes[1].risk_summary.risky_checkpoint_count).toBeGreaterThan(0);
    expect(body.routes[1].risk_summary.miles_by_risk.severe).toBeGreaterThan(0);
    expect(body.routes[1].comparison_vs_recommended.severe_miles_delta).toBeGreaterThan(0);
    expect(body.routes[1].comparison_vs_recommended.duration_minutes_delta).toBeLessThan(0);
    expect(body.corridor_heatmap.timestamps).toHaveLength(49);
    expect(body.corridor_heatmap.points.length).toBeGreaterThan(0);
    expect(body.corridor_heatmap.points[0].hourly[0]).toHaveProperty('risk_score');
    expect(body.corridor_heatmap.points[0].hourly[0]).toHaveProperty('wind_gusts_mph');

    // Verify persisted trip history lifecycle
    const listRes = await fetch(`${baseUrl}/api/v1/trips/`);
    expect(listRes.status).toBe(200);
    const listBody = await listRes.json();
    expect(listBody.count).toBe(1);
    expect(listBody.trips[0].id).toBe(body.trip_id);

    const delRes = await fetch(`${baseUrl}/api/v1/trips/${body.trip_id}/`, { method: 'DELETE' });
    expect(delRes.status).toBe(200);
    const afterDelRes = await fetch(`${baseUrl}/api/v1/trips/`);
    expect((await afterDelRes.json()).count).toBe(0);
  });
});
