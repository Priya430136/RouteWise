import { APP_CONFIG } from '../config/appConfig';
import type { RouteAnalysisResponse } from '../types/analysis';
import type {
  MonitorAlert,
  MonitorSession,
  MonitorSessionSummary,
  MonitorTripRequestInput,
} from '../types/monitoring';
import { apiGet, apiPost } from './httpClient';

export function getMonitoringWebSocketUrl(): string {
  const apiBase = APP_CONFIG.apiBaseUrl;
  if (apiBase.startsWith('http://') || apiBase.startsWith('https://')) {
    const parsed = new URL(apiBase);
    const protocol = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${protocol}//${parsed.host}/ws/monitoring`;
  }
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}/ws/monitoring`;
}

export async function listMonitorSessions(): Promise<{
  active_count: number;
  sessions: MonitorSessionSummary[];
}> {
  return apiGet<{ active_count: number; sessions: MonitorSessionSummary[] }>(
    '/monitoring/sessions/',
  );
}

export async function createMonitorSession(payload: {
  unit_id?: string;
  active_route_id?: string;
  refresh_interval_seconds?: number;
  request: MonitorTripRequestInput;
  analysis?: RouteAnalysisResponse;
}): Promise<MonitorSession> {
  const data = await apiPost<{ session: MonitorSession }>('/monitoring/sessions/', payload);
  return data.session;
}

export async function fetchMonitorSession(sessionId: string): Promise<MonitorSession> {
  const data = await apiGet<{ session: MonitorSession }>(`/monitoring/sessions/${sessionId}/`);
  return data.session;
}

export async function postMonitorTelemetry(
  sessionId: string,
  payload: {
    latitude?: number;
    longitude?: number;
    mile_marker?: number;
    speed_mph?: number | null;
    heading_deg?: number | null;
    source: 'gps' | 'checkin';
  },
): Promise<MonitorSession> {
  const data = await apiPost<{ session: MonitorSession }>(
    `/monitoring/sessions/${sessionId}/telemetry/`,
    payload,
  );
  return data.session;
}

export async function triggerMonitorWeatherRefresh(sessionId: string): Promise<{
  session: MonitorSession;
  new_alerts: MonitorAlert[];
}> {
  return apiPost<{ session: MonitorSession; new_alerts: MonitorAlert[] }>(
    `/monitoring/sessions/${sessionId}/refresh/`,
    {},
  );
}

export async function acknowledgeMonitorAlert(
  sessionId: string,
  alertId: string,
): Promise<MonitorSession> {
  const data = await apiPost<{ session: MonitorSession }>(
    `/monitoring/sessions/${sessionId}/alerts/${alertId}/acknowledge/`,
    {},
  );
  return data.session;
}

export async function stopMonitorSession(sessionId: string): Promise<MonitorSession> {
  const data = await apiPost<{ session: MonitorSession }>(
    `/monitoring/sessions/${sessionId}/stop/`,
    {},
  );
  return data.session;
}
