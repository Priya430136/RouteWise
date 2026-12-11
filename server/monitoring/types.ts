import type { CheckpointRiskAssessment, RiskLevel } from '../risk/types.ts';
import type {
  CheckpointIntervalMiles,
  RouteGenerationResponse,
  RouteOption,
} from '../routing/types.ts';
import type { LocationInput } from '../routing/validation.ts';
import type { CheckpointWeatherSample, EtaMethod } from '../weather/types.ts';

export type SafetyStatus = 'safe' | 'moderate_caution' | 'high_caution' | 'unsafe_no_travel';

export interface AnalyzedCheckpoint extends CheckpointWeatherSample {
  risk: CheckpointRiskAssessment;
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

export interface AnalyzedRoute extends RouteOption {
  rank: number;
  is_recommended: boolean;
  is_safe_to_travel: boolean;
  safety_status: SafetyStatus;
  comparison_note: string;
  eta_estimation_method: EtaMethod;
  eta_approximation_note: string;
  checkpoint_count: number;
  available_weather_count: number;
  missing_weather_count: number;
  risk_summary: RouteRiskSummary;
  checkpoints: AnalyzedCheckpoint[];
}

export interface RouteAnalysisResponse extends Omit<RouteGenerationResponse, 'routes'> {
  weather_provider: string;
  boundary_convention: string;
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
    points: unknown[];
  };
}

export type MonitorSessionStatus = 'active' | 'stopped';

export type MonitorAlertSeverity = 'info' | 'warning' | 'critical';

export type MonitorAlertType =
  | 'session_started'
  | 'weather_checked'
  | 'weather_escalation'
  | 'no_travel_detected'
  | 'recommendation_changed'
  | 'weather_cleared'
  | 'gps_checkin';

export interface MonitorAlert {
  id: string;
  session_id: string;
  type: MonitorAlertType;
  severity: MonitorAlertSeverity;
  title: string;
  message: string;
  route_id: string | null;
  mile_marker: number | null;
  created_at: string;
  acknowledged: boolean;
  acknowledged_at: string | null;
}

export interface TruckTelemetry {
  latitude: number;
  longitude: number;
  mile_marker: number;
  progress_percent: number;
  remaining_miles: number;
  remaining_duration_seconds: number;
  speed_mph: number | null;
  heading_deg: number | null;
  source: 'origin' | 'gps' | 'checkin';
  updated_at: string;
  nearest_checkpoint_index: number;
  current_risk: RiskLevel | null;
}

export interface MonitorTripRequestInput {
  origin: LocationInput;
  destination: LocationInput;
  departure_time: string;
  load_weight_lbs: number;
  checkpoint_interval_miles: CheckpointIntervalMiles;
}

export interface MonitorSession {
  session_id: string;
  unit_id: string;
  status: MonitorSessionStatus;
  created_at: string;
  updated_at: string;
  last_weather_check_at: string;
  next_weather_check_at: string | null;
  refresh_interval_seconds: number;
  refresh_count: number;
  active_route_id: string;
  request: MonitorTripRequestInput;
  telemetry: TruckTelemetry;
  analysis: RouteAnalysisResponse;
  alerts: MonitorAlert[];
  connected_clients: number;
}

export interface MonitorSessionSummary {
  session_id: string;
  unit_id: string;
  status: MonitorSessionStatus;
  origin_label: string;
  destination_label: string;
  active_route_id: string;
  active_route_summary: string;
  load_weight_lbs: number;
  progress_percent: number;
  mile_marker: number;
  total_miles: number;
  remaining_miles: number;
  current_risk: RiskLevel | null;
  highest_corridor_risk: RiskLevel | null;
  is_safe_to_travel: boolean;
  unacknowledged_alerts: number;
  last_weather_check_at: string;
  next_weather_check_at: string | null;
  refresh_interval_seconds: number;
  connected_clients: number;
  updated_at: string;
}

export interface TelemetryUpdateInput {
  latitude?: number;
  longitude?: number;
  mile_marker?: number;
  speed_mph?: number | null;
  heading_deg?: number | null;
  source: 'gps' | 'checkin';
}

export interface CreateMonitorSessionInput {
  unit_id?: string;
  active_route_id?: string;
  refresh_interval_seconds?: number;
  request: MonitorTripRequestInput;
  analysis?: RouteAnalysisResponse;
}

export type ServerMonitorEvent =
  | {
      event: 'monitor:connected';
      payload: {
        server_time: string;
        active_sessions_count: number;
      };
    }
  | {
      event: 'monitor:fleet_snapshot';
      payload: {
        sessions: MonitorSessionSummary[];
      };
    }
  | {
      event: 'monitor:session_state';
      payload: {
        session: MonitorSession;
      };
    }
  | {
      event: 'monitor:telemetry_updated';
      payload: {
        session_id: string;
        telemetry: TruckTelemetry;
        updated_at: string;
        alert?: MonitorAlert;
      };
    }
  | {
      event: 'monitor:weather_refreshed';
      payload: {
        session_id: string;
        last_weather_check_at: string;
        next_weather_check_at: string | null;
        refresh_count: number;
        analysis: RouteAnalysisResponse;
        telemetry: TruckTelemetry;
        new_alerts: MonitorAlert[];
      };
    }
  | {
      event: 'monitor:alert_acknowledged';
      payload: {
        session_id: string;
        alert_id: string;
        acknowledged_at: string;
      };
    }
  | {
      event: 'monitor:session_stopped';
      payload: {
        session_id: string;
        stopped_at: string;
      };
    }
  | {
      event: 'monitor:error';
      payload: {
        code: string;
        detail: string;
      };
    };

export type ClientMonitorCommand =
  | { action: 'subscribe_fleet' }
  | { action: 'subscribe_session'; session_id: string }
  | { action: 'unsubscribe_session'; session_id: string }
  | {
      action: 'telemetry:update';
      session_id: string;
      latitude?: number;
      longitude?: number;
      mile_marker?: number;
      speed_mph?: number | null;
      heading_deg?: number | null;
      source: 'gps' | 'checkin';
    }
  | { action: 'weather:refresh'; session_id: string }
  | { action: 'alert:acknowledge'; session_id: string; alert_id: string }
  | { action: 'session:select_route'; session_id: string; route_id: string }
  | { action: 'session:stop'; session_id: string };

export type RouteGeometryLookup = Pick<
  AnalyzedRoute,
  'route_id' | 'summary' | 'distance_miles' | 'duration_seconds' | 'coordinates' | 'checkpoints'
>;
