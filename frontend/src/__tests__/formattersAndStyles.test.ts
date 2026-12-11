import { describe, expect, it } from 'vitest';
import type { AnalyzedRoute } from '../types/analysis';
import {
  buildCheckpointsCsv,
  formatArrivalTime,
  formatDuration,
  formatMiles,
  formatPrecip,
  formatRiskScore,
  formatTemp,
  formatWeightLbs,
  formatWind,
} from '../utils/formatters';
import { getRiskPresentation, getSafetyStatusPresentation } from '../utils/riskStyles';

describe('RouteWise frontend formatters and risk styles', () => {
  it('formats durations, weights, distances, and weather metrics cleanly', () => {
    expect(formatDuration(5400)).toBe('1h 30m');
    expect(formatDuration(3600)).toBe('1h');
    expect(formatDuration(1800)).toBe('30m');
    expect(formatWeightLbs(42000)).toBe('42,000 lb');
    expect(formatMiles(124.46)).toBe('124.5 mi');
    expect(formatWind(38.44)).toBe('38.4 mph');
    expect(formatWind(null)).toBe('—');
    expect(formatPrecip(0.35)).toBe('0.35 in/hr');
    expect(formatTemp(41.6)).toBe('42°F');
    expect(formatRiskScore(1.75)).toBe('1.75 / 5.00');
    expect(formatArrivalTime('invalid', 3600)).toBe('—');
  });

  it('returns distinct semantic presentations for every risk level and safety status', () => {
    expect(getRiskPresentation('no_travel').label).toBe('No Travel');
    expect(getRiskPresentation(null).label).toBe('Unavailable');
    expect(getSafetyStatusPresentation('unsafe_no_travel').shortLabel).toContain('No Travel');
    expect(getSafetyStatusPresentation('safe').shortLabel).toBe('Safe');
  });

  it('exports checkpoint rows to properly escaped CSV', () => {
    const sampleRoute = {
      route_id: 'route-1',
      checkpoints: [
        {
          checkpoint_index: 0,
          mile_marker: 0,
          segment_miles: 12.5,
          latitude: 39.7392,
          longitude: -104.9903,
          estimated_arrival_time: '2026-12-12T10:00:00.000Z',
          elapsed_seconds: 0,
          weather_status: 'available',
          weather_error: null,
          weather: {
            forecast_timestamp: '2026-12-12T10:00:00.000Z',
            wind_speed_mph: 42.3,
            rain_in_hr: 0.15,
            snow_in_hr: 0,
            temperature_f: 38.2,
            weather_code: 3,
          },
          risk: {
            risk_status: 'evaluated',
            base_wind_risk: 'high',
            wind_risk: 'severe',
            rain_risk: 'moderate',
            snow_risk: 'low',
            overall_risk: 'severe',
            overall_risk_label: 'Severe',
            risk_score: 4,
            is_no_travel: false,
            load_rule_applied: null,
            primary_factors: ['wind'],
            reason: 'Wind 42.3 mph, escalated for >40,000 lb load',
            no_travel_reasons: [],
          },
        },
      ],
    } as unknown as AnalyzedRoute;

    const csv = buildCheckpointsCsv(sampleRoute);
    const lines = csv.split('\n');
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain('Checkpoint,Mile Marker,Segment Miles');
    expect(lines[1]).toContain('"Wind 42.3 mph, escalated for >40,000 lb load"');
  });
});
