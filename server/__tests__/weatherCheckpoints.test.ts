import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { createApiApp } from '../../server.ts';
import { WeatherForecastCache } from '../weather/cache.ts';
import {
  WeatherProviderRateLimitError,
  WeatherProviderTimeoutError,
  WeatherProviderUnavailableError,
} from '../weather/errors.ts';
import type { WeatherProvider } from '../weather/providers/base.ts';
import { haversineMiles, sampleRouteCheckpoints } from '../weather/sampler.ts';
import { CheckpointWeatherService, matchForecastForEta } from '../weather/services/weatherService.ts';
import type { HourlyWeatherPoint, LocationForecastSeries } from '../weather/types.ts';
import {
  convertPrecipitationToInHr,
  convertTemperatureToFahrenheit,
  convertWindToMph,
} from '../weather/units.ts';

function eastboundEquatorRoute(totalMiles: number, segments = 10): [number, number][] {
  const milesPerDeg = haversineMiles(0, 0, 0, 1);
  const totalDeg = totalMiles / milesPerDeg;
  return Array.from({ length: segments + 1 }, (_, i) => [(totalDeg * i) / segments, 0]);
}

function build48hHourlySeries(departure: Date, baseWind = 10): HourlyWeatherPoint[] {
  return Array.from({ length: 50 }, (_, h) => ({
    forecast_timestamp: new Date(departure.getTime() + h * 3600 * 1000).toISOString(),
    wind_speed_mph: baseWind + h * 4,
    rain_in_hr: h % 2 === 0 ? 0.0 : 0.15,
    snow_in_hr: 0.0,
    temperature_f: 38 + h,
    weather_code: 3,
  }));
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

describe('Phase 3 checkpoint spacing, interpolation, and ETA calculations', () => {
  it.each([
    [10 as const, 11],
    [25 as const, 5],
    [50 as const, 3],
  ])('samples checkpoints every %i miles including origin and destination', (interval, expectedCount) => {
    const coords = eastboundEquatorRoute(100, 20);
    const departure = new Date('2026-12-12T08:00:00Z');

    const result = sampleRouteCheckpoints({
      coordinates: coords,
      durationSeconds: 7200,
      departureTime: departure,
      intervalMiles: interval,
    });

    expect(result.etaMethod).toBe('proportional_distance_duration');
    expect(result.checkpoints).toHaveLength(expectedCount);
    expect(result.checkpoints[0].is_origin).toBe(true);
    expect(result.checkpoints[0].mile_marker).toBe(0);
    expect(result.checkpoints[expectedCount - 1].is_destination).toBe(true);
    expect(result.checkpoints[expectedCount - 1].mile_marker).toBeCloseTo(100, 1);

    const sumSegmentMiles = result.checkpoints.reduce((acc, cp) => acc + cp.segment_miles, 0);
    expect(sumSegmentMiles).toBeCloseTo(100, 0);
  });

  it('interpolates exact coordinates and progressive ETAs (never static departure time)', () => {
    const coords = eastboundEquatorRoute(100, 4);
    const departure = new Date('2026-12-12T08:00:00Z');

    const { checkpoints } = sampleRouteCheckpoints({
      coordinates: coords,
      durationSeconds: 7200, // 2h total => 30 min per 25 mi
      departureTime: departure,
      intervalMiles: 25,
    });

    expect(checkpoints.map((c) => c.elapsed_seconds)).toEqual([0, 1800, 3600, 5400, 7200]);
    expect(checkpoints[2].longitude).toBeCloseTo(coords[coords.length - 1][0] / 2, 4);
    expect(checkpoints[2].estimated_arrival_time).toBe('2026-12-12T09:00:00.000Z');
    expect(checkpoints[4].estimated_arrival_time).toBe('2026-12-12T10:00:00.000Z');
  });

  it('uses per-segment durations when provided to model variable highway speeds', () => {
    const coords = eastboundEquatorRoute(100, 2);
    const departure = new Date('2026-12-12T08:00:00Z');

    const result = sampleRouteCheckpoints({
      coordinates: coords,
      durationSeconds: 10800, // 3h total: 1h for first 50 mi, 2h for second 50 mi
      departureTime: departure,
      intervalMiles: 50,
      segmentDurations: [3600, 7200],
    });

    expect(result.etaMethod).toBe('segment_duration_interpolation');
    expect(result.checkpoints[0].estimated_arrival_time).toBe('2026-12-12T08:00:00.000Z');
    expect(result.checkpoints[1].estimated_arrival_time).toBe('2026-12-12T09:00:00.000Z');
    expect(result.checkpoints[2].estimated_arrival_time).toBe('2026-12-12T11:00:00.000Z');
  });
});

describe('Unit conversions, ETA forecast matching, caching, and error handling', () => {
  it('converts wind, rain, snow (cm/mm/inch), and temperature to Spotter imperial units', () => {
    expect(convertWindToMph(100, 'km/h')).toBeCloseTo(62.14, 1);
    expect(convertWindToMph(10, 'm/s')).toBeCloseTo(22.37, 1);
    expect(convertPrecipitationToInHr(5.08, 'cm')).toBeCloseTo(2.0, 2);
    expect(convertPrecipitationToInHr(25.4, 'mm')).toBeCloseTo(1.0, 2);
    expect(convertTemperatureToFahrenheit(0, '°C')).toBeCloseTo(32, 1);
  });

  it('matches checkpoint weather strictly to ETA timestamp and flags missing data cleanly', () => {
    const departure = new Date('2026-12-12T08:00:00Z');
    const series: LocationForecastSeries = {
      latitude: 41.8,
      longitude: -87.6,
      hourly: build48hHourlySeries(departure, 10),
    };

    const hourThreeEta = new Date(departure.getTime() + 3 * 3600 * 1000).toISOString();
    const matched = matchForecastForEta(series, hourThreeEta);
    expect(matched.status).toBe('available');
    expect(matched.weather?.wind_speed_mph).toBe(22); // 10 + 3*4, NOT hour-0's 10
    expect(matched.weather?.forecast_timestamp).toBe('2026-12-12T11:00:00.000Z');

    const farFuture = matchForecastForEta(series, '2026-12-20T08:00:00.000Z');
    expect(farFuture.status).toBe('out_of_forecast_range');
    expect(farFuture.weather).toBeNull();
  });

  it('caches repeated checkpoint weather calls and returns full 0-48h horizon', async () => {
    let providerCalls = 0;
    const departure = new Date('2026-12-12T08:00:00Z');
    const provider: WeatherProvider = {
      providerName: 'open-meteo',
      async fetchHourlyForecasts(coords) {
        providerCalls += 1;
        return coords.map(([lat, lng]) => ({
          latitude: lat,
          longitude: lng,
          hourly: build48hHourlySeries(departure, 12),
        }));
      },
    };

    const cache = new WeatherForecastCache();
    const service = new CheckpointWeatherService(provider, cache);
    const coords = eastboundEquatorRoute(50, 4);

    const first = await service.buildRouteWeatherProfile({
      routeId: 'route-1',
      summary: 'I-80 W',
      coordinates: coords,
      distanceMiles: 50,
      durationSeconds: 3600,
      departureTime: departure,
      checkpointIntervalMiles: 25,
    });

    const second = await service.buildRouteWeatherProfile({
      routeId: 'route-1',
      summary: 'I-80 W',
      coordinates: coords,
      distanceMiles: 50,
      durationSeconds: 3600,
      departureTime: departure,
      checkpointIntervalMiles: 25,
    });

    expect(providerCalls).toBe(1);
    expect(first.checkpoint_count).toBe(3);
    expect(second.checkpoint_count).toBe(3);
    expect(first.forecast_horizon.hours_covered).toBe(48);
    expect(first.forecast_horizon.timestamps).toHaveLength(49);
  });

  it('maps weather API timeout, rate limit, network failure, and invalid timestamp errors cleanly', async () => {
    const coords = eastboundEquatorRoute(50, 2);

    // Invalid timestamp -> 400
    const badTsUrl = await startTestApp();
    const badRes = await fetch(`${badTsUrl}/api/v1/weather/checkpoints/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        coordinates: coords,
        duration_seconds: 3600,
        departure_time: 'invalid-date',
        checkpoint_interval_miles: 25,
      }),
    });
    expect(badRes.status).toBe(400);
    expect((await badRes.json()).errors).toHaveProperty('departure_time');
    await new Promise<void>((resolve) => activeServer?.close(() => resolve()));
    activeServer = null;

    const failureCases = [
      { err: new WeatherProviderTimeoutError('Timeout'), status: 504, code: 'WEATHER_PROVIDER_TIMEOUT' },
      { err: new WeatherProviderRateLimitError('429'), status: 503, code: 'WEATHER_PROVIDER_RATE_LIMITED' },
      { err: new WeatherProviderUnavailableError('Network down'), status: 502, code: 'WEATHER_PROVIDER_ERROR' },
    ];

    for (const c of failureCases) {
      const baseUrl = await startTestApp({
        weatherCache: new WeatherForecastCache(),
        weatherProvider: {
          providerName: 'open-meteo',
          async fetchHourlyForecasts() {
            throw c.err;
          },
        },
      });
      const res = await fetch(`${baseUrl}/api/v1/weather/checkpoints/`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          coordinates: coords,
          duration_seconds: 3600,
          departure_time: '2026-12-12T08:00:00Z',
          checkpoint_interval_miles: 25,
        }),
      });
      expect(res.status).toBe(c.status);
      expect((await res.json()).code).toBe(c.code);

      await new Promise<void>((resolve) => activeServer?.close(() => resolve()));
      activeServer = null;
    }
  });
});
