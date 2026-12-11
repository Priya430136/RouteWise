import { describe, expect, it } from 'vitest';
import {
  RouteComparisonService,
  type EvaluatedCheckpointSegment,
  type RouteComparisonInput,
} from '../risk/comparisonService.ts';
import { WeatherRiskService } from '../risk/riskService.ts';

const riskService = new WeatherRiskService();
const comparisonService = new RouteComparisonService();

interface SegmentSpec {
  segmentMiles: number;
  wind?: number | null;
  rain?: number | null;
  snow?: number | null;
  loadLbs?: number;
}

function buildRoute(params: {
  routeId: string;
  summary: string;
  durationSeconds: number;
  segments: SegmentSpec[];
}): RouteComparisonInput {
  let cumulative = 0;
  const checkpoints: EvaluatedCheckpointSegment[] = params.segments.map((seg, idx) => {
    const assessment = riskService.evaluateCheckpoint({
      checkpoint_index: idx,
      mile_marker: cumulative,
      segment_miles: seg.segmentMiles,
      wind_speed_mph: seg.wind === undefined ? 10 : seg.wind,
      rain_in_hr: seg.rain === undefined ? 0 : seg.rain,
      snow_in_hr: seg.snow === undefined ? 0 : seg.snow,
      load_weight_lbs: seg.loadLbs ?? 35_000,
    });
    const entry: EvaluatedCheckpointSegment = {
      checkpoint_index: idx,
      mile_marker: cumulative,
      segment_miles: seg.segmentMiles,
      assessment,
    };
    cumulative += seg.segmentMiles;
    return entry;
  });

  return {
    route_id: params.routeId,
    summary: params.summary,
    total_distance_miles: cumulative,
    duration_seconds: params.durationSeconds,
    checkpoints,
  };
}

