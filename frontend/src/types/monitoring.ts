import type { RouteAnalysisResponse } from './analysis';
import type { RiskLevel, SamplingIntervalMiles } from './api';
import type { ResolvedLocation } from './routing';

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
  origin: string | ResolvedLocation;
  destination: string | ResolvedLocation;
  departure_time: string;
  load_weight_lbs: number;
  checkpoint_interval_miles: SamplingIntervalMiles;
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
