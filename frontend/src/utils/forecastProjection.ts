/**
 * Client-side 0–48 hour forecast projection engine.
 *
 * Uses ONLY real hourly forecasts returned by Open-Meteo inside `analysis.corridor_heatmap`.
 * Never fabricates forecast values beyond the provider's available forecast timestamps.
 *
 * Implements the exact Spotter weather thresholds, load-weight escalation rules,
 * segment-distance risk mileage weighting, and deterministic lexicographic route
 * recommendation hierarchy so scrubbing the 0–48h slider updates:
 *   - Checkpoint weather values & risk classifications
 *   - Heatmap intensity along the corridor
 *   - Per-route Severe/High/Average risk summaries
 *   - Overall recommended route & No Travel safety advisories
 */

import sharedRules from '../../../shared/spotter-risk-rules.json';
import type {
  AnalyzedCheckpoint,
  AnalyzedRoute,
  CorridorHeatmapPoint,
  RouteAnalysisResponse,
  RouteDeltaVsRecommended,
  SafetyStatus,
} from '../types/analysis';
import type { RiskLevel } from '../types/api';
import type { CheckpointRiskAssessment, LoadRuleTrigger } from '../types/risk';
import type { WeatherStatus } from '../types/weather';

export type ForecastSliderMode = 'shifted_eta' | 'corridor_snapshot';

export interface HourlyCorridorPeak {
  hourOffset: number;
  timestamp: string;
  peakRiskScore: number;
  peakRiskLevel: RiskLevel | null;
  maxWindMph: number;
  maxPrecipInHr: number;
}

export interface DepartureWindowSummary {
  hourOffset: number;
  departureIso: string;
  recommendedRouteId: string | null;
  recommendedRouteSummary: string;
  allRoutesUnsafe: boolean;
  safetyStatus: SafetyStatus;
  noTravelMiles: number;
  severeMiles: number;
  highMiles: number;
  averageRiskScore: number | null;
  durationSeconds: number;
}

export interface DepartureWindowAnalysis {
  evaluatedHorizonHours: number;
  currentWindow: DepartureWindowSummary;
  optimalWindow: DepartureWindowSummary;
  isCurrentOptimal: boolean;
  hasMeaningfulImprovement: boolean;
  improvementSummary: string;
  hourlyWindows: DepartureWindowSummary[];
  topWindows: DepartureWindowSummary[];
}

const RISK_SCORES: Record<RiskLevel, number> = {
  low: sharedRules.risk_scores.low,
  moderate: sharedRules.risk_scores.moderate,
  high: sharedRules.risk_scores.high,
  severe: sharedRules.risk_scores.severe,
  no_travel: sharedRules.risk_scores.no_travel,
};

const RISK_LABELS: Record<RiskLevel, string> = {
  low: 'Low',
  moderate: 'Moderate',
  high: 'High',
  severe: 'Severe',
  no_travel: 'No Travel',
};

const MAX_TIMESTAMP_MATCH_MS = 60 * 60 * 1000; // +/- 1 hour nearest forecast slot

