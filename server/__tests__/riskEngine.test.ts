import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { createApiApp } from '../../server.ts';
import { WeatherRiskService } from '../risk/riskService.ts';
import {
  applyLoadWeightRules,
  classifyBaseWindRisk,
  classifyRainRisk,
  classifySnowRisk,
  compareRiskLevels,
} from '../risk/rules.ts';
import { RISK_SCORES, type RiskLevel } from '../risk/types.ts';

let activeServer: ReturnType<ReturnType<typeof createApiApp>['listen']> | null = null;

async function startTestApp(): Promise<string> {
  const app = createApiApp();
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

describe('Spotter risk hierarchy & exact threshold boundaries', () => {
  it('enforces strict hierarchy: Low < Moderate < High < Severe < No Travel', () => {
    const ordered: RiskLevel[] = ['low', 'moderate', 'high', 'severe', 'no_travel'];
    for (let i = 0; i < ordered.length - 1; i += 1) {
      expect(compareRiskLevels(ordered[i], ordered[i + 1])).toBeLessThan(0);
      expect(RISK_SCORES[ordered[i]]).toBe(i + 1);
    }
    expect(RISK_SCORES.no_travel).toBe(5);
  });

  it.each<[number, RiskLevel]>([
    [0, 'low'],
    [24.99, 'low'],
    [25.0, 'moderate'],
    [34.0, 'moderate'],
    [34.99, 'moderate'],
    [35.0, 'high'],
    [44.0, 'high'],
    [44.99, 'high'],
    [45.0, 'severe'],
    [54.0, 'severe'],
    [54.99, 'severe'],
    [55.0, 'no_travel'],
    [70.0, 'no_travel'],
  ])('classifies wind %s mph as %s', (mph, expected) => {
    expect(classifyBaseWindRisk(mph)).toBe(expected);
  });

  it.each<[number, RiskLevel]>([
    [0, 'low'],
    [0.099, 'low'],
    [0.1, 'moderate'],
    [0.249, 'moderate'],
    [0.25, 'high'],
    [0.499, 'high'],
    [0.5, 'severe'],
    [1.0, 'severe'],
    [1.001, 'no_travel'],
    [2.5, 'no_travel'],
  ])('classifies rain %s in/hr as %s', (rain, expected) => {
    expect(classifyRainRisk(rain)).toBe(expected);
  });

  it.each<[number, RiskLevel]>([
    [0, 'low'],
    [0.499, 'low'],
    [0.5, 'moderate'],
    [0.999, 'moderate'],
    [1.0, 'high'],
    [1.999, 'high'],
    [2.0, 'severe'],
    [3.0, 'severe'],
    [3.001, 'no_travel'],
    [4.5, 'no_travel'],
  ])('classifies snow %s in/hr as %s', (snow, expected) => {
    expect(classifySnowRisk(snow)).toBe(expected);
  });
});

describe('Spotter truck load weight rules', () => {
  it('flags wind >= 55 mph as No Travel for any load (0 lb to 80,000 lb)', () => {
    for (const load of [0, 12_000, 30_000, 45_000, 80_000]) {
      const res = applyLoadWeightRules(55, load);
      expect(res.effectiveWindRisk).toBe('no_travel');
      expect(res.loadRuleApplied?.rule_id).toBe('wind_55_plus_any_load');
    }
  });

  it('escalates wind 45-54 mph to No Travel strictly when load > 30,000 lb', () => {
    // Boundary: 30,000 lb stays Severe
    const atBoundary = applyLoadWeightRules(48, 30_000);
    expect(atBoundary.baseWindRisk).toBe('severe');
    expect(atBoundary.effectiveWindRisk).toBe('severe');
    expect(atBoundary.loadRuleApplied).toBeNull();

    // Above boundary: 30,001 lb escalates to No Travel across 45..54.99 mph
    for (const mph of [45, 50, 54.99]) {
      const escalated = applyLoadWeightRules(mph, 30_001);
      expect(escalated.baseWindRisk).toBe('severe');
      expect(escalated.effectiveWindRisk).toBe('no_travel');
      expect(escalated.loadRuleApplied?.rule_id).toBe('wind_45_to_54_load_over_30000');
    }
  });

  it('escalates wind 35-44 mph to Severe strictly when load > 40,000 lb', () => {
    // Boundary: 40,000 lb stays High
    const atBoundary = applyLoadWeightRules(38, 40_000);
    expect(atBoundary.baseWindRisk).toBe('high');
    expect(atBoundary.effectiveWindRisk).toBe('high');
    expect(atBoundary.loadRuleApplied).toBeNull();

    // Above boundary: 40,001 lb escalates to Severe across 35..44.99 mph
    for (const mph of [35, 40, 44.99]) {
      const escalated = applyLoadWeightRules(mph, 40_001);
      expect(escalated.baseWindRisk).toBe('high');
      expect(escalated.effectiveWindRisk).toBe('severe');
      expect(escalated.loadRuleApplied?.rule_id).toBe('wind_35_to_44_load_over_40000');
    }
  });

  it('does not escalate wind below 35 mph even for 80,000 lb loads', () => {
    const res = applyLoadWeightRules(34.99, 80_000);
    expect(res.effectiveWindRisk).toBe('moderate');
    expect(res.loadRuleApplied).toBeNull();
  });
});

describe('WeatherRiskService multi-condition evaluation & API endpoint', () => {
  const service = new WeatherRiskService();

  it('resolves multiple simultaneous conditions to the highest risk and records tied primary factors', () => {
    const res = service.evaluateCheckpoint({
      wind_speed_mph: 40,
      rain_in_hr: 0.18,
      snow_in_hr: 2.4,
      load_weight_lbs: 45_000,
    });

    expect(res.base_wind_risk).toBe('high');
    expect(res.wind_risk).toBe('severe');
    expect(res.rain_risk).toBe('moderate');
    expect(res.snow_risk).toBe('severe');
    expect(res.overall_risk).toBe('severe');
    expect(res.is_no_travel).toBe(false);
    expect(res.primary_factors).toEqual(['wind', 'snow']);
    expect(res.reason).toContain('45,000 lb');
    expect(res.reason).toContain('Snow 2.40 in/hr');
  });

  it('flags No Travel with explicit reasons across wind, rain, and snow triggers', () => {
    const res = service.evaluateCheckpoint({
      wind_speed_mph: 48,
      rain_in_hr: 1.25,
      snow_in_hr: 3.4,
      load_weight_lbs: 35_000,
    });

    expect(res.overall_risk).toBe('no_travel');
    expect(res.is_no_travel).toBe(true);
    expect(res.risk_score).toBe(5);
    expect(res.no_travel_reasons).toHaveLength(3);
  });

  it('marks checkpoints with missing weather readings as unavailable instead of fabricating Low', () => {
    const res = service.evaluateCheckpoint({
      wind_speed_mph: null,
      rain_in_hr: null,
      snow_in_hr: null,
      load_weight_lbs: 35_000,
    });

    expect(res.risk_status).toBe('unavailable');
    expect(res.overall_risk).toBeNull();
    expect(res.is_no_travel).toBe(false);
  });

  it('serves POST /api/v1/risk/evaluate/ with mileage totals and strict validation', async () => {
    const baseUrl = await startTestApp();

    const okRes = await fetch(`${baseUrl}/api/v1/risk/evaluate/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        load_weight_lbs: 42_000,
        checkpoints: [
          { checkpoint_index: 0, mile_marker: 0, segment_miles: 25, wind_speed_mph: 12, rain_in_hr: 0, snow_in_hr: 0 },
          { checkpoint_index: 1, mile_marker: 25, segment_miles: 25, wind_speed_mph: 38, rain_in_hr: 0.1, snow_in_hr: 0 },
          { checkpoint_index: 2, mile_marker: 50, segment_miles: 25, wind_speed_mph: 48, rain_in_hr: 0, snow_in_hr: 0 },
        ],
      }),
    });

    expect(okRes.status).toBe(200);
    const body = await okRes.json();
    expect(body.has_no_travel).toBe(true);
    expect(body.highest_risk).toBe('no_travel');
    expect(body.miles_by_risk).toEqual({
      low: 25,
      moderate: 0,
      high: 0,
      severe: 25,
      no_travel: 25,
    });
    expect(body.average_risk_score).toBeCloseTo(10 / 3, 2);

    const badRes = await fetch(`${baseUrl}/api/v1/risk/evaluate/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ load_weight_lbs: -10, checkpoints: [] }),
    });
    expect(badRes.status).toBe(400);
  });
});
