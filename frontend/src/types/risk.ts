import type { RiskLevel } from './api';

export interface LoadRuleTrigger {
  rule_id:
    | 'wind_55_plus_any_load'
    | 'wind_45_to_54_load_over_30000'
    | 'wind_35_to_44_load_over_40000';
  escalated_from: RiskLevel;
  escalated_to: RiskLevel;
  description: string;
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
