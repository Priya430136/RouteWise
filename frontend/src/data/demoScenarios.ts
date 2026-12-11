/**
 * Explicitly labelled deterministic Demo Mode scenarios.
 *
 * Strictly separate from live production API calls—never used as a silent fallback
 * when a real routing or weather API fails. Built purely with deterministic sample
 * coordinates and 49-hour weather progressions, evaluated by the exact Spotter
 * risk engine and lexicographic comparison algorithm.
 */

import type {
  AnalyzedCheckpoint,
  AnalyzedRoute,
  CorridorHeatmapPoint,
  RouteAnalysisResponse,
} from '../types/analysis';
import type { ResolvedLocation } from '../types/routing';
import {
  evaluateCheckpointWeather,
  projectAnalysisToForecastHour,
} from '../utils/forecastProjection';

export interface DemoScenarioDefinition {
  id: 'rocky_mountain_storm' | 'plains_blizzard_all_unsafe';
  name: string;
  subtitle: string;
  build: () => RouteAnalysisResponse;
}

interface RawDemoCorridor {
  routeId: string;
  routeIndex: number;
  summary: string;
  distanceMiles: number;
  durationSeconds: number;
  waypoints: [number, number][]; // [lng, lat]
  hourlyProfile: (cpIdx: number, hour: number) => {
    wind: number;
    rain: number;
    snow: number;
    temp: number;
  };
}

