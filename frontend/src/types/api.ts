export type RiskLevel = 'low' | 'moderate' | 'high' | 'severe' | 'no_travel';

export type SamplingIntervalMiles = 10 | 25 | 50;

export interface HealthCheckResponse {
  status: 'ok';
  service: string;
  version: string;
  environment: string;
  timestamp: string;
  checks: {
    database: string;
    mapbox_configured: boolean;
    open_meteo_configured: boolean;
  };
}

export interface ApiError {
  status: number;
  message: string;
  code: string;
  details?: Record<string, unknown>;
}

export interface WeatherThresholdRule {
  condition: 'Wind' | 'Rain' | 'Snow';
  unit: string;
  low: string;
  moderate: string;
  high: string;
  severe: string;
  noTravel: string;
}

export interface LoadEscalationRule {
  id: string;
  windRange: string;
  loadCondition: string;
  resultingRisk: RiskLevel;
  summary: string;
}

export interface RecommendationPriority {
  rank: number;
  criterion: string;
  rationale: string;
}
