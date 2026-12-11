import {
  applyLoadWeightRules,
  BOUNDARY_CONVENTION_NOTE,
  classifyRainRisk,
  classifySnowRisk,
  maxRiskLevel,
} from './rules.ts';
import {
  RISK_LABELS,
  RISK_SCORES,
  type BatchRiskEvaluationResult,
  type CheckpointRiskAssessment,
  type CheckpointRiskInput,
  type LoadRuleTrigger,
  type RiskLevel,
} from './types.ts';

export class WeatherRiskService {
  public readonly boundaryConvention = BOUNDARY_CONVENTION_NOTE;

  public evaluateCheckpoint(input: CheckpointRiskInput): CheckpointRiskAssessment {
    let baseWindRisk: RiskLevel | null = null;
    let windRisk: RiskLevel | null = null;
    let loadRuleApplied: LoadRuleTrigger | null = null;
    let rainRisk: RiskLevel | null = null;
    let snowRisk: RiskLevel | null = null;

    if (input.wind_speed_mph !== null) {
      const evaluated = applyLoadWeightRules(input.wind_speed_mph, input.load_weight_lbs);
      baseWindRisk = evaluated.baseWindRisk;
      windRisk = evaluated.effectiveWindRisk;
      loadRuleApplied = evaluated.loadRuleApplied;
    }

    if (input.rain_in_hr !== null) {
      rainRisk = classifyRainRisk(input.rain_in_hr);
    }

    if (input.snow_in_hr !== null) {
      snowRisk = classifySnowRisk(input.snow_in_hr);
    }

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
        reason: 'Weather forecast readings are unavailable for this checkpoint ETA.',
        no_travel_reasons: [],
      };
    }

    const overallRisk = maxRiskLevel(factors.map((f) => f.level));
    const primaryFactors = factors.filter((f) => f.level === overallRisk).map((f) => f.name);
    const isNoTravel = overallRisk === 'no_travel';

    const noTravelReasons: string[] = [];
    if (windRisk === 'no_travel' && input.wind_speed_mph !== null) {
      noTravelReasons.push(
        loadRuleApplied
          ? loadRuleApplied.description
          : `Wind ${input.wind_speed_mph.toFixed(1)} mph reaches No Travel threshold.`,
      );
    }
    if (rainRisk === 'no_travel' && input.rain_in_hr !== null) {
      noTravelReasons.push(
        `Rainfall ${input.rain_in_hr.toFixed(2)} in/hr exceeds 1.00 in/hr No Travel limit.`,
      );
    }
    if (snowRisk === 'no_travel' && input.snow_in_hr !== null) {
      noTravelReasons.push(
        `Snowfall ${input.snow_in_hr.toFixed(2)} in/hr exceeds 3.00 in/hr No Travel limit.`,
      );
    }

    const reason = this.buildReason({
      input,
      windRisk,
      rainRisk,
      snowRisk,
      overallRisk,
      loadRuleApplied,
      primaryFactors,
    });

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

  public evaluateCheckpoints(
    checkpoints: CheckpointRiskInput[],
    loadWeightLbs: number,
  ): BatchRiskEvaluationResult {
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
    let highestRisk: RiskLevel | null = null;

    const evaluatedList = checkpoints.map((cp, idx) => {
      const assessment = this.evaluateCheckpoint({ ...cp, load_weight_lbs: loadWeightLbs });
      const segMiles = Math.max(0, cp.segment_miles ?? 0);

      if (assessment.overall_risk !== null && assessment.risk_score !== null) {
        evaluatedCount += 1;
        countsByRisk[assessment.overall_risk] += 1;
        milesByRisk[assessment.overall_risk] += segMiles;
        simpleScoreSum += assessment.risk_score;

        if (segMiles > 0) {
          weightedScoreSum += assessment.risk_score * segMiles;
          weightedMilesSum += segMiles;
        }
        if (highestRisk === null || RISK_SCORES[assessment.overall_risk] > RISK_SCORES[highestRisk]) {
          highestRisk = assessment.overall_risk;
        }
      }

      return {
        checkpoint_index: cp.checkpoint_index ?? idx,
        mile_marker: Math.round((cp.mile_marker ?? 0) * 100) / 100,
        segment_miles: Math.round(segMiles * 100) / 100,
        ...assessment,
      };
    });

    const averageRiskScore =
      weightedMilesSum > 0
        ? Math.round((weightedScoreSum / weightedMilesSum) * 1000) / 1000
        : evaluatedCount > 0
          ? Math.round((simpleScoreSum / evaluatedCount) * 1000) / 1000
          : null;

    return {
      boundary_convention: this.boundaryConvention,
      load_weight_lbs: loadWeightLbs,
      checkpoint_count: evaluatedList.length,
      evaluated_count: evaluatedCount,
      has_no_travel: countsByRisk.no_travel > 0,
      highest_risk: highestRisk,
      average_risk_score: averageRiskScore,
      counts_by_risk: countsByRisk,
      miles_by_risk: {
        low: Math.round(milesByRisk.low * 100) / 100,
        moderate: Math.round(milesByRisk.moderate * 100) / 100,
        high: Math.round(milesByRisk.high * 100) / 100,
        severe: Math.round(milesByRisk.severe * 100) / 100,
        no_travel: Math.round(milesByRisk.no_travel * 100) / 100,
      },
      checkpoints: evaluatedList,
    };
  }

  private buildReason(params: {
    input: CheckpointRiskInput;
    windRisk: RiskLevel | null;
    rainRisk: RiskLevel | null;
    snowRisk: RiskLevel | null;
    overallRisk: RiskLevel;
    loadRuleApplied: LoadRuleTrigger | null;
    primaryFactors: Array<'wind' | 'rain' | 'snow'>;
  }): string {
    const { input, windRisk, rainRisk, snowRisk, overallRisk, loadRuleApplied, primaryFactors } =
      params;

    if (overallRisk === 'low') {
      const parts: string[] = [];
      if (input.wind_speed_mph !== null) parts.push(`Wind ${input.wind_speed_mph.toFixed(1)} mph`);
      if (input.rain_in_hr !== null) parts.push(`Rain ${input.rain_in_hr.toFixed(2)} in/hr`);
      if (input.snow_in_hr !== null) parts.push(`Snow ${input.snow_in_hr.toFixed(2)} in/hr`);
      return `All conditions within Low risk thresholds (${parts.join(', ')}).`;
    }

    const parts: string[] = [];
    if (primaryFactors.includes('wind') && input.wind_speed_mph !== null && windRisk !== null) {
      parts.push(
        loadRuleApplied
          ? loadRuleApplied.description
          : `Wind ${input.wind_speed_mph.toFixed(1)} mph classified as ${RISK_LABELS[windRisk]}.`,
      );
    }
    if (primaryFactors.includes('rain') && input.rain_in_hr !== null && rainRisk !== null) {
      parts.push(`Rain ${input.rain_in_hr.toFixed(2)} in/hr classified as ${RISK_LABELS[rainRisk]}.`);
    }
    if (primaryFactors.includes('snow') && input.snow_in_hr !== null && snowRisk !== null) {
      parts.push(`Snow ${input.snow_in_hr.toFixed(2)} in/hr classified as ${RISK_LABELS[snowRisk]}.`);
    }
    return parts.join(' ');
  }
}
