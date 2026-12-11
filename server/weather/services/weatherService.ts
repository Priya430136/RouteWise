import { buildWeatherCacheKey, sharedWeatherCache, type WeatherForecastCache } from '../cache.ts';
import type { WeatherProvider } from '../providers/base.ts';
import { FORECAST_HORIZON_HOURS, sampleRouteCheckpoints } from '../sampler.ts';
import type {
  CheckpointWeatherSample,
  CorridorHourlyPoint,
  HourlyWeatherPoint,
  LocationForecastSeries,
  RouteCheckpoint,
  RouteWeatherProfile,
  WeatherStatus,
} from '../types.ts';

const MAX_TIMESTAMP_MATCH_MS = 60 * 60 * 1000; // +/- 1 hour nearest slot

function formatUtcDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function matchForecastForEta(
  series: LocationForecastSeries,
  etaIso: string,
): { weather: HourlyWeatherPoint | null; status: WeatherStatus; notice: string | null } {
  if (!series.hourly || series.hourly.length === 0) {
    return {
      weather: null,
      status: 'missing_data',
      notice: 'Forecast provider returned no hourly observations for this checkpoint.',
    };
  }

  const etaMs = Date.parse(etaIso);
  if (Number.isNaN(etaMs)) {
    return {
      weather: null,
      status: 'missing_data',
      notice: 'Checkpoint ETA timestamp was invalid.',
    };
  }

  let bestPoint: HourlyWeatherPoint | null = null;
  let bestDiff = Number.POSITIVE_INFINITY;

  for (const pt of series.hourly) {
    const ptMs = Date.parse(pt.forecast_timestamp);
    if (Number.isNaN(ptMs)) continue;
    const diff = Math.abs(ptMs - etaMs);
    if (diff < bestDiff) {
      bestDiff = diff;
      bestPoint = pt;
    }
  }

  if (!bestPoint || bestDiff > MAX_TIMESTAMP_MATCH_MS) {
    return {
      weather: null,
      status: 'out_of_forecast_range',
      notice: 'Checkpoint ETA falls outside the available hourly forecast window.',
    };
  }

  if (
    bestPoint.wind_speed_mph === null &&
    bestPoint.rain_in_hr === null &&
    bestPoint.snow_in_hr === null &&
    bestPoint.temperature_f === null
  ) {
    return {
      weather: null,
      status: 'missing_data',
      notice: 'Forecast slot exists for checkpoint ETA, but weather readings were null.',
    };
  }

  return {
    weather: {
      forecast_timestamp: bestPoint.forecast_timestamp,
      wind_speed_mph:
        bestPoint.wind_speed_mph !== null ? Math.round(bestPoint.wind_speed_mph * 100) / 100 : null,
      wind_gusts_mph:
        bestPoint.wind_gusts_mph !== undefined && bestPoint.wind_gusts_mph !== null
          ? Math.round(bestPoint.wind_gusts_mph * 100) / 100
          : null,
      rain_in_hr:
        bestPoint.rain_in_hr !== null ? Math.round(bestPoint.rain_in_hr * 1000) / 1000 : null,
      snow_in_hr:
        bestPoint.snow_in_hr !== null ? Math.round(bestPoint.snow_in_hr * 1000) / 1000 : null,
      temperature_f:
        bestPoint.temperature_f !== null ? Math.round(bestPoint.temperature_f * 10) / 10 : null,
      weather_code: bestPoint.weather_code,
    },
    status: 'available',
    notice: null,
  };
}

function extract48hSlice(series: LocationForecastSeries, departureTime: Date): HourlyWeatherPoint[] {
  const floorStart = new Date(departureTime);
  floorStart.setUTCMinutes(0, 0, 0);
  const startMs = floorStart.getTime();
  const endMs = startMs + FORECAST_HORIZON_HOURS * 3600 * 1000;

  return series.hourly
    .filter((pt) => {
      const ms = Date.parse(pt.forecast_timestamp);
      return !Number.isNaN(ms) && ms >= startMs && ms <= endMs;
    })
    .slice(0, FORECAST_HORIZON_HOURS + 1);
}

export class CheckpointWeatherService {
  private readonly provider: WeatherProvider;
  private readonly cache: WeatherForecastCache;

  constructor(provider: WeatherProvider, cache: WeatherForecastCache = sharedWeatherCache) {
    this.provider = provider;
    this.cache = cache;
  }