function buildDemoAnalysis(params: {
  origin: ResolvedLocation;
  destination: ResolvedLocation;
  loadWeightLbs: number;
  intervalMiles: 10 | 25 | 50;
  corridors: RawDemoCorridor[];
}): RouteAnalysisResponse {
  const baseDate = new Date();
  baseDate.setUTCMinutes(0, 0, 0);
  const baseMs = baseDate.getTime() + 3600 * 1000;
  const timestamps = Array.from({ length: 49 }, (_, h) =>
    new Date(baseMs + h * 3600 * 1000).toISOString(),
  );

  const heatmapPoints: CorridorHeatmapPoint[] = [];
  const routes: AnalyzedRoute[] = params.corridors.map((corridor) => {
    const count = corridor.waypoints.length;
    const segMiles = corridor.distanceMiles / Math.max(1, count - 1);

    const checkpoints: AnalyzedCheckpoint[] = corridor.waypoints.map(([lng, lat], idx) => {
      const progress = count > 1 ? idx / (count - 1) : 0;
      const mileMarker = Number((corridor.distanceMiles * progress).toFixed(1));
      const elapsedSeconds = Math.round(corridor.durationSeconds * progress);
      const etaMs = baseMs + elapsedSeconds * 1000;
      const etaHourIdx = Math.min(48, Math.round(elapsedSeconds / 3600));
      const cpSegmentMiles =
        idx === 0 || idx === count - 1 ? Number((segMiles / 2).toFixed(1)) : Number(segMiles.toFixed(1));

      const hourly = timestamps.map((_, h) => {
        const reading = corridor.hourlyProfile(idx, h);
        const assessment = evaluateCheckpointWeather(
          reading.wind,
          reading.rain,
          reading.snow,
          params.loadWeightLbs,
        );
        return {
          wind_speed_mph: reading.wind,
          rain_in_hr: reading.rain,
          snow_in_hr: reading.snow,
          temperature_f: reading.temp,
          risk_score: assessment.risk_score,
          overall_risk: assessment.overall_risk,
        };
      });

      heatmapPoints.push({
        route_id: corridor.routeId,
        latitude: lat,
        longitude: lng,
        hourly,
      });

      const initialSlot = hourly[etaHourIdx];
      const initialRisk = evaluateCheckpointWeather(
        initialSlot.wind_speed_mph,
        initialSlot.rain_in_hr,
        initialSlot.snow_in_hr,
        params.loadWeightLbs,
      );

      return {
        checkpoint_index: idx,
        mile_marker: mileMarker,
        segment_miles: cpSegmentMiles,
        latitude: lat,
        longitude: lng,
        coordinates: [lng, lat],
        elapsed_seconds: elapsedSeconds,
        estimated_arrival_time: new Date(etaMs).toISOString(),
        hours_from_departure: Number((elapsedSeconds / 3600).toFixed(2)),
        within_48h_horizon: true,
        is_origin: idx === 0,
        is_destination: idx === count - 1,
        weather_status: 'available',
        weather_notice: null,
        weather: {
          forecast_timestamp: timestamps[etaHourIdx],
          wind_speed_mph: initialSlot.wind_speed_mph,
          rain_in_hr: initialSlot.rain_in_hr,
          snow_in_hr: initialSlot.snow_in_hr,
          temperature_f: initialSlot.temperature_f,
          weather_code: 3,
        },
        risk: initialRisk,
      };
    });

    return {
      route_id: corridor.routeId,
      route_index: corridor.routeIndex,
      summary: corridor.summary,
      distance_meters: Math.round(corridor.distanceMiles * 1609.344),
      distance_miles: corridor.distanceMiles,
      duration_seconds: corridor.durationSeconds,
      duration_minutes: Number((corridor.durationSeconds / 60).toFixed(1)),
      estimated_arrival_time: new Date(baseMs + corridor.durationSeconds * 1000).toISOString(),
      geometry: { type: 'LineString', coordinates: corridor.waypoints },
      coordinates: corridor.waypoints,
      segment_durations: [],
      segment_distances: [],
      rank: corridor.routeIndex + 1,
      is_recommended: false,
      is_safe_to_travel: true,
      safety_status: 'safe',
      comparison_note: '',
      comparison_vs_recommended: {
        baseline_route_id: corridor.routeId,
        is_baseline: false,
        no_travel_miles_delta: 0,
        severe_miles_delta: 0,
        high_miles_delta: 0,
        average_risk_delta: 0,
        duration_seconds_delta: 0,
        duration_minutes_delta: 0,
        distance_miles_delta: 0,
        risky_checkpoints_delta: 0,
        summary: '',
      },
      eta_estimation_method: 'proportional_distance_duration',
      eta_approximation_note:
        'Demo Mode fixture: checkpoint ETAs computed proportionally along sample interstate geometry.',
      checkpoint_count: checkpoints.length,
      available_weather_count: checkpoints.length,
      missing_weather_count: 0,
      risk_summary: {
        has_no_travel: false,
        safety_status: 'safe',
        highest_risk: 'low',
        average_risk_score: 1,
        risky_checkpoint_count: 0,
        no_travel_checkpoint_count: 0,
        low_risk_miles: corridor.distanceMiles,
        moderate_risk_miles: 0,
        high_risk_miles: 0,
        severe_risk_miles: 0,
        no_travel_miles: 0,
        counts_by_risk: { low: checkpoints.length, moderate: 0, high: 0, severe: 0, no_travel: 0 },
        miles_by_risk: { low: corridor.distanceMiles, moderate: 0, high: 0, severe: 0, no_travel: 0 },
      },
      checkpoints,
    };
  });

  const basePayload: RouteAnalysisResponse = {
    provider: 'demo-fixture',
    weather_provider: 'demo-fixture',
    boundary_convention: 'Lower bound of next severity tier transitions category (half-open intervals).',
    requested_alternatives: 3,
    route_count: routes.length,
    alternatives_notice: null,
    units: {
      wind_speed: 'mph',
      rain: 'in/hr',
      snow: 'in/hr',
      temperature: 'fahrenheit',
    },
    trip_parameters: {
      origin: params.origin,
      destination: params.destination,
      departure_time: timestamps[0],
      load_weight_lbs: params.loadWeightLbs,
      checkpoint_interval_miles: params.intervalMiles,
    },
    recommendation: {
      recommended_route_id: null,
      all_routes_unsafe: false,
      deciding_factor: 'none',
      recommendation_reason: '',
      safety_advisory: null,
      priority_order: [
        'No Travel safety gate (unsafe routes never preferred over safe routes)',
        '1. Fewest Severe-risk miles',
        '2. Fewest High-risk miles',
        '3. Lowest distance-weighted average risk score',
        '4. Shortest travel time',
      ],
    },
    routes,
    corridor_heatmap: {
      hours_covered: 48,
      timestamps,
      points: heatmapPoints,
    },
  };

  // Run through the exact Spotter ranking engine via corridor_snapshot=0 then ETA at hour 0
  return projectAnalysisToForecastHour(
    {
      ...basePayload,
      // Force full evaluation at hour 0 by evaluating via projection helper
    },
    0,
    'corridor_snapshot',
  );
}