function roundTo(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function classifyWindBase(mph: number): RiskLevel {
  if (mph < sharedRules.wind_mph.moderate_min) return 'low';
  if (mph < sharedRules.wind_mph.high_min) return 'moderate';
  if (mph < sharedRules.wind_mph.severe_min) return 'high';
  if (mph < sharedRules.wind_mph.no_travel_min) return 'severe';
  return 'no_travel';
}

function classifyRain(inHr: number): RiskLevel {
  if (inHr < sharedRules.rain_in_hr.moderate_min) return 'low';
  if (inHr < sharedRules.rain_in_hr.high_min) return 'moderate';
  if (inHr < sharedRules.rain_in_hr.severe_min) return 'high';
  if (inHr <= sharedRules.rain_in_hr.severe_max) return 'severe';
  return 'no_travel';
}

function classifySnow(inHr: number): RiskLevel {
  if (inHr < sharedRules.snow_in_hr.moderate_min) return 'low';
  if (inHr < sharedRules.snow_in_hr.high_min) return 'moderate';
  if (inHr < sharedRules.snow_in_hr.severe_min) return 'high';
  if (inHr <= sharedRules.snow_in_hr.severe_max) return 'severe';
  return 'no_travel';
}

function evaluateLoadWind(
  mph: number,
  loadWeightLbs: number,
): {
  baseWindRisk: RiskLevel;
  windRisk: RiskLevel;
  loadRuleApplied: LoadRuleTrigger | null;
} {
  const baseWindRisk = classifyWindBase(mph);
  if (mph >= sharedRules.wind_mph.no_travel_min) {
    return {
      baseWindRisk,
      windRisk: 'no_travel',
      loadRuleApplied: {
        rule_id: 'wind_55_plus_any_load',
        escalated_from: 'no_travel',
        escalated_to: 'no_travel',
        description: `Wind ${mph.toFixed(1)} mph reaches ≥55 mph No Travel threshold for any load.`,
      },
    };
  }
  if (
    mph >= sharedRules.wind_mph.severe_min &&
    loadWeightLbs > sharedRules.load_escalation_lbs.severe_wind_over_lbs
  ) {
    return {
      baseWindRisk,
      windRisk: 'no_travel',
      loadRuleApplied: {
        rule_id: 'wind_45_to_54_load_over_30000',
        escalated_from: 'severe',
        escalated_to: 'no_travel',
        description: `Wind ${mph.toFixed(1)} mph with ${Math.round(loadWeightLbs).toLocaleString()} lb load (>30,000 lb) escalates to No Travel.`,
      },
    };
  }
  if (
    mph >= sharedRules.wind_mph.high_min &&
    loadWeightLbs > sharedRules.load_escalation_lbs.high_wind_over_lbs
  ) {
    return {
      baseWindRisk,
      windRisk: 'severe',
      loadRuleApplied: {
        rule_id: 'wind_35_to_44_load_over_40000',
        escalated_from: 'high',
        escalated_to: 'severe',
        description: `Wind ${mph.toFixed(1)} mph with ${Math.round(loadWeightLbs).toLocaleString()} lb load (>40,000 lb) escalates from High to Severe.`,
      },
    };
  }
  return {
    baseWindRisk,
    windRisk: baseWindRisk,
    loadRuleApplied: null,
  };
}

export function evaluateCheckpointWeather(
  windMph: number | null,
  rainInHr: number | null,
  snowInHr: number | null,
  loadWeightLbs: number,
): CheckpointRiskAssessment {
  let baseWindRisk: RiskLevel | null = null;
  let windRisk: RiskLevel | null = null;
  let loadRuleApplied: LoadRuleTrigger | null = null;
  let rainRisk: RiskLevel | null = null;
  let snowRisk: RiskLevel | null = null;

  if (windMph !== null) {
    const res = evaluateLoadWind(windMph, loadWeightLbs);
    baseWindRisk = res.baseWindRisk;
    windRisk = res.windRisk;
    loadRuleApplied = res.loadRuleApplied;
  }
  if (rainInHr !== null) rainRisk = classifyRain(rainInHr);
  if (snowInHr !== null) snowRisk = classifySnow(snowInHr);

  const factors: Array<{ name: 'wind' | 'rain' | 'snow'; level: RiskLevel }> = [];
  if (windRisk !== null) factors.push({ name: 'wind', level: windRisk });
  if (rainRisk !== null) factors.push({ name: 'rain', level: rainRisk });
  if (snowRisk !== null) factors.push({ name: 'snow', level: snowRisk });

  if (factors.length === 0) {
    return {
      risk_status: 'unavailable',
      base_wind_risk: null,
      wind_risk: null,
      rain_risk: null,
      snow_risk: null,
      overall_risk: null,
      overall_risk_label: 'Unavailable',
      risk_score: null,
      is_no_travel: false,
      load_rule_applied: null,
      primary_factors: [],
      reason: 'Forecast readings are outside the available 0–48 hour forecast horizon.',
      no_travel_reasons: [],
    };
  }

  let overallRisk: RiskLevel = factors[0].level;
  for (const f of factors) {
    if (RISK_SCORES[f.level] > RISK_SCORES[overallRisk]) {
      overallRisk = f.level;
    }
  }

  const primaryFactors = factors.filter((f) => f.level === overallRisk).map((f) => f.name);
  const isNoTravel = overallRisk === 'no_travel';

  const noTravelReasons: string[] = [];
  if (windRisk === 'no_travel' && windMph !== null) {
    noTravelReasons.push(
      loadRuleApplied
        ? loadRuleApplied.description
        : `Wind ${windMph.toFixed(1)} mph reaches No Travel threshold.`,
    );
  }
  if (rainRisk === 'no_travel' && rainInHr !== null) {
    noTravelReasons.push(
      `Rainfall ${rainInHr.toFixed(2)} in/hr exceeds 1.00 in/hr No Travel limit.`,
    );
  }
  if (snowRisk === 'no_travel' && snowInHr !== null) {
    noTravelReasons.push(
      `Snowfall ${snowInHr.toFixed(2)} in/hr exceeds 3.00 in/hr No Travel limit.`,
    );
  }

  let reason: string;
  if (overallRisk === 'low') {
    const parts: string[] = [];
    if (windMph !== null) parts.push(`Wind ${windMph.toFixed(1)} mph`);
    if (rainInHr !== null) parts.push(`Rain ${rainInHr.toFixed(2)} in/hr`);
    if (snowInHr !== null) parts.push(`Snow ${snowInHr.toFixed(2)} in/hr`);
    reason = `All conditions within Low risk thresholds (${parts.join(', ')}).`;
  } else {
    const parts: string[] = [];
    if (primaryFactors.includes('wind') && windMph !== null && windRisk !== null) {
      parts.push(
        loadRuleApplied
          ? loadRuleApplied.description
          : `Wind ${windMph.toFixed(1)} mph classified as ${RISK_LABELS[windRisk]}.`,
      );
    }
    if (primaryFactors.includes('rain') && rainInHr !== null && rainRisk !== null) {
      parts.push(`Rain ${rainInHr.toFixed(2)} in/hr classified as ${RISK_LABELS[rainRisk]}.`);
    }
    if (primaryFactors.includes('snow') && snowInHr !== null && snowRisk !== null) {
      parts.push(`Snow ${snowInHr.toFixed(2)} in/hr classified as ${RISK_LABELS[snowRisk]}.`);
    }
    reason = parts.join(' ');
  }

  return {
    risk_status: 'evaluated',
    base_wind_risk: baseWindRisk,
    wind_risk: windRisk,
    rain_risk: rainRisk,
    snow_risk: snowRisk,
    overall_risk: overallRisk,
    overall_risk_label: RISK_LABELS[overallRisk],
    risk_score: RISK_SCORES[overallRisk],
    is_no_travel: isNoTravel,
    load_rule_applied: loadRuleApplied,
    primary_factors: primaryFactors,
    reason,
    no_travel_reasons: noTravelReasons,
  };
}

function buildCoordKey(lat: number, lng: number): string {
  return `${lat.toFixed(3)}:${lng.toFixed(3)}`;
}

function findHeatmapPoint(
  pointByKey: Map<string, CorridorHeatmapPoint>,
  allPoints: CorridorHeatmapPoint[],
  lat: number,
  lng: number,
): CorridorHeatmapPoint | null {
  const exact = pointByKey.get(buildCoordKey(lat, lng));
  if (exact) return exact;

  // Small fallback tolerance (~0.01 deg) for floating-point rounding differences
  let best: CorridorHeatmapPoint | null = null;
  let bestDistSq = 0.0001;
  for (const pt of allPoints) {
    const dLat = pt.latitude - lat;
    const dLng = pt.longitude - lng;
    const distSq = dLat * dLat + dLng * dLng;
    if (distSq < bestDistSq) {
      bestDistSq = distSq;
      best = pt;
    }
  }
  return best;
}

function formatDurationDiff(deltaSeconds: number): string {
  const absMins = Math.round(Math.abs(deltaSeconds) / 60);
  if (absMins === 0) return 'same travel time';
  const direction = deltaSeconds > 0 ? 'longer' : 'faster';
  if (absMins >= 60) {
    const hours = Math.floor(absMins / 60);
    const mins = absMins % 60;
    return mins > 0 ? `${hours}h ${mins}m ${direction}` : `${hours}h ${direction}`;
  }
  return `${absMins} min ${direction}`;
}

/**
 * Computes an hourly peak-risk strip across all corridor points for the 0–48h timeline bar.
 */
export function computeHourlyCorridorPeaks(
  analysis: RouteAnalysisResponse,
): HourlyCorridorPeak[] {
  const { timestamps, points } = analysis.corridor_heatmap;
  return timestamps.map((timestamp, hourOffset) => {
    let peakScore = 0;
    let peakLevel: RiskLevel | null = null;
    let maxWind = 0;
    let maxPrecip = 0;

    for (const pt of points) {
      const slot = pt.hourly[hourOffset];
      if (!slot) continue;
      if (slot.risk_score !== null && slot.risk_score > peakScore) {
        peakScore = slot.risk_score;
        peakLevel = slot.overall_risk;
      }
      if (slot.wind_speed_mph !== null && slot.wind_speed_mph > maxWind) {
        maxWind = slot.wind_speed_mph;
      }
      const precip = (slot.rain_in_hr ?? 0) + (slot.snow_in_hr ?? 0);
      if (precip > maxPrecip) {
        maxPrecip = precip;
      }
    }

    return {
      hourOffset,
      timestamp,
      peakRiskScore: peakScore,
      peakRiskLevel: peakLevel,
      maxWindMph: roundTo(maxWind, 1),
      maxPrecipInHr: roundTo(maxPrecip, 2),
    };
  });
}

/**
 * Re-evaluates corridor heatmap cells using an override load weight so both the
 * Canvas spatial heatmap and 0–48h peak-risk strip immediately reflect What-If weight changes.
 */
export function applyLoadWeightToHeatmapPoints(
  points: CorridorHeatmapPoint[],
  loadWeightLbs: number,
): CorridorHeatmapPoint[] {
  return points.map((pt) => ({
    ...pt,
    hourly: pt.hourly.map((slot) => {
      const evaluated = evaluateCheckpointWeather(
        slot.wind_speed_mph,
        slot.rain_in_hr,
        slot.snow_in_hr,
        loadWeightLbs,
      );
      return {
        ...slot,
        risk_score: evaluated.risk_score,
        overall_risk: evaluated.overall_risk,
      };
    }),
  }));
}

/**
 * Projects a RouteAnalysisResponse to a given forecast hour offset (0..maxHour)
 * and optional simulated load weight override in either:
 *   - 'shifted_eta': shifts departure by +hourOffset hours and matches each checkpoint's
 *     resulting ETA against real Open-Meteo hourly slots (marking slots outside the 48h
 *     horizon as unavailable—never fabricating values).
 *   - 'corridor_snapshot': evaluates every checkpoint across all routes simultaneously at
 *     the exact forecast timestamp `timestamps[hourOffset]`.
 */
export function projectAnalysisToForecastHour(
  analysis: RouteAnalysisResponse,
  hourOffset: number,
  mode: ForecastSliderMode,
  loadWeightOverrideLbs?: number,
): RouteAnalysisResponse {
  const timestamps = analysis.corridor_heatmap.timestamps;
  const effectiveLoadWeight =
    typeof loadWeightOverrideLbs === 'number' && Number.isFinite(loadWeightOverrideLbs)
      ? Math.max(0, Math.min(120_000, loadWeightOverrideLbs))
      : analysis.trip_parameters.load_weight_lbs;
  const hasWeightOverride =
    Math.abs(effectiveLoadWeight - analysis.trip_parameters.load_weight_lbs) >= 0.5;

  if (timestamps.length === 0 && !hasWeightOverride) {
    return analysis;
  }

  const clampedHour =
    timestamps.length > 0 ? Math.max(0, Math.min(hourOffset, timestamps.length - 1)) : 0;
  if (mode === 'shifted_eta' && clampedHour === 0 && !hasWeightOverride) {
    return analysis;
  }

  const timestampMs = timestamps.map((ts) => Date.parse(ts));
  const rawPoints = analysis.corridor_heatmap.points;
  const points = hasWeightOverride
    ? applyLoadWeightToHeatmapPoints(rawPoints, effectiveLoadWeight)
    : rawPoints;
  const pointByKey = new Map<string, CorridorHeatmapPoint>();
  for (const pt of points) {
    pointByKey.set(buildCoordKey(pt.latitude, pt.longitude), pt);
  }

  const loadWeightLbs = effectiveLoadWeight;
  const baseDepartureMs = Date.parse(analysis.trip_parameters.departure_time);
  const shiftedDepartureIso =
    mode === 'shifted_eta'
      ? clampedHour === 0
        ? analysis.trip_parameters.departure_time
        : !Number.isNaN(baseDepartureMs)
          ? new Date(baseDepartureMs + clampedHour * 3600 * 1000).toISOString()
          : timestamps[clampedHour] ?? analysis.trip_parameters.departure_time
      : timestamps[clampedHour] ?? analysis.trip_parameters.departure_time;

  const projectedRoutesRaw = analysis.routes.map((route) => {
    const milesByRisk: Record<RiskLevel, number> = {
      low: 0,
      moderate: 0,
      high: 0,
      severe: 0,
      no_travel: 0,
    };
    const countsByRisk: Record<RiskLevel, number> = {
      low: 0,
      moderate: 0,
      high: 0,
      severe: 0,
      no_travel: 0,
    };

    let weightedScoreSum = 0;
    let weightedMilesSum = 0;
    let simpleScoreSum = 0;
    let evaluatedCount = 0;
    let availableCount = 0;
    let missingCount = 0;
    let riskyCount = 0;
    let noTravelCount = 0;
    let highestRisk: RiskLevel | null = null;

    const updatedCheckpoints: AnalyzedCheckpoint[] = route.checkpoints.map((cp) => {
      const heatmapPt = findHeatmapPoint(pointByKey, points, cp.latitude, cp.longitude);

      let targetEtaIso: string;
      let matchedSlotIdx = -1;

      if (mode === 'corridor_snapshot') {
        targetEtaIso = timestamps[clampedHour];
        matchedSlotIdx = clampedHour;
      } else {
        const origEtaMs = Date.parse(cp.estimated_arrival_time);
        const shiftedMs = !Number.isNaN(origEtaMs)
          ? origEtaMs + clampedHour * 3600 * 1000
          : timestampMs[clampedHour];
        targetEtaIso = new Date(shiftedMs).toISOString();

        // Find nearest real forecast timestamp within +/- 1 hour (strictly no extrapolation)
        let bestDiff = Number.POSITIVE_INFINITY;
        for (let i = 0; i < timestampMs.length; i += 1) {
          const tsMs = timestampMs[i];
          if (Number.isNaN(tsMs)) continue;
          const diff = Math.abs(tsMs - shiftedMs);
          if (diff < bestDiff) {
            bestDiff = diff;
            matchedSlotIdx = i;
          }
        }
        if (bestDiff > MAX_TIMESTAMP_MATCH_MS) {
          matchedSlotIdx = -1;
        }
      }

      const slot =
        heatmapPt && matchedSlotIdx >= 0 && matchedSlotIdx < heatmapPt.hourly.length
          ? heatmapPt.hourly[matchedSlotIdx]
          : null;

      let weatherStatus: WeatherStatus;
      let weatherNotice: string | null = null;
      let updatedWeather: AnalyzedCheckpoint['weather'] = null;
      let withinHorizon = matchedSlotIdx >= 0;

      // At +0h shifted_eta with a load-weight override, preserve exact original backend checkpoint weather
      if (mode === 'shifted_eta' && clampedHour === 0) {
        targetEtaIso = cp.estimated_arrival_time;
        withinHorizon = cp.within_48h_horizon;
        weatherStatus = cp.weather_status;
        weatherNotice = cp.weather_notice;
        updatedWeather = cp.weather;
        if (weatherStatus === 'available') {
          availableCount += 1;
        } else {
          missingCount += 1;
        }
      } else if (!slot) {
        weatherStatus = 'out_of_forecast_range';
        weatherNotice =
          'Shifted arrival time exceeds the available 0–48 hour provider forecast horizon.';
        missingCount += 1;
      } else if (
        slot.wind_speed_mph === null &&
        slot.rain_in_hr === null &&
        slot.snow_in_hr === null &&
        slot.temperature_f === null
      ) {
        weatherStatus = 'missing_data';
        weatherNotice = 'Forecast slot had null readings from the weather provider.';
        missingCount += 1;
      } else {
        weatherStatus = 'available';
        availableCount += 1;
        updatedWeather = {
          forecast_timestamp: timestamps[matchedSlotIdx],
          wind_speed_mph: slot.wind_speed_mph,
          wind_gusts_mph: slot.wind_gusts_mph ?? null,
          rain_in_hr: slot.rain_in_hr,
          snow_in_hr: slot.snow_in_hr,
          temperature_f: slot.temperature_f,
          weather_code: cp.weather?.weather_code ?? null,
        };
      }

      const risk = evaluateCheckpointWeather(
        updatedWeather?.wind_speed_mph ?? null,
        updatedWeather?.rain_in_hr ?? null,
        updatedWeather?.snow_in_hr ?? null,
        loadWeightLbs,
      );

      if (risk.overall_risk !== null && risk.risk_score !== null) {
        evaluatedCount += 1;
        const segMiles = Math.max(0, cp.segment_miles);
        countsByRisk[risk.overall_risk] += 1;
        milesByRisk[risk.overall_risk] += segMiles;
        simpleScoreSum += risk.risk_score;
        if (segMiles > 0) {
          weightedScoreSum += risk.risk_score * segMiles;
          weightedMilesSum += segMiles;
        }
        if (
          risk.overall_risk === 'high' ||
          risk.overall_risk === 'severe' ||
          risk.overall_risk === 'no_travel'
        ) {
          riskyCount += 1;
        }
        if (risk.overall_risk === 'no_travel' || risk.is_no_travel) {
          noTravelCount += 1;
        }
        if (highestRisk === null || RISK_SCORES[risk.overall_risk] > RISK_SCORES[highestRisk]) {
          highestRisk = risk.overall_risk;
        }
      }

      return {
        ...cp,
        estimated_arrival_time: targetEtaIso,
        within_48h_horizon: withinHorizon,
        weather_status: weatherStatus,
        weather_notice: weatherNotice,
        weather: updatedWeather,
        risk,
      };
    });

    const avgScore =
      weightedMilesSum > 0
        ? roundTo(weightedScoreSum / weightedMilesSum, 3)
        : evaluatedCount > 0
          ? roundTo(simpleScoreSum / evaluatedCount, 3)
          : null;

    const roundedMiles: Record<RiskLevel, number> = {
      low: roundTo(milesByRisk.low, 2),
      moderate: roundTo(milesByRisk.moderate, 2),
      high: roundTo(milesByRisk.high, 2),
      severe: roundTo(milesByRisk.severe, 2),
      no_travel: roundTo(milesByRisk.no_travel, 2),
    };

    const hasNoTravel = noTravelCount > 0 || roundedMiles.no_travel > 0;
    let safetyStatus: SafetyStatus;
    if (hasNoTravel) {
      safetyStatus = 'unsafe_no_travel';
    } else if (countsByRisk.severe > 0 || roundedMiles.severe > 0) {
      safetyStatus = 'high_caution';
    } else if (countsByRisk.high > 0 || roundedMiles.high > 0) {
      safetyStatus = 'moderate_caution';
    } else {
      safetyStatus = 'safe';
    }

    return {
      ...route,
      available_weather_count: availableCount,
      missing_weather_count: missingCount,
      is_safe_to_travel: !hasNoTravel,
      safety_status: safetyStatus,
      checkpoints: updatedCheckpoints,
      risk_summary: {
        has_no_travel: hasNoTravel,
        safety_status: safetyStatus,
        highest_risk: highestRisk,
        average_risk_score: avgScore,
        risky_checkpoint_count: riskyCount,
        no_travel_checkpoint_count: noTravelCount,
        low_risk_miles: roundedMiles.low,
        moderate_risk_miles: roundedMiles.moderate,
        high_risk_miles: roundedMiles.high,
        severe_risk_miles: roundedMiles.severe,
        no_travel_miles: roundedMiles.no_travel,
        counts_by_risk: countsByRisk,
        miles_by_risk: roundedMiles,
      },
    };
  });

  // Deterministic lexicographic sort (identical to RouteComparisonService)
  const sortKey = (r: (typeof projectedRoutesRaw)[number]): number[] => [
    r.risk_summary.has_no_travel ? 1 : 0,
    roundTo(r.risk_summary.no_travel_miles, 2),
    roundTo(r.risk_summary.severe_risk_miles, 2),
    roundTo(r.risk_summary.high_risk_miles, 2),
    roundTo(r.risk_summary.average_risk_score ?? 5.5, 4),
    roundTo(r.duration_seconds, 1),
  ];

  const ordered = [...projectedRoutesRaw].sort((a, b) => {
    const ka = sortKey(a);
    const kb = sortKey(b);
    for (let i = 0; i < ka.length; i += 1) {
      if (ka[i] !== kb[i]) return ka[i] - kb[i];
    }
    return 0;
  });

  const allUnsafe = ordered.length > 0 && ordered.every((r) => r.risk_summary.has_no_travel);
  const baseline = ordered[0];

  let safetyAdvisory: string | null = null;
  let decidingFactor = 'single_route';
  let recommendationReason = '';

  if (ordered.length === 0) {
    decidingFactor = 'none';
    recommendationReason = 'No routes available to compare.';
  } else if (allUnsafe) {
    safetyAdvisory =
      'No safe route available for this forecast window: all routes encounter No Travel weather conditions. Try another departure hour on the forecast slider.';
    decidingFactor = 'all_routes_no_travel';
    recommendationReason = `No safe route is available at this forecast window. All ${ordered.length} routes contain No Travel conditions; ${baseline.summary} has the least No Travel exposure (${baseline.risk_summary.no_travel_miles.toFixed(1)} mi).`;
  } else if (ordered.length === 1) {
    recommendationReason = `${baseline.summary} is the only drivable route available and is safe to travel (${baseline.risk_summary.severe_risk_miles.toFixed(1)} Severe mi, ${baseline.risk_summary.high_risk_miles.toFixed(1)} High mi).`;
  } else {
    const runnerUp = ordered[1];
    if (!baseline.risk_summary.has_no_travel && runnerUp.risk_summary.has_no_travel) {
      decidingFactor = 'no_travel_safety_gate';
      recommendationReason = `Recommended ${baseline.summary} because it is safe to travel while ${runnerUp.summary} contains ${runnerUp.risk_summary.no_travel_miles.toFixed(1)} mi of No Travel conditions.`;
    } else if (
      roundTo(baseline.risk_summary.severe_risk_miles, 2) <
      roundTo(runnerUp.risk_summary.severe_risk_miles, 2)
    ) {
      decidingFactor = 'severe_miles';
      const saved =
        runnerUp.risk_summary.severe_risk_miles - baseline.risk_summary.severe_risk_miles;
      recommendationReason = `Recommended ${baseline.summary} for ${saved.toFixed(1)} fewer Severe-risk miles (${baseline.risk_summary.severe_risk_miles.toFixed(1)} mi vs ${runnerUp.risk_summary.severe_risk_miles.toFixed(1)} mi on ${runnerUp.summary}).`;
    } else if (
      roundTo(baseline.risk_summary.high_risk_miles, 2) <
      roundTo(runnerUp.risk_summary.high_risk_miles, 2)
    ) {
      decidingFactor = 'high_miles';
      const saved = runnerUp.risk_summary.high_risk_miles - baseline.risk_summary.high_risk_miles;
      recommendationReason = `Tied on Severe-risk miles (${baseline.risk_summary.severe_risk_miles.toFixed(1)} mi); recommended ${baseline.summary} for ${saved.toFixed(1)} fewer High-risk miles.`;
    } else if (
      roundTo(baseline.risk_summary.average_risk_score ?? 5.5, 4) <
      roundTo(runnerUp.risk_summary.average_risk_score ?? 5.5, 4)
    ) {
      decidingFactor = 'average_risk';
      recommendationReason = `Tied on Severe and High-risk miles; recommended ${baseline.summary} for lower distance-weighted average risk (${(baseline.risk_summary.average_risk_score ?? 0).toFixed(2)} vs ${(runnerUp.risk_summary.average_risk_score ?? 0).toFixed(2)}).`;
    } else {
      decidingFactor = 'travel_time';
      const savedMin = Math.max(0, (runnerUp.duration_seconds - baseline.duration_seconds) / 60);
      recommendationReason = `Equal weather risk profile across top routes; recommended ${baseline.summary} for ${savedMin.toFixed(0)} min shorter travel time.`;
    }
  }

  const rankedRoutes: AnalyzedRoute[] = ordered.map((route, idx) => {
    const rank = idx + 1;
    const isRecommended = rank === 1 && !allUnsafe;
    const isBaseline = idx === 0;

    const noTravelDelta = route.risk_summary.no_travel_miles - baseline.risk_summary.no_travel_miles;
    const severeDelta =
      route.risk_summary.severe_risk_miles - baseline.risk_summary.severe_risk_miles;
    const highDelta = route.risk_summary.high_risk_miles - baseline.risk_summary.high_risk_miles;
    const avgDelta =
      route.risk_summary.average_risk_score !== null &&
      baseline.risk_summary.average_risk_score !== null
        ? route.risk_summary.average_risk_score - baseline.risk_summary.average_risk_score
        : null;
    const durDeltaSec = route.duration_seconds - baseline.duration_seconds;
    const distDelta = route.distance_miles - baseline.distance_miles;
    const riskyDelta =
      route.risk_summary.risky_checkpoint_count - baseline.risk_summary.risky_checkpoint_count;

    let deltaSummary: string;
    if (isBaseline) {
      deltaSummary = route.risk_summary.has_no_travel
        ? 'Baseline least-exposed route (all routes unsafe).'
        : 'Recommended optimal route.';
    } else {
      const diffs: string[] = [];
      if (route.risk_summary.has_no_travel && !baseline.risk_summary.has_no_travel) {
        diffs.push(`+${route.risk_summary.no_travel_miles.toFixed(1)} No Travel mi (unsafe)`);
      } else if (roundTo(noTravelDelta, 2) > 0) {
        diffs.push(`+${noTravelDelta.toFixed(1)} more No Travel mi`);
      }
      if (roundTo(severeDelta, 2) > 0) diffs.push(`+${severeDelta.toFixed(1)} more Severe mi`);
      if (roundTo(highDelta, 2) > 0) diffs.push(`+${highDelta.toFixed(1)} more High-risk mi`);
      if (diffs.length === 0 && avgDelta !== null && roundTo(avgDelta, 3) > 0) {
        diffs.push(`+${avgDelta.toFixed(2)} higher avg risk`);
      }
      const timeStr = formatDurationDiff(durDeltaSec);
      if (diffs.length > 0) {
        if (durDeltaSec < -60) deltaSummary = `${timeStr}, but carries ${diffs.join(', ')}.`;
        else if (durDeltaSec > 60) deltaSummary = `${timeStr} and carries ${diffs.join(', ')}.`;
        else deltaSummary = `Carries ${diffs.join(', ')}.`;
      } else {
        deltaSummary = `Similar weather risk, ${timeStr}.`;
      }
    }

    const delta: RouteDeltaVsRecommended = {
      baseline_route_id: baseline.route_id,
      is_baseline: isBaseline,
      no_travel_miles_delta: roundTo(noTravelDelta, 2),
      severe_miles_delta: roundTo(severeDelta, 2),
      high_miles_delta: roundTo(highDelta, 2),
      average_risk_delta: avgDelta !== null ? roundTo(avgDelta, 3) : null,
      duration_seconds_delta: roundTo(durDeltaSec, 1),
      duration_minutes_delta: roundTo(durDeltaSec / 60, 1),
      distance_miles_delta: roundTo(distDelta, 2),
      risky_checkpoints_delta: riskyDelta,
      summary: deltaSummary,
    };

    const comparisonNote = route.risk_summary.has_no_travel
      ? `Unsafe (No Travel): ${route.risk_summary.no_travel_checkpoint_count} No Travel ${route.risk_summary.no_travel_checkpoint_count === 1 ? 'checkpoint' : 'checkpoints'} covering ${route.risk_summary.no_travel_miles.toFixed(1)} mi.`
      : isRecommended
        ? recommendationReason
        : deltaSummary;

    return {
      ...route,
      rank,
      is_recommended: isRecommended,
      comparison_note: comparisonNote,
      comparison_vs_recommended: delta,
    };
  });

  return {
    ...analysis,
    trip_parameters: {
      ...analysis.trip_parameters,
      departure_time: shiftedDepartureIso,
      load_weight_lbs: loadWeightLbs,
    },
    recommendation: {
      ...analysis.recommendation,
      recommended_route_id: allUnsafe || !baseline ? null : baseline.route_id,
      all_routes_unsafe: allUnsafe,
      deciding_factor: decidingFactor,
      recommendation_reason: recommendationReason,
      safety_advisory: safetyAdvisory,
    },
    routes: rankedRoutes,
    corridor_heatmap: hasWeightOverride
      ? {
          ...analysis.corridor_heatmap,
          points,
        }
      : analysis.corridor_heatmap,
  };
}

function summarizeProjectedWindow(
  projected: RouteAnalysisResponse,
  hourOffset: number,
): DepartureWindowSummary {
  const bestRoute = projected.routes[0];
  return {
    hourOffset,
    departureIso: projected.trip_parameters.departure_time,
    recommendedRouteId: projected.recommendation.recommended_route_id,
    recommendedRouteSummary: bestRoute?.summary ?? 'No route',
    allRoutesUnsafe: projected.recommendation.all_routes_unsafe,
    safetyStatus: bestRoute?.safety_status ?? 'unsafe_no_travel',
    noTravelMiles: roundTo(bestRoute?.risk_summary.no_travel_miles ?? 0, 1),
    severeMiles: roundTo(bestRoute?.risk_summary.severe_risk_miles ?? 0, 1),
    highMiles: roundTo(bestRoute?.risk_summary.high_risk_miles ?? 0, 1),
    averageRiskScore: bestRoute?.risk_summary.average_risk_score ?? null,
    durationSeconds: bestRoute?.duration_seconds ?? 0,
  };
}

function departureWindowSortKey(w: DepartureWindowSummary): number[] {
  return [
    w.allRoutesUnsafe ? 1 : 0,
    roundTo(w.noTravelMiles, 1),
    roundTo(w.severeMiles, 1),
    roundTo(w.highMiles, 1),
    roundTo(w.averageRiskScore ?? 5.5, 3),
    w.hourOffset,
  ];
}

/**
 * Scans every departure offset within the real 0–48h forecast horizon where full route
 * checkpoint weather coverage is preserved (never recommending incomplete out-of-horizon
 * windows), and identifies the safest departure window using Spotter's exact priority rules.
 */
export function analyzeDepartureWindows(
  analysis: RouteAnalysisResponse,
  loadWeightOverrideLbs?: number,
): DepartureWindowAnalysis | null {
  const timestamps = analysis.corridor_heatmap.timestamps;
  if (timestamps.length === 0 || analysis.routes.length === 0) {
    return null;
  }

  const effectiveWeight =
    typeof loadWeightOverrideLbs === 'number' && Number.isFinite(loadWeightOverrideLbs)
      ? loadWeightOverrideLbs
      : analysis.trip_parameters.load_weight_lbs;

  const baseProjected = projectAnalysisToForecastHour(
    analysis,
    0,
    'shifted_eta',
    effectiveWeight,
  );
  const currentWindow = summarizeProjectedWindow(baseProjected, 0);

  // Baseline missing-weather count per route so we only recommend windows with full coverage
  const baselineMissingMax = Math.max(
    ...baseProjected.routes.map((r) => r.missing_weather_count),
  );

  // Pre-compute weight-adjusted analysis once so scanning 0..48h is near-instant (< 5 ms)
  const weightAdjustedBase: RouteAnalysisResponse =
    Math.abs(effectiveWeight - analysis.trip_parameters.load_weight_lbs) >= 0.5
      ? {
          ...analysis,
          trip_parameters: {
            ...analysis.trip_parameters,
            load_weight_lbs: effectiveWeight,
          },
          corridor_heatmap: {
            ...analysis.corridor_heatmap,
            points: applyLoadWeightToHeatmapPoints(
              analysis.corridor_heatmap.points,
              effectiveWeight,
            ),
          },
        }
      : analysis;

  const hourlyWindows: DepartureWindowSummary[] = [currentWindow];

  for (let h = 1; h < timestamps.length; h += 1) {
    const projected = projectAnalysisToForecastHour(weightAdjustedBase, h, 'shifted_eta');
    const maxMissing = Math.max(...projected.routes.map((r) => r.missing_weather_count));
    // Stop scanning once shifted arrival ETAs spill past the real 48h provider horizon
    if (maxMissing > baselineMissingMax) {
      break;
    }
    hourlyWindows.push(summarizeProjectedWindow(projected, h));
  }

  const ranked = [...hourlyWindows].sort((a, b) => {
    const ka = departureWindowSortKey(a);
    const kb = departureWindowSortKey(b);
    for (let i = 0; i < ka.length; i += 1) {
      if (ka[i] !== kb[i]) return ka[i] - kb[i];
    }
    return 0;
  });

  const optimalWindow = ranked[0] ?? currentWindow;
  const noTravelSaved = roundTo(currentWindow.noTravelMiles - optimalWindow.noTravelMiles, 1);
  const severeSaved = roundTo(currentWindow.severeMiles - optimalWindow.severeMiles, 1);
  const highSaved = roundTo(currentWindow.highMiles - optimalWindow.highMiles, 1);
  const avgSaved =
    currentWindow.averageRiskScore !== null && optimalWindow.averageRiskScore !== null
      ? roundTo(currentWindow.averageRiskScore - optimalWindow.averageRiskScore, 2)
      : 0;

  const unlocksSafeCorridor = currentWindow.allRoutesUnsafe && !optimalWindow.allRoutesUnsafe;
  const hasMeaningfulImprovement =
    optimalWindow.hourOffset > 0 &&
    (unlocksSafeCorridor ||
      noTravelSaved >= 0.5 ||
      severeSaved >= 0.5 ||
      highSaved >= 0.5 ||
      avgSaved >= 0.1);

  const isCurrentOptimal = !hasMeaningfulImprovement;

  let improvementSummary: string;
  if (isCurrentOptimal) {
    if (currentWindow.allRoutesUnsafe) {
      improvementSummary = `All ${hourlyWindows.length} full-coverage departure hours encounter No Travel conditions. Hold departure until storms clear.`;
    } else if (
      currentWindow.severeMiles === 0 &&
      currentWindow.highMiles === 0
    ) {
      improvementSummary = `Planned departure (+0h) is already optimal with zero Severe or High-risk miles across the ${hourlyWindows.length - 1}h forecast window.`;
    } else {
      improvementSummary = `Planned departure (+0h) is the safest full-coverage window across the next ${hourlyWindows.length - 1} hours.`;
    }
  } else {
    const gains: string[] = [];
    if (unlocksSafeCorridor) {
      gains.push('clears all No Travel warnings');
    } else if (noTravelSaved >= 0.5) {
      gains.push(`avoids ${noTravelSaved.toFixed(1)} No Travel mi`);
    }
    if (severeSaved >= 0.5) gains.push(`cuts ${severeSaved.toFixed(1)} Severe mi`);
    if (highSaved >= 0.5) gains.push(`cuts ${highSaved.toFixed(1)} High-risk mi`);
    if (gains.length === 0 && avgSaved >= 0.1) {
      gains.push(`lowers avg risk by ${avgSaved.toFixed(2)}`);
    }
    improvementSummary = `Departing +${optimalWindow.hourOffset}h later ${gains.join(' and ')} via ${optimalWindow.recommendedRouteSummary}.`;
  }

  // Pick up to 4 distinct representative windows (always includes +0h and optimal)
  const topWindows: DepartureWindowSummary[] = [];
  const pushUnique = (w: DepartureWindowSummary) => {
    if (!topWindows.some((x) => x.hourOffset === w.hourOffset)) {
      topWindows.push(w);
    }
  };
  pushUnique(optimalWindow);
  pushUnique(currentWindow);
  for (const candidate of ranked) {
    if (topWindows.length >= 4) break;
    if (topWindows.every((existing) => Math.abs(existing.hourOffset - candidate.hourOffset) >= 3)) {
      pushUnique(candidate);
    }
  }
  topWindows.sort((a, b) => a.hourOffset - b.hourOffset);

  return {
    evaluatedHorizonHours: Math.max(0, hourlyWindows.length - 1),
    currentWindow,
    optimalWindow,
    isCurrentOptimal,
    hasMeaningfulImprovement,
    improvementSummary,
    hourlyWindows,
    topWindows,
  };
}

