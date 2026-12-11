import type { RiskLevel } from './api';
import type { CheckpointRiskAssessment } from './risk';
import type { GeneratedRouteOption, RouteGenerationResponse } from './routing';
import type { CheckpointWeatherSample, EtaMethod } from './weather';

export type SafetyStatus = 'safe' | 'moderate_caution' | 'high_caution' | 'unsafe_no_travel';

export interface AnalyzedCheckpoint extends CheckpointWeatherSample {
  risk: CheckpointRiskAssessment;
}

export interface RouteDeltaVsRecommended {
  baseline_route_id: string;
  is_baseline: boolean;
  no_travel_miles_delta: number;
  severe_miles_delta: number;
  high_miles_delta: number;
  average_risk_delta: number | null;
  duration_seconds_delta: number;
  duration_minutes_delta: number;
  distance_miles_delta: number;
  risky_checkpoints_delta: number;
  summary: string;
}

export interface RouteRiskSummary {
  has_no_travel: boolean;
  safety_status: SafetyStatus;
  highest_risk: RiskLevel | null;
  average_risk_score: number | null;
  risky_checkpoint_count: number;
  no_travel_checkpoint_count: number;
  low_risk_miles: number;
  moderate_risk_miles: number;
  high_risk_miles: number;
  severe_risk_miles: number;
  no_travel_miles: number;
  counts_by_risk: Record<RiskLevel, number>;
  miles_by_risk: Record<RiskLevel, number>;
}

export interface AnalyzedRoute extends GeneratedRouteOption {
  rank: number;
  is_recommended: boolean;
  is_safe_to_travel: boolean;
  safety_status: SafetyStatus;
  comparison_note: string;
  comparison_vs_recommended: RouteDeltaVsRecommended;
  eta_estimation_method: EtaMethod;
  eta_approximation_note: string;
  checkpoint_count: number;
  available_weather_count: number;
  missing_weather_count: number;
  risk_summary: RouteRiskSummary;
  checkpoints: AnalyzedCheckpoint[];
}

export interface CorridorHeatmapPoint {
  route_id: string;
  latitude: number;
  longitude: number;
  hourly: Array<{
    wind_speed_mph: number | null;
    wind_gusts_mph?: number | null;
    rain_in_hr: number | null;
    snow_in_hr: number | null;
    temperature_f: number | null;
    risk_score: number | null;
    overall_risk: RiskLevel | null;
  }>;
}

export interface RouteAnalysisResponse extends Omit<RouteGenerationResponse, 'routes'> {
  trip_id?: string;
  weather_provider: string;
  boundary_convention: string;
  units: {
    wind_speed: 'mph';
    rain: 'in/hr';
    snow: 'in/hr';
    temperature: 'fahrenheit';
  };
  recommendation: {
    recommended_route_id: string | null;
    all_routes_unsafe: boolean;
    deciding_factor: string;
    recommendation_reason: string;
    safety_advisory: string | null;
    priority_order: string[];
  };
  routes: AnalyzedRoute[];
  corridor_heatmap: {
    hours_covered: number;
    timestamps: string[];
    points: CorridorHeatmapPoint[];
  };
}