const DENVER: ResolvedLocation = {
  id: 'demo-denver',
  label: 'Denver, Colorado, United States',
  short_name: 'Denver, CO',
  latitude: 39.7392,
  longitude: -104.9903,
  coordinates: [-104.9903, 39.7392],
  place_type: 'place',
};

const SALT_LAKE: ResolvedLocation = {
  id: 'demo-slc',
  label: 'Salt Lake City, Utah, United States',
  short_name: 'Salt Lake City, UT',
  latitude: 40.7608,
  longitude: -111.891,
  coordinates: [-111.891, 40.7608],
  place_type: 'place',
};

export const DEMO_SCENARIOS: DemoScenarioDefinition[] = [
  {
    id: 'rocky_mountain_storm',
    name: '3-Route Crosswind & Snow Demo',
    subtitle: 'Denver → Salt Lake City (42,000 lb) · Storm shifts across 0–48h',
    build: () =>
      buildDemoAnalysis({
        origin: DENVER,
        destination: SALT_LAKE,
        loadWeightLbs: 42000,
        intervalMiles: 50,
        corridors: [
          {
            routeId: 'demo-i80',
            routeIndex: 0,
            summary: 'I-80 W via Laramie & Rawlins (Fastest)',
            distanceMiles: 518,
            durationSeconds: 7.8 * 3600,
            waypoints: [
              [-104.99, 39.74],
              [-104.82, 41.14],
              [-105.59, 41.31],
              [-106.56, 41.68],
              [-107.24, 41.79],
              [-108.55, 41.66],
              [-109.22, 41.58],
              [-110.96, 41.27],
              [-111.89, 40.76],
            ],
            hourlyProfile: (idx, hour) => {
              // Severe Wyoming crosswinds at hours 0–14 on Elk Mountain/Rawlins (idx 3..5), clearing later
              const stormPeak = idx >= 3 && idx <= 5 && hour <= 14;
              const wind = stormPeak ? 49 - Math.floor(hour * 0.4) : 16 + (hour % 6);
              const snow = stormPeak && hour <= 8 ? 0.6 : 0;
              return { wind, rain: 0, snow, temp: stormPeak ? 24 : 36 };
            },
          },
          {
            routeId: 'demo-us40',
            routeIndex: 1,
            summary: 'US-40 W via Steamboat & Vernal',
            distanceMiles: 492,
            durationSeconds: 8.9 * 3600,
            waypoints: [
              [-104.99, 39.74],
              [-105.82, 40.06],
              [-106.83, 40.48],
              [-107.55, 40.51],
              [-108.99, 40.25],
              [-109.53, 40.45],
              [-110.4, 40.16],
              [-111.41, 40.51],
              [-111.89, 40.76],
            ],
            hourlyProfile: (idx, hour) => {
              // Calm at hours 0–10, moderate snow moving in during hours 16–28
              const lateFront = idx >= 2 && idx <= 5 && hour >= 16 && hour <= 28;
              return {
                wind: lateFront ? 38 : 14 + (idx % 4),
                rain: 0,
                snow: lateFront ? 1.4 : 0.1,
                temp: lateFront ? 22 : 34,
              };
            },
          },
          {
            routeId: 'demo-i70',
            routeIndex: 2,
            summary: 'I-70 W via Glenwood & US-6',
            distanceMiles: 564,
            durationSeconds: 9.2 * 3600,
            waypoints: [
              [-104.99, 39.74],
              [-106.05, 39.63],
              [-106.37, 39.64],
              [-107.32, 39.55],
              [-108.55, 39.06],
              [-109.55, 38.99],
              [-110.81, 39.59],
              [-111.65, 40.23],
              [-111.89, 40.76],
            ],
            hourlyProfile: (idx, hour) => {
              // High pass gusts (36–41 mph) at Vail Pass (idx 1..2) -> Severe for 42k lb at hours 0–12
              const passGust = idx >= 1 && idx <= 2 && hour <= 12;
              return {
                wind: passGust ? 39 : 13 + (hour % 5),
                rain: hour >= 20 && hour <= 26 && idx >= 4 ? 0.32 : 0,
                snow: passGust ? 0.7 : 0,
                temp: passGust ? 27 : 41,
              };
            },
          },
        ],
      }),
  },
  {
    id: 'plains_blizzard_all_unsafe',
    name: 'All Routes Unsafe (Blizzard) Demo',
    subtitle: 'All 3 routes hit No Travel at +0h · Safe window opens around +14h',
    build: () =>
      buildDemoAnalysis({
        origin: DENVER,
        destination: SALT_LAKE,
        loadWeightLbs: 45000,
        intervalMiles: 50,
        corridors: [
          {
            routeId: 'blizzard-i80',
            routeIndex: 0,
            summary: 'I-80 W (Blizzard Warning)',
            distanceMiles: 518,
            durationSeconds: 8.2 * 3600,
            waypoints: [
              [-104.99, 39.74],
              [-104.82, 41.14],
              [-106.56, 41.68],
              [-108.55, 41.66],
              [-110.96, 41.27],
              [-111.89, 40.76],
            ],
            hourlyProfile: (idx, hour) => {
              const blizzard = hour <= 13 && idx >= 1 && idx <= 4;
              return {
                wind: blizzard ? 58 : 18,
                rain: 0,
                snow: blizzard ? 3.4 : 0.2,
                temp: blizzard ? 14 : 30,
              };
            },
          },
          {
            routeId: 'blizzard-us40',
            routeIndex: 1,
            summary: 'US-40 W (Mountain Whiteout)',
            distanceMiles: 492,
            durationSeconds: 9.0 * 3600,
            waypoints: [
              [-104.99, 39.74],
              [-106.83, 40.48],
              [-108.99, 40.25],
              [-110.4, 40.16],
              [-111.89, 40.76],
            ],
            hourlyProfile: (idx, hour) => {
              const storm = hour <= 11 && idx >= 1 && idx <= 2;
              return {
                wind: storm ? 48 : 15,
                rain: 0,
                snow: storm ? 3.2 : 0.1,
                temp: storm ? 16 : 31,
              };
            },
          },
          {
            routeId: 'blizzard-i70',
            routeIndex: 2,
            summary: 'I-70 W (High Pass Gale)',
            distanceMiles: 564,
            durationSeconds: 9.4 * 3600,
            waypoints: [
              [-104.99, 39.74],
              [-106.37, 39.64],
              [-108.55, 39.06],
              [-110.81, 39.59],
              [-111.89, 40.76],
            ],
            hourlyProfile: (idx, hour) => {
              const storm = hour <= 12 && idx === 1;
              return {
                wind: storm ? 56 : 16,
                rain: 0,
                snow: storm ? 2.1 : 0,
                temp: storm ? 19 : 35,
              };
            },
          },
        ],
      }),
  },
];
