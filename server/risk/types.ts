export type RiskLevel = 'low' | 'moderate' | 'high' | 'severe' | 'no_travel';

export const RISK_SCORES: Record<RiskLevel, number> = {
  low: 1,
  moderate: 2,
  high: 3,
  severe: 4,
  no_travel: 5,
};

export const RISK_LABELS: Record<RiskLevel, string> = {
  low: 'Low',
  moderate: 'Moderate',
  high: 'High',
  severe: 'Severe',
  no_travel: 'No Travel',
};

export interface LoadRuleTrigger {
  rule_id:
    | 'wind_55_plus_any_load'
    | 'wind_45_to_54_load_over_30000'
    | 'wind_35_to_44_load_over_40000';
  escalated_from: RiskLevel;
  escalated_to: RiskLevel;
  description: string;
}

export interface CheckpointRiskInput {
  wind_speed_mph: number | null;
  rain_in_hr: number | null;
  snow_in_hr: number | null;
  load_weight_lbs: number;
  checkpoint_index?: number;
  mile_marker?: number;
  segment_miles?: number;
}

export interface CheckpointRiskAssessment {
  risk_status: 'evaluated' | 'unavailable';
  base_wind_risk: RiskLevel | null;
  wind_risk: RiskLevel | null;
  rain_risk: RiskLevel | null;
  snow_risk: RiskLevel | null;
  overall_risk: RiskLevel | null;
  overall_risk_label: string;
  risk_score: number | null;
  is_no_travel: boolean;
  load_rule_applied: LoadRuleTrigger | null;
  primary_factors: Array<'wind' | 'rain' | 'snow'>;
  reason: string;
  no_travel_reasons: string[];
}

export interface BatchRiskEvaluationResult {
  boundary_convention: string;
  load_weight_lbs: number;
  checkpoint_count: number;
  evaluated_count: number;
  has_no_travel: boolean;
  highest_risk: RiskLevel | null;
  average_risk_score: number | null;
  counts_by_risk: Record<RiskLevel, number>;
  miles_by_risk: Record<RiskLevel, number>;
  checkpoints: Array<
    CheckpointRiskAssessment & {
      checkpoint_index: number;
      mile_marker: number;
      segment_miles: number;
    }
  >;
}
