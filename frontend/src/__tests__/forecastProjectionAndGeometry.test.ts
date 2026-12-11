import { describe, expect, it } from 'vitest';
import type { RouteAnalysisResponse } from '../types/analysis';
import {
  analyzeDepartureWindows,
  computeHourlyCorridorPeaks,
  projectAnalysisToForecastHour,
} from '../utils/forecastProjection';
import { prepareRouteLatLngs, simplifyLatLngs, type LatLngTuple } from '../utils/geometrySimplify';

function buildFixtureAnalysis(): RouteAnalysisResponse {
  const baseMs = Date.parse('2026-12-12T08:00:00.000Z');
  // 10 hours of real timestamps (0..9h)
  const timestamps = Array.from({ length: 10 }, (_, h) =>
    new Date(baseMs + h * 3600 * 1000).toISOString(),
  );

  // Route 1 is faster (2h) and calm at 0h, but at +5h encounters a 48 mph windstorm (No Travel for 35k lb!)
  // Route 2 is slower (3h) and stays calm throughout 0..9h
  const makeHourly = (windByHour: number[]) =>
    timestamps.map((_, h) => ({
      wind_speed_mph: windByHour[h] ?? 12,
      rain_in_hr: 0,
      snow_in_hr: 0,
      temperature_f: 40,
      risk_score: (windByHour[h] ?? 12) >= 45 ? 5 : 1,
      overall_risk: ((windByHour[h] ?? 12) >= 45 ? 'no_travel' : 'low') as 'low' | 'no_travel',
    }));

  const calmHourly = makeHourly(Array(10).fill(12));
  const stormAtHour6 = makeHourly([12, 14, 15, 16, 18, 20, 48, 50, 46, 15]);

  return {
    provider: 'mapbox',
    weather_provider: 'open-meteo',
    boundary_convention: 'half-open',
    requested_alternatives: 3,
    route_count: 2,
    alternatives_notice: null,
    units: {
      wind_speed: 'mph',
      rain: 'in/hr',
      snow: 'in/hr',
      temperature: 'fahrenheit',
    },
    trip_parameters: {
      origin: {
        id: 'o1',
        label: 'Denver, CO',
        short_name: 'Denver',
        latitude: 39.74,
        longitude: -104.99,
        coordinates: [-104.99, 39.74],
        place_type: 'place',
      },
      destination: {
        id: 'd1',
        label: 'Cheyenne, WY',
        short_name: 'Cheyenne',
        latitude: 41.14,
        longitude: -104.82,
        coordinates: [-104.82, 41.14],
        place_type: 'place',
      },
      departure_time: timestamps[0],
      load_weight_lbs: 35000,
      checkpoint_interval_miles: 25,
    },
    recommendation: {
      recommended_route_id: 'route-1',
      all_routes_unsafe: false,
      deciding_factor: 'travel_time',
      recommendation_reason: 'Route 1 is faster at planned departure.',
      safety_advisory: null,
      priority_order: [],
    },
    routes: [
      {
        route_id: 'route-1',
        route_index: 0,
        summary: 'I-25 North (Direct)',
        distance_meters: 160934,
        distance_miles: 100,
        duration_seconds: 7200, // 2h
        duration_minutes: 120,
        estimated_arrival_time: timestamps[2],
        geometry: { type: 'LineString', coordinates: [[-104.99, 39.74], [-104.9, 40.4], [-104.82, 41.14]] },
        coordinates: [[-104.99, 39.74], [-104.9, 40.4], [-104.82, 41.14]],
        segment_durations: [],
        segment_distances: [],
        rank: 1,
        is_recommended: true,
        is_safe_to_travel: true,
        safety_status: 'safe',
        comparison_note: 'Recommended',
        comparison_vs_recommended: {
          baseline_route_id: 'route-1',
          is_baseline: true,
          no_travel_miles_delta: 0,
          severe_miles_delta: 0,
          high_miles_delta: 0,
          average_risk_delta: 0,
          duration_seconds_delta: 0,
          duration_minutes_delta: 0,
          distance_miles_delta: 0,
          risky_checkpoints_delta: 0,
          summary: 'Recommended optimal route.',
        },
        eta_estimation_method: 'proportional_distance_duration',
        eta_approximation_note: 'Proportional ETA',
        checkpoint_count: 2,
        available_weather_count: 2,
        missing_weather_count: 0,
        risk_summary: {
          has_no_travel: false,
          safety_status: 'safe',
          highest_risk: 'low',
          average_risk_score: 1,
          risky_checkpoint_count: 0,
          no_travel_checkpoint_count: 0,
          low_risk_miles: 100,
          moderate_risk_miles: 0,
          high_risk_miles: 0,
          severe_risk_miles: 0,
          no_travel_miles: 0,
          counts_by_risk: { low: 2, moderate: 0, high: 0, severe: 0, no_travel: 0 },
          miles_by_risk: { low: 100, moderate: 0, high: 0, severe: 0, no_travel: 0 },
        },
        checkpoints: [
          {
            checkpoint_index: 0,
            mile_marker: 0,
            segment_miles: 50,
            latitude: 39.74,
            longitude: -104.99,
            coordinates: [-104.99, 39.74],
            elapsed_seconds: 0,
            estimated_arrival_time: timestamps[0],
            hours_from_departure: 0,
            within_48h_horizon: true,
            is_origin: true,
            is_destination: false,
            weather_status: 'available',
            weather_notice: null,
            weather: {
              forecast_timestamp: timestamps[0],
              wind_speed_mph: 12,
              rain_in_hr: 0,
              snow_in_hr: 0,
              temperature_f: 40,
              weather_code: 1,
            },
            risk: {
              risk_status: 'evaluated',
              base_wind_risk: 'low',
              wind_risk: 'low',
              rain_risk: 'low',
              snow_risk: 'low',
              overall_risk: 'low',
              overall_risk_label: 'Low',
              risk_score: 1,
              is_no_travel: false,
              load_rule_applied: null,
              primary_factors: ['wind'],
              reason: 'All Low',
              no_travel_reasons: [],
            },
          },
          {
            checkpoint_index: 1,
            mile_marker: 50,
            segment_miles: 50,
            latitude: 40.4,
            longitude: -104.9,
            coordinates: [-104.9, 40.4],
            elapsed_seconds: 3600,
            estimated_arrival_time: timestamps[1],
            hours_from_departure: 1,
            within_48h_horizon: true,
            is_origin: false,
            is_destination: false,
            weather_status: 'available',
            weather_notice: null,
            weather: {
              forecast_timestamp: timestamps[1],
              wind_speed_mph: 14,
              rain_in_hr: 0,
              snow_in_hr: 0,
              temperature_f: 40,
              weather_code: 1,
            },
            risk: {
              risk_status: 'evaluated',
              base_wind_risk: 'low',
              wind_risk: 'low',
              rain_risk: 'low',
              snow_risk: 'low',
              overall_risk: 'low',
              overall_risk_label: 'Low',
              risk_score: 1,
              is_no_travel: false,
              load_rule_applied: null,
              primary_factors: ['wind'],
              reason: 'All Low',
              no_travel_reasons: [],
            },
          },
        ],
      },
      {
        route_id: 'route-2',
        route_index: 1,
        summary: 'US-85 Eastern Corridor',
        distance_meters: 177027,
        distance_miles: 110,
        duration_seconds: 10800, // 3h
        duration_minutes: 180,
        estimated_arrival_time: timestamps[3],
        geometry: { type: 'LineString', coordinates: [[-104.99, 39.74], [-104.6, 40.4], [-104.82, 41.14]] },
        coordinates: [[-104.99, 39.74], [-104.6, 40.4], [-104.82, 41.14]],
        segment_durations: [],
        segment_distances: [],
        rank: 2,
        is_recommended: false,
        is_safe_to_travel: true,
        safety_status: 'safe',
        comparison_note: '60 min longer',
        comparison_vs_recommended: {
          baseline_route_id: 'route-1',
          is_baseline: false,
          no_travel_miles_delta: 0,
          severe_miles_delta: 0,
          high_miles_delta: 0,
          average_risk_delta: 0,
          duration_seconds_delta: 3600,
          duration_minutes_delta: 60,
          distance_miles_delta: 10,
          risky_checkpoints_delta: 0,
          summary: 'Similar weather risk, 1h longer.',
        },
        eta_estimation_method: 'proportional_distance_duration',
        eta_approximation_note: 'Proportional ETA',
        checkpoint_count: 2,
        available_weather_count: 2,
        missing_weather_count: 0,
        risk_summary: {
          has_no_travel: false,
          safety_status: 'safe',
          highest_risk: 'low',
          average_risk_score: 1,
          risky_checkpoint_count: 0,
          no_travel_checkpoint_count: 0,
          low_risk_miles: 110,
          moderate_risk_miles: 0,
          high_risk_miles: 0,
          severe_risk_miles: 0,
          no_travel_miles: 0,
          counts_by_risk: { low: 2, moderate: 0, high: 0, severe: 0, no_travel: 0 },
          miles_by_risk: { low: 110, moderate: 0, high: 0, severe: 0, no_travel: 0 },
        },
        checkpoints: [
          {
            checkpoint_index: 0,
            mile_marker: 0,
            segment_miles: 55,
            latitude: 39.74,
            longitude: -104.99,
            coordinates: [-104.99, 39.74],
            elapsed_seconds: 0,
            estimated_arrival_time: timestamps[0],
            hours_from_departure: 0,
            within_48h_horizon: true,
            is_origin: true,
            is_destination: false,
            weather_status: 'available',
            weather_notice: null,
            weather: {
              forecast_timestamp: timestamps[0],
              wind_speed_mph: 12,
              rain_in_hr: 0,
              snow_in_hr: 0,
              temperature_f: 40,
              weather_code: 1,
            },
            risk: {
              risk_status: 'evaluated',
              base_wind_risk: 'low',
              wind_risk: 'low',
              rain_risk: 'low',
              snow_risk: 'low',
              overall_risk: 'low',
              overall_risk_label: 'Low',
              risk_score: 1,
              is_no_travel: false,
              load_rule_applied: null,
              primary_factors: ['wind'],
              reason: 'All Low',
              no_travel_reasons: [],
            },
          },
          {
            checkpoint_index: 1,
            mile_marker: 55,
            segment_miles: 55,
            latitude: 40.4,
            longitude: -104.6,
            coordinates: [-104.6, 40.4],
            elapsed_seconds: 5400,
            estimated_arrival_time: timestamps[2],
            hours_from_departure: 1.5,
            within_48h_horizon: true,
            is_origin: false,
            is_destination: false,
            weather_status: 'available',
            weather_notice: null,
            weather: {
              forecast_timestamp: timestamps[2],
              wind_speed_mph: 12,
              rain_in_hr: 0,
              snow_in_hr: 0,
              temperature_f: 40,
              weather_code: 1,
            },
            risk: {
              risk_status: 'evaluated',
              base_wind_risk: 'low',
              wind_risk: 'low',
              rain_risk: 'low',
              snow_risk: 'low',
              overall_risk: 'low',
              overall_risk_label: 'Low',
              risk_score: 1,
              is_no_travel: false,
              load_rule_applied: null,
              primary_factors: ['wind'],
              reason: 'All Low',
              no_travel_reasons: [],
            },
          },
        ],
      },
    ],
    corridor_heatmap: {
      hours_covered: 48,
      timestamps,
      points: [
        { route_id: 'route-1', latitude: 39.74, longitude: -104.99, hourly: calmHourly },
        { route_id: 'route-1', latitude: 40.4, longitude: -104.9, hourly: stormAtHour6 },
        { route_id: 'route-2', latitude: 40.4, longitude: -104.6, hourly: calmHourly },
      ],
    },
  };
}

