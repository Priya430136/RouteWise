import sharedRules from '../../shared/spotter-risk-rules.json' with { type: 'json' };
import { RISK_SCORES, type LoadRuleTrigger, type RiskLevel } from './types.ts';

/**
 * Spotter Weather Risk Thresholds & Boundary Convention loaded from shared/spotter-risk-rules.json.
 */
export const BOUNDARY_CONVENTION_NOTE = sharedRules.boundary_convention;

export const WIND_MODERATE_MIN_MPH = sharedRules.wind_mph.moderate_min;
export const WIND_HIGH_MIN_MPH = sharedRules.wind_mph.high_min;
export const WIND_SEVERE_MIN_MPH = sharedRules.wind_mph.severe_min;
export const WIND_NO_TRAVEL_MIN_MPH = sharedRules.wind_mph.no_travel_min;

export const RAIN_MODERATE_MIN_IN_HR = sharedRules.rain_in_hr.moderate_min;
export const RAIN_HIGH_MIN_IN_HR = sharedRules.rain_in_hr.high_min;
export const RAIN_SEVERE_MIN_IN_HR = sharedRules.rain_in_hr.severe_min;
export const RAIN_SEVERE_MAX_IN_HR = sharedRules.rain_in_hr.severe_max;

export const SNOW_MODERATE_MIN_IN_HR = sharedRules.snow_in_hr.moderate_min;
export const SNOW_HIGH_MIN_IN_HR = sharedRules.snow_in_hr.high_min;
export const SNOW_SEVERE_MIN_IN_HR = sharedRules.snow_in_hr.severe_min;
export const SNOW_SEVERE_MAX_IN_HR = sharedRules.snow_in_hr.severe_max;

export const LOAD_RULE_SEVERE_WIND_THRESHOLD_LBS = sharedRules.load_escalation_lbs.severe_wind_over_lbs;
export const LOAD_RULE_HIGH_WIND_THRESHOLD_LBS = sharedRules.load_escalation_lbs.high_wind_over_lbs;

function assertNonNegativeFinite(value: number, name: string): number {
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError(`${name} must be a finite non-negative number.`);
  }
  return value;
}

export function compareRiskLevels(a: RiskLevel, b: RiskLevel): number {
  return RISK_SCORES[a] - RISK_SCORES[b];
}

export function maxRiskLevel(levels: RiskLevel[]): RiskLevel {
  return levels.reduce((highest, current) =>
    RISK_SCORES[current] > RISK_SCORES[highest] ? current : highest,
  );
}

export function classifyBaseWindRisk(windSpeedMph: number): RiskLevel {
  const wind = assertNonNegativeFinite(windSpeedMph, 'wind_speed_mph');
  if (wind >= WIND_NO_TRAVEL_MIN_MPH) return 'no_travel';
  if (wind >= WIND_SEVERE_MIN_MPH) return 'severe';
  if (wind >= WIND_HIGH_MIN_MPH) return 'high';
  if (wind >= WIND_MODERATE_MIN_MPH) return 'moderate';
  return 'low';
}

export function applyLoadWeightRules(
  windSpeedMph: number,
  loadWeightLbs: number,
): {
  baseWindRisk: RiskLevel;
  effectiveWindRisk: RiskLevel;
  loadRuleApplied: LoadRuleTrigger | null;
} {
  const wind = assertNonNegativeFinite(windSpeedMph, 'wind_speed_mph');
  const load = assertNonNegativeFinite(loadWeightLbs, 'load_weight_lbs');
  const baseWindRisk = classifyBaseWindRisk(wind);
  const formattedLoad = new Intl.NumberFormat('en-US').format(Math.round(load));

  if (wind >= WIND_NO_TRAVEL_MIN_MPH) {
    return {
      baseWindRisk,
      effectiveWindRisk: 'no_travel',
      loadRuleApplied: {
        rule_id: 'wind_55_plus_any_load',
        escalated_from: baseWindRisk,
        escalated_to: 'no_travel',
        description: `Wind ${wind.toFixed(1)} mph (>= 55 mph) triggers mandatory No Travel restriction for any load weight.`,
      },
    };
  }

  if (
    wind >= WIND_SEVERE_MIN_MPH &&
    wind < WIND_NO_TRAVEL_MIN_MPH &&
    load > LOAD_RULE_SEVERE_WIND_THRESHOLD_LBS
  ) {
    return {
      baseWindRisk,
      effectiveWindRisk: 'no_travel',
      loadRuleApplied: {
        rule_id: 'wind_45_to_54_load_over_30000',
        escalated_from: baseWindRisk,
        escalated_to: 'no_travel',
        description: `Wind ${wind.toFixed(1)} mph (45–54 mph) with ${formattedLoad} lb load (> 30,000 lb) escalates from Severe to No Travel.`,
      },
    };
  }

  if (
    wind >= WIND_HIGH_MIN_MPH &&
    wind < WIND_SEVERE_MIN_MPH &&
    load > LOAD_RULE_HIGH_WIND_THRESHOLD_LBS
  ) {
    return {
      baseWindRisk,
      effectiveWindRisk: 'severe',
      loadRuleApplied: {
        rule_id: 'wind_35_to_44_load_over_40000',
        escalated_from: baseWindRisk,
        escalated_to: 'severe',
        description: `Wind ${wind.toFixed(1)} mph (35–44 mph) with ${formattedLoad} lb load (> 40,000 lb) escalates from High to Severe.`,
      },
    };
  }

  return {
    baseWindRisk,
    effectiveWindRisk: baseWindRisk,
    loadRuleApplied: null,
  };
}

export function classifyRainRisk(rainInHr: number): RiskLevel {
  const rain = assertNonNegativeFinite(rainInHr, 'rain_in_hr');
  if (rain > RAIN_SEVERE_MAX_IN_HR) return 'no_travel';
  if (rain >= RAIN_SEVERE_MIN_IN_HR) return 'severe';
  if (rain >= RAIN_HIGH_MIN_IN_HR) return 'high';
  if (rain >= RAIN_MODERATE_MIN_IN_HR) return 'moderate';
  return 'low';
}

export function classifySnowRisk(snowInHr: number): RiskLevel {
  const snow = assertNonNegativeFinite(snowInHr, 'snow_in_hr');
  if (snow > SNOW_SEVERE_MAX_IN_HR) return 'no_travel';
  if (snow >= SNOW_SEVERE_MIN_IN_HR) return 'severe';
  if (snow >= SNOW_HIGH_MIN_IN_HR) return 'high';
  if (snow >= SNOW_MODERATE_MIN_IN_HR) return 'moderate';
  return 'low';
}