  public async buildRouteWeatherProfile(params: {
    routeId: string;
    summary: string;
    coordinates: [number, number][];
    distanceMiles: number;
    durationSeconds: number;
    departureTime: Date;
    checkpointIntervalMiles: 10 | 25 | 50;
    segmentDurations?: number[];
  }): Promise<RouteWeatherProfile> {
    const sampled = sampleRouteCheckpoints({
      coordinates: params.coordinates,
      durationSeconds: params.durationSeconds,
      departureTime: params.departureTime,
      intervalMiles: params.checkpointIntervalMiles,
      segmentDurations: params.segmentDurations,
    });

    const horizonEndMs = params.departureTime.getTime() + (FORECAST_HORIZON_HOURS + 2) * 3600 * 1000;
    const maxEtaMs = sampled.checkpoints.reduce(
      (max, cp) => Math.max(max, Date.parse(cp.estimated_arrival_time)),
      params.departureTime.getTime(),
    );
    const endDate = new Date(Math.max(horizonEndMs, maxEtaMs + 2 * 3600 * 1000));

    const startDateIso = formatUtcDate(params.departureTime);
    const endDateIso = formatUtcDate(endDate);

    const seriesList = await this.fetchSeriesWithCache(sampled.checkpoints, startDateIso, endDateIso);

    let availableCount = 0;
    let missingCount = 0;
    let corridorTimestamps: string[] = [];
    const corridorPoints: CorridorHourlyPoint[] = [];

    const enrichedCheckpoints: CheckpointWeatherSample[] = sampled.checkpoints.map((cp, idx) => {
      const series = seriesList[idx];
      const matched = matchForecastForEta(series, cp.estimated_arrival_time);
      if (matched.status === 'available') {
        availableCount += 1;
      } else {
        missingCount += 1;
      }

      const hourly48 = extract48hSlice(series, params.departureTime);
      if (corridorTimestamps.length === 0 && hourly48.length > 0) {
        corridorTimestamps = hourly48.map((p) => p.forecast_timestamp);
      }

      corridorPoints.push({
        checkpoint_index: cp.checkpoint_index,
        mile_marker: cp.mile_marker,
        latitude: cp.latitude,
        longitude: cp.longitude,
        hourly: hourly48.map((p) => ({
          wind_speed_mph: p.wind_speed_mph !== null ? Math.round(p.wind_speed_mph * 100) / 100 : null,
          wind_gusts_mph:
            p.wind_gusts_mph !== undefined && p.wind_gusts_mph !== null
              ? Math.round(p.wind_gusts_mph * 100) / 100
              : null,
          rain_in_hr: p.rain_in_hr !== null ? Math.round(p.rain_in_hr * 1000) / 1000 : null,
          snow_in_hr: p.snow_in_hr !== null ? Math.round(p.snow_in_hr * 1000) / 1000 : null,
          temperature_f: p.temperature_f !== null ? Math.round(p.temperature_f * 10) / 10 : null,
        })),
      });

      return {
        ...cp,
        weather_status: matched.status,
        weather: matched.weather,
        weather_notice: matched.notice,
      };
    });

    const effectiveDistance =
      params.distanceMiles > 0 ? params.distanceMiles : sampled.totalGeometryMiles;

    return {
      route_id: params.routeId,
      summary: params.summary,
      distance_miles: Math.round(effectiveDistance * 100) / 100,
      duration_seconds: Math.round(params.durationSeconds * 10) / 10,
      checkpoint_interval_miles: params.checkpointIntervalMiles,
      eta_estimation_method: sampled.etaMethod,
      eta_approximation_note: sampled.etaNote,
      checkpoint_count: enrichedCheckpoints.length,
      available_weather_count: availableCount,
      missing_weather_count: missingCount,
      checkpoints: enrichedCheckpoints,
      forecast_horizon: {
        hours_covered: FORECAST_HORIZON_HOURS,
        timestamps: corridorTimestamps,
        corridor_points: corridorPoints,
      },
    };
  }

  private async fetchSeriesWithCache(
    checkpoints: RouteCheckpoint[],
    startDateIso: string,
    endDateIso: string,
  ): Promise<LocationForecastSeries[]> {
    const resolved: Array<LocationForecastSeries | null> = new Array(checkpoints.length).fill(null);
    const missingMap = new Map<string, { coord: [number, number]; indices: number[] }>();

    for (let idx = 0; idx < checkpoints.length; idx += 1) {
      const cp = checkpoints[idx];
      const cached = this.cache.get(cp.latitude, cp.longitude, startDateIso, endDateIso);
      if (cached) {
        resolved[idx] = cached;
        continue;
      }

      const key = buildWeatherCacheKey(cp.latitude, cp.longitude, startDateIso, endDateIso);
      const existing = missingMap.get(key);
      if (existing) {
        existing.indices.push(idx);
      } else {
        missingMap.set(key, { coord: [cp.latitude, cp.longitude], indices: [idx] });
      }
    }

    if (missingMap.size > 0) {
      const entries = Array.from(missingMap.values());
      const fetched = await this.provider.fetchHourlyForecasts(
        entries.map((e) => e.coord),
        startDateIso,
        endDateIso,
      );

      entries.forEach((entry, i) => {
        const series = fetched[i] ?? {
          latitude: entry.coord[0],
          longitude: entry.coord[1],
          hourly: [],
        };
        this.cache.set(entry.coord[0], entry.coord[1], startDateIso, endDateIso, series);
        for (const idx of entry.indices) {
          resolved[idx] = series;
        }
      });
    }

    return resolved.map(
      (item, i) =>
        item ?? {
          latitude: checkpoints[i].latitude,
          longitude: checkpoints[i].longitude,
          hourly: [],
        },
    );
  }
}