describe('RouteComparisonService (Phase 5)', () => {
  it('longer safer route beats shorter riskier route and explains trade-off delta', () => {
    const fastRisky = buildRoute({
      routeId: 'route-fast',
      summary: 'I-80 Direct',
      durationSeconds: 3 * 3600,
      segments: [
        { segmentMiles: 100, wind: 15 },
        { segmentMiles: 40, wind: 48, loadLbs: 25_000 }, // Severe (45-54 mph, load <= 30k)
        { segmentMiles: 60, wind: 12 },
      ],
    });

    const longerSafe = buildRoute({
      routeId: 'route-safe',
      summary: 'I-70 Southern Bypass',
      durationSeconds: 4 * 3600,
      segments: [
        { segmentMiles: 120, wind: 14 },
        { segmentMiles: 120, wind: 26 }, // Moderate
      ],
    });

    const result = comparisonService.compareRoutes([fastRisky, longerSafe]);

    expect(result.all_routes_unsafe).toBe(false);
    expect(result.recommended_route_id).toBe('route-safe');
    expect(result.deciding_factor).toBe('severe_miles');
    expect(result.routes[0].route_id).toBe('route-safe');
    expect(result.routes[0].is_recommended).toBe(true);
    expect(result.routes[0].safety_status).toBe('safe');
    expect(result.routes[0].low_risk_miles).toBe(120);
    expect(result.routes[0].moderate_risk_miles).toBe(120);
    expect(result.routes[0].severe_risk_miles).toBe(0);
    expect(result.routes[0].risky_checkpoint_count).toBe(0);

    const runnerUp = result.routes[1];
    expect(runnerUp.route_id).toBe('route-fast');
    expect(runnerUp.rank).toBe(2);
    expect(runnerUp.is_recommended).toBe(false);
    expect(runnerUp.safety_status).toBe('high_caution');
    expect(runnerUp.severe_risk_miles).toBe(40);
    expect(runnerUp.risky_checkpoint_count).toBe(1);
    expect(runnerUp.comparison_vs_recommended.severe_miles_delta).toBe(40);
    expect(runnerUp.comparison_vs_recommended.duration_minutes_delta).toBe(-60);
    expect(runnerUp.comparison_vs_recommended.summary).toContain('faster');
    expect(runnerUp.comparison_vs_recommended.summary).toContain('+40.0 more Severe mi');
  });

  it('breaks ties on equal Severe miles using fewest High-risk miles', () => {
    const moreHigh = buildRoute({
      routeId: 'r-more-high',
      summary: 'US-30 Corridor',
      durationSeconds: 14_400,
      segments: [
        { segmentMiles: 25, rain: 0.6 }, // Severe
        { segmentMiles: 50, rain: 0.35 }, // High
        { segmentMiles: 125, wind: 10 }, // Low
      ],
    });
    const lessHigh = buildRoute({
      routeId: 'r-less-high',
      summary: 'I-76 Corridor',
      durationSeconds: 16_200,
      segments: [
        { segmentMiles: 25, rain: 0.6 }, // Severe (equal)
        { segmentMiles: 20, rain: 0.35 }, // High (fewer)
        { segmentMiles: 155, wind: 10 }, // Low
      ],
    });

    const result = comparisonService.compareRoutes([moreHigh, lessHigh]);
    expect(result.recommended_route_id).toBe('r-less-high');
    expect(result.deciding_factor).toBe('high_miles');
    expect(result.routes[0].high_risk_miles).toBe(20);
    expect(result.routes[1].high_risk_miles).toBe(50);
    expect(result.routes[1].comparison_vs_recommended.high_miles_delta).toBe(30);
  });

  it('uses segment distance miles rather than raw checkpoint counts when ranking risk exposure', () => {
    // Route A: 2 short High checkpoints (10 mi + 10 mi = 20 High mi)
    const twoShortHigh = buildRoute({
      routeId: 'r-two-short',
      summary: 'I-90 Express',
      durationSeconds: 18_000,
      segments: [
        { segmentMiles: 10, rain: 0.3 }, // High
        { segmentMiles: 10, rain: 0.3 }, // High
        { segmentMiles: 180, wind: 10 }, // Low
      ],
    });
    // Route B: 1 long High checkpoint (45 High mi)
    const oneLongHigh = buildRoute({
      routeId: 'r-one-long',
      summary: 'US-20 Direct',
      durationSeconds: 15_000,
      segments: [
        { segmentMiles: 45, rain: 0.3 }, // High
        { segmentMiles: 155, wind: 10 }, // Low
      ],
    });

    const result = comparisonService.compareRoutes([oneLongHigh, twoShortHigh]);
    expect(result.recommended_route_id).toBe('r-two-short');
    expect(result.deciding_factor).toBe('high_miles');
    expect(result.routes[0].risky_checkpoint_count).toBe(2);
    expect(result.routes[0].high_risk_miles).toBe(20);
    expect(result.routes[1].risky_checkpoint_count).toBe(1);
    expect(result.routes[1].high_risk_miles).toBe(45);
  });

  it('breaks ties on equal Severe and High miles using lowest distance-weighted average risk', () => {
    const higherAvg = buildRoute({
      routeId: 'r-higher-avg',
      summary: 'I-80 East',
      durationSeconds: 12_000,
      segments: [
        { segmentMiles: 25, rain: 0.35 }, // High (3)
        { segmentMiles: 150, wind: 28 }, // Moderate (2)
        { segmentMiles: 25, wind: 10 }, // Low (1)
      ],
    });
    const lowerAvg = buildRoute({
      routeId: 'r-lower-avg',
      summary: 'I-74 East',
      durationSeconds: 13_500,
      segments: [
        { segmentMiles: 25, rain: 0.35 }, // High (3)
        { segmentMiles: 25, wind: 28 }, // Moderate (2)
        { segmentMiles: 150, wind: 10 }, // Low (1)
      ],
    });

    const result = comparisonService.compareRoutes([higherAvg, lowerAvg]);
    expect(result.recommended_route_id).toBe('r-lower-avg');
    expect(result.deciding_factor).toBe('average_risk');
    expect(result.routes[0].average_risk_score!).toBeLessThan(result.routes[1].average_risk_score!);
    expect(result.routes[0].safety_status).toBe('moderate_caution');
  });

  it('breaks ties on equal risk profile using shortest travel time', () => {
    const slower = buildRoute({
      routeId: 'r-slower',
      summary: 'Route A (Slower)',
      durationSeconds: 18_000, // 5h
      segments: [
        { segmentMiles: 100, wind: 12 },
        { segmentMiles: 100, wind: 28 },
      ],
    });
    const faster = buildRoute({
      routeId: 'r-faster',
      summary: 'Route B (Faster)',
      durationSeconds: 15_600, // 4h 20m
      segments: [
        { segmentMiles: 100, wind: 12 },
        { segmentMiles: 100, wind: 28 },
      ],
    });

    const result = comparisonService.compareRoutes([slower, faster]);
    expect(result.recommended_route_id).toBe('r-faster');
    expect(result.deciding_factor).toBe('travel_time');
    expect(result.recommendation_reason).toContain('40 min shorter');
    expect(result.routes[1].comparison_vs_recommended.duration_minutes_delta).toBe(40);
  });

  it('never recommends a route with No Travel checkpoints when a safe alternative exists', () => {
    const fastNoTravel = buildRoute({
      routeId: 'r-unsafe',
      summary: 'I-80 Wyoming Wind',
      durationSeconds: 10_800,
      segments: [
        { segmentMiles: 180, wind: 12, loadLbs: 35_000 },
        { segmentMiles: 10, wind: 48, loadLbs: 35_000 }, // 45-54 mph + >30k lb => No Travel!
      ],
    });
    const slowSevereButSafe = buildRoute({
      routeId: 'r-safe-caution',
      summary: 'I-70 Mountain Detour',
      durationSeconds: 18_000,
      segments: [
        { segmentMiles: 120, rain: 0.65, loadLbs: 35_000 }, // Severe, but drivable
        { segmentMiles: 100, wind: 15, loadLbs: 35_000 },
      ],
    });

    const result = comparisonService.compareRoutes([fastNoTravel, slowSevereButSafe]);
    expect(result.all_routes_unsafe).toBe(false);
    expect(result.recommended_route_id).toBe('r-safe-caution');
    expect(result.deciding_factor).toBe('no_travel_safety_gate');
    expect(result.routes[0].is_safe_to_travel).toBe(true);
    expect(result.routes[0].is_recommended).toBe(true);

    const unsafe = result.routes[1];
    expect(unsafe.route_id).toBe('r-unsafe');
    expect(unsafe.is_safe_to_travel).toBe(false);
    expect(unsafe.is_recommended).toBe(false);
    expect(unsafe.safety_status).toBe('unsafe_no_travel');
    expect(unsafe.no_travel_miles).toBe(10);
    expect(unsafe.no_travel_checkpoint_count).toBe(1);
    expect(unsafe.comparison_note).toContain('Unsafe (No Travel)');
  });

  it('clearly flags all_routes_unsafe and recommends no route when every route has No Travel conditions', () => {
    const blizzardNorth = buildRoute({
      routeId: 'r-north',
      summary: 'I-90 Blizzard',
      durationSeconds: 14_000,
      segments: [
        { segmentMiles: 100, snow: 3.5 }, // > 3.0 in/hr => No Travel
        { segmentMiles: 100, wind: 20 },
      ],
    });
    const windSouth = buildRoute({
      routeId: 'r-south',
      summary: 'I-80 Gale',
      durationSeconds: 15_000,
      segments: [
        { segmentMiles: 25, wind: 58 }, // >= 55 mph => No Travel
        { segmentMiles: 175, wind: 18 },
      ],
    });

    const result = comparisonService.compareRoutes([blizzardNorth, windSouth]);
    expect(result.all_routes_unsafe).toBe(true);
    expect(result.recommended_route_id).toBeNull();
    expect(result.deciding_factor).toBe('all_routes_no_travel');
    expect(result.safety_advisory).toContain('No safe route available');
    expect(result.routes.every((r) => !r.is_recommended)).toBe(true);
    expect(result.routes.every((r) => !r.is_safe_to_travel)).toBe(true);
    expect(result.routes.every((r) => r.safety_status === 'unsafe_no_travel')).toBe(true);
    // Least No Travel exposure still ordered first for operator visibility
    expect(result.routes[0].route_id).toBe('r-south');
    expect(result.routes[0].no_travel_miles).toBe(25);
    expect(result.routes[1].route_id).toBe('r-north');
    expect(result.routes[1].no_travel_miles).toBe(100);
  });
});