describe('Douglas-Peucker geometry simplification', () => {
  it('reduces dense collinear vertices while preserving start, corner, and end points', () => {
    const dense: LatLngTuple[] = [];
    for (let i = 0; i <= 200; i += 1) {
      dense.push([40 + i * 0.001, -105]);
    }
    for (let i = 1; i <= 200; i += 1) {
      dense.push([40.2, -105 + i * 0.001]);
    }

    const simplified = simplifyLatLngs(dense, 0.0005);
    expect(simplified.length).toBeLessThan(10);
    expect(simplified[0]).toEqual(dense[0]);
    expect(simplified[simplified.length - 1]).toEqual(dense[dense.length - 1]);
  });

  it('converts GeoJSON [lng, lat] coordinates to Leaflet [lat, lng] tuples', () => {
    const coords: [number, number][] = [
      [-104.99, 39.74],
      [-104.82, 41.14],
    ];
    expect(prepareRouteLatLngs(coords)).toEqual([
      [39.74, -104.99],
      [41.14, -104.82],
    ]);
  });
});

describe('0–48h Forecast Slider Projection Engine', () => {
  it('returns original analysis unchanged at hour 0 in shifted_eta mode', () => {
    const fixture = buildFixtureAnalysis();
    const projected = projectAnalysisToForecastHour(fixture, 0, 'shifted_eta');
    expect(projected).toBe(fixture);
  });

  it('dynamically updates checkpoint risk, route safety, and recommendation when storm arrives at +5h', () => {
    const fixture = buildFixtureAnalysis();
    // At +5h departure shift, Route 1 checkpoint 1 (orig +1h) arrives at hour 6 (48 mph wind + 35,000 lb -> No Travel!)
    const projected = projectAnalysisToForecastHour(fixture, 5, 'shifted_eta');

    expect(projected.recommendation.recommended_route_id).toBe('route-2');
    expect(projected.recommendation.deciding_factor).toBe('no_travel_safety_gate');
    expect(projected.routes[0].route_id).toBe('route-2');
    expect(projected.routes[0].is_recommended).toBe(true);

    const route1 = projected.routes.find((r) => r.route_id === 'route-1')!;
    expect(route1.is_safe_to_travel).toBe(false);
    expect(route1.safety_status).toBe('unsafe_no_travel');
    expect(route1.risk_summary.no_travel_miles).toBe(50);
    expect(route1.checkpoints[1].risk.load_rule_applied?.rule_id).toBe(
      'wind_45_to_54_load_over_30000',
    );
  });

  it('does not invent forecast data when shifted ETA exceeds the provider forecast horizon', () => {
    const fixture = buildFixtureAnalysis();
    // Fixture has timestamps 0..9h. At +9h shift, Route 2 checkpoint 1 (orig +2h) arrives at +11h -> outside window!
    const projected = projectAnalysisToForecastHour(fixture, 9, 'shifted_eta');
    const route2 = projected.routes.find((r) => r.route_id === 'route-2')!;
    expect(route2.checkpoints[1].weather_status).toBe('out_of_forecast_range');
    expect(route2.checkpoints[1].weather).toBeNull();
    expect(route2.checkpoints[1].risk.risk_status).toBe('unavailable');
    expect(route2.missing_weather_count).toBe(1);
  });

  it('evaluates all checkpoints at exact timestamp in corridor_snapshot mode and computes hourly peaks', () => {
    const fixture = buildFixtureAnalysis();
    const peaks = computeHourlyCorridorPeaks(fixture);
    expect(peaks).toHaveLength(10);
    expect(peaks[6].peakRiskLevel).toBe('no_travel');
    expect(peaks[6].maxWindMph).toBe(48);

    const snapshot = projectAnalysisToForecastHour(fixture, 6, 'corridor_snapshot');
    expect(snapshot.recommendation.recommended_route_id).toBe('route-2');
    const route1 = snapshot.routes.find((r) => r.route_id === 'route-1')!;
    expect(route1.checkpoints[1].estimated_arrival_time).toBe(
      fixture.corridor_heatmap.timestamps[6],
    );
    expect(route1.checkpoints[1].weather?.wind_speed_mph).toBe(48);
  });

  it('re-evaluates checkpoints, route rankings, and heatmap risk cells under simulated What-If load weight', () => {
    const fixture = buildFixtureAnalysis();
    // At +5h shifted_eta, Route 1 checkpoint 1 sees 48 mph wind:
    // - At 28,000 lb (<=30,000 lb): Severe (NOT No Travel), Route 2 still safer (0 Severe vs 50 Severe)
    // - At 35,000 lb (>30,000 lb): escalates to No Travel!
    const lightSim = projectAnalysisToForecastHour(fixture, 5, 'shifted_eta', 28_000);
    const lightRoute1 = lightSim.routes.find((r) => r.route_id === 'route-1')!;
    expect(lightRoute1.is_safe_to_travel).toBe(true);
    expect(lightRoute1.risk_summary.severe_risk_miles).toBe(50);
    expect(lightRoute1.risk_summary.no_travel_miles).toBe(0);
    expect(lightSim.corridor_heatmap.points[1].hourly[6].overall_risk).toBe('severe');

    const heavySim = projectAnalysisToForecastHour(fixture, 5, 'shifted_eta', 35_000);
    const heavyRoute1 = heavySim.routes.find((r) => r.route_id === 'route-1')!;
    expect(heavyRoute1.is_safe_to_travel).toBe(false);
    expect(heavyRoute1.risk_summary.no_travel_miles).toBe(50);
    expect(heavySim.corridor_heatmap.points[1].hourly[6].overall_risk).toBe('no_travel');
  });

  it('identifies the optimal full-coverage departure window without recommending out-of-horizon hours', () => {
    const fixture = buildFixtureAnalysis();
    // Modify both routes so hour 0..2 have a 50 mph storm (No Travel for 35k lb) and hour 3+ is clear
    const stormEarly = Array.from({ length: 10 }, (_, h) => ({
      wind_speed_mph: h <= 2 ? 50 : 12,
      rain_in_hr: 0,
      snow_in_hr: 0,
      temperature_f: 38,
      risk_score: h <= 2 ? 5 : 1,
      overall_risk: (h <= 2 ? 'no_travel' : 'low') as 'low' | 'no_travel',
    }));
    fixture.corridor_heatmap.points = fixture.corridor_heatmap.points.map((pt) => ({
      ...pt,
      hourly: stormEarly,
    }));
    // Keep progressive checkpoint ETAs intact (Route 1 cp1 at +1h, Route 2 cp1 at +2h)
    // and set initial checkpoint wind to 50 mph, then run at 35,001 lb to re-evaluate hour 0 cleanly
    for (const r of fixture.routes) {
      for (const cp of r.checkpoints) {
        if (cp.weather) cp.weather.wind_speed_mph = 50;
      }
    }

    const advisor = analyzeDepartureWindows(fixture, 35_001);
    expect(advisor).not.toBeNull();
    expect(advisor!.currentWindow.allRoutesUnsafe).toBe(true);
    expect(advisor!.optimalWindow.allRoutesUnsafe).toBe(false);
    expect(advisor!.optimalWindow.hourOffset).toBe(3);
    expect(advisor!.hasMeaningfulImprovement).toBe(true);
    expect(advisor!.isCurrentOptimal).toBe(false);
    // Max full-coverage departure offset for a route with +2h checkpoint in a 0..9h grid
    // (tolerance +/-1h matches up to +10h, so +8h is still matched and +9h spills out -> evaluatedHorizonHours === 8)
    expect(advisor!.evaluatedHorizonHours).toBe(8);
  });
});

