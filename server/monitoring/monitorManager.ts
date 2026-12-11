import crypto from 'node:crypto';
import type { WebSocket } from 'ws';
import { RouteAnalysisOrchestrator } from '../risk/analyzeService.ts';
import type { RiskLevel } from '../risk/types.ts';
import { RoutingDomainError, ValidationError } from '../routing/errors.ts';
import { validateRouteGenerationPayload } from '../routing/validation.ts';
import { haversineMiles } from '../weather/sampler.ts';
import type {
  AnalyzedRoute,
  CreateMonitorSessionInput,
  MonitorAlert,
  MonitorSession,
  MonitorSessionSummary,
  RouteAnalysisResponse,
  RouteGeometryLookup,
  ServerMonitorEvent,
  TelemetryUpdateInput,
  TruckTelemetry,
} from './types.ts';

const ALLOWED_REFRESH_INTERVALS = new Set([60, 300, 900]);
const MAX_ACTIVE_SESSIONS = 50;
const MAX_ALERTS_PER_SESSION = 40;

const RISK_ORDER: Record<RiskLevel, number> = {
  low: 1,
  moderate: 2,
  high: 3,
  severe: 4,
  no_travel: 5,
};

function roundTo(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function getActiveRoute(analysis: RouteAnalysisResponse, activeRouteId: string): AnalyzedRoute {
  return (
    analysis.routes.find((r) => r.route_id === activeRouteId) ??
    analysis.routes.find((r) => r.route_id === analysis.recommendation.recommended_route_id) ??
    analysis.routes[0]
  );
}

function findNearestCheckpoint(
  route: RouteGeometryLookup,
  mileMarker: number,
): { index: number; risk: RiskLevel | null } {
  if (route.checkpoints.length === 0) {
    return { index: 0, risk: null };
  }
  let best = route.checkpoints[0];
  let bestDelta = Math.abs(best.mile_marker - mileMarker);
  for (let i = 1; i < route.checkpoints.length; i += 1) {
    const cp = route.checkpoints[i];
    const delta = Math.abs(cp.mile_marker - mileMarker);
    if (delta < bestDelta) {
      best = cp;
      bestDelta = delta;
    }
  }
  return {
    index: best.checkpoint_index,
    risk: best.risk.overall_risk,
  };
}

export function interpolatePositionAtMile(
  route: RouteGeometryLookup,
  targetMile: number,
): { latitude: number; longitude: number; mile_marker: number } {
  const coords = route.coordinates;
  if (coords.length === 0) {
    const firstCp = route.checkpoints[0];
    return {
      latitude: firstCp?.latitude ?? 0,
      longitude: firstCp?.longitude ?? 0,
      mile_marker: 0,
    };
  }

  const clampedMile = Math.max(0, Math.min(route.distance_miles, targetMile));
  if (clampedMile <= 0 || coords.length === 1) {
    return {
      longitude: coords[0][0],
      latitude: coords[0][1],
      mile_marker: 0,
    };
  }

  let cumulative = 0;
  for (let i = 1; i < coords.length; i += 1) {
    const [lng1, lat1] = coords[i - 1];
    const [lng2, lat2] = coords[i];
    const segMiles = haversineMiles(lat1, lng1, lat2, lng2);
    if (cumulative + segMiles >= clampedMile && segMiles > 0) {
      const ratio = (clampedMile - cumulative) / segMiles;
      return {
        latitude: roundTo(lat1 + (lat2 - lat1) * ratio, 6),
        longitude: roundTo(lng1 + (lng2 - lng1) * ratio, 6),
        mile_marker: roundTo(clampedMile, 2),
      };
    }
    cumulative += segMiles;
  }

  const last = coords[coords.length - 1];
  return {
    longitude: last[0],
    latitude: last[1],
    mile_marker: roundTo(route.distance_miles, 2),
  };
}

export function snapCoordinatesToRoute(
  route: RouteGeometryLookup,
  latitude: number,
  longitude: number,
): { latitude: number; longitude: number; mile_marker: number } {
  const coords = route.coordinates;
  if (coords.length === 0) {
    return { latitude, longitude, mile_marker: 0 };
  }

  let cumulative = 0;
  let bestDist = Number.POSITIVE_INFINITY;
  let bestMile = 0;

  for (let i = 0; i < coords.length; i += 1) {
    const [cLng, cLat] = coords[i];
    if (i > 0) {
      const [prevLng, prevLat] = coords[i - 1];
      cumulative += haversineMiles(prevLat, prevLng, cLat, cLng);
    }
    const dist = haversineMiles(latitude, longitude, cLat, cLng);
    if (dist < bestDist) {
      bestDist = dist;
      bestMile = cumulative;
    }
  }

  const clampedMile = Math.max(0, Math.min(route.distance_miles, bestMile));
  return {
    latitude: roundTo(latitude, 6),
    longitude: roundTo(longitude, 6),
    mile_marker: roundTo(clampedMile, 2),
  };
}

export function buildTelemetryFromPosition(
  route: RouteGeometryLookup,
  pos: { latitude: number; longitude: number; mile_marker: number },
  source: 'origin' | 'gps' | 'checkin',
  speedMph: number | null,
  headingDeg: number | null,
  nowIso: string,
): TruckTelemetry {
  const totalMiles = Math.max(0.01, route.distance_miles);
  const clampedMile = Math.max(0, Math.min(route.distance_miles, pos.mile_marker));
  const progress = roundTo((clampedMile / totalMiles) * 100, 1);
  const remainingMiles = roundTo(Math.max(0, route.distance_miles - clampedMile), 2);
  const remainingSeconds = Math.max(
    0,
    Math.round(route.duration_seconds * (remainingMiles / totalMiles)),
  );
  const nearest = findNearestCheckpoint(route, clampedMile);

  return {
    latitude: pos.latitude,
    longitude: pos.longitude,
    mile_marker: roundTo(clampedMile, 2),
    progress_percent: progress,
    remaining_miles: remainingMiles,
    remaining_duration_seconds: remainingSeconds,
    speed_mph: speedMph,
    heading_deg: headingDeg,
    source,
    updated_at: nowIso,
    nearest_checkpoint_index: nearest.index,
    current_risk: nearest.risk,
  };
}

export function diffAnalysisForAlerts(
  sessionId: string,
  prevAnalysis: RouteAnalysisResponse,
  nextAnalysis: RouteAnalysisResponse,
  activeRouteId: string,
  nowIso: string,
): MonitorAlert[] {
  const alerts: MonitorAlert[] = [];
  const prevRoute = getActiveRoute(prevAnalysis, activeRouteId);
  const nextRoute = getActiveRoute(nextAnalysis, activeRouteId);

  const makeAlert = (
    type: MonitorAlert['type'],
    severity: MonitorAlert['severity'],
    title: string,
    message: string,
    routeId: string | null = nextRoute?.route_id ?? null,
    mileMarker: number | null = null,
  ): MonitorAlert => ({
    id: `alt-${crypto.randomUUID().slice(0, 8)}`,
    session_id: sessionId,
    type,
    severity,
    title,
    message,
    route_id: routeId,
    mile_marker: mileMarker,
    created_at: nowIso,
    acknowledged: false,
    acknowledged_at: null,
  });

  // 1. All routes unsafe transition
  if (!prevAnalysis.recommendation.all_routes_unsafe && nextAnalysis.recommendation.all_routes_unsafe) {
    alerts.push(
      makeAlert(
        'no_travel_detected',
        'critical',
        'All corridors escalated to No Travel',
        'Live Open-Meteo update indicates No Travel conditions across every available corridor. Delay departure or hold at a safe staging area.',
        null,
      ),
    );
  } else if (
    prevRoute &&
    nextRoute &&
    prevRoute.is_safe_to_travel &&
    !nextRoute.is_safe_to_travel
  ) {
    const firstNoTravel = nextRoute.checkpoints.find((c) => c.risk.is_no_travel);
    alerts.push(
      makeAlert(
        'no_travel_detected',
        'critical',
        `Active route flagged No Travel (${nextRoute.summary})`,
        firstNoTravel?.risk.reason ??
          'A checkpoint along the active corridor exceeded safe wind, rain, or snow thresholds.',
        nextRoute.route_id,
        firstNoTravel?.mile_marker ?? null,
      ),
    );
  }

  // 2. Peak risk or Severe/High mileage escalation on active route
  if (prevRoute && nextRoute) {
    const prevPeak = prevRoute.risk_summary.highest_risk
      ? RISK_ORDER[prevRoute.risk_summary.highest_risk]
      : 0;
    const nextPeak = nextRoute.risk_summary.highest_risk
      ? RISK_ORDER[nextRoute.risk_summary.highest_risk]
      : 0;
    const severeDelta = roundTo(
      nextRoute.risk_summary.severe_risk_miles - prevRoute.risk_summary.severe_risk_miles,
      1,
    );
    const highDelta = roundTo(
      nextRoute.risk_summary.high_risk_miles - prevRoute.risk_summary.high_risk_miles,
      1,
    );

    if (nextPeak > prevPeak && nextPeak >= 3 && nextPeak < 5) {
      const peakLabel = nextRoute.risk_summary.highest_risk === 'severe' ? 'Severe' : 'High';
      const worstCp = nextRoute.checkpoints.find(
        (c) => c.risk.overall_risk === nextRoute.risk_summary.highest_risk,
      );
      alerts.push(
        makeAlert(
          'weather_escalation',
          peakLabel === 'Severe' ? 'critical' : 'warning',
          `Corridor risk escalated to ${peakLabel}`,
          worstCp?.risk.reason ??
            `Forecasted weather along ${nextRoute.summary} increased to ${peakLabel} risk.`,
          nextRoute.route_id,
          worstCp?.mile_marker ?? null,
        ),
      );
    } else if (severeDelta >= 5 || highDelta >= 10) {
      alerts.push(
        makeAlert(
          'weather_escalation',
          severeDelta >= 5 ? 'critical' : 'warning',
          'Hazardous mileage increased on active route',
          severeDelta >= 5
            ? `Severe-risk exposure increased by +${severeDelta.toFixed(1)} mi on ${nextRoute.summary}.`
            : `High-risk exposure increased by +${highDelta.toFixed(1)} mi on ${nextRoute.summary}.`,
          nextRoute.route_id,
        ),
      );
    } else if (prevPeak >= 4 && nextPeak > 0 && nextPeak < prevPeak) {
      alerts.push(
        makeAlert(
          'weather_cleared',
          'info',
          'Corridor weather conditions improved',
          `Peak forecasted risk along ${nextRoute.summary} decreased after the latest Open-Meteo check.`,
          nextRoute.route_id,
        ),
      );
    }
  }

  // 3. Recommended route shifted
  if (
    prevAnalysis.recommendation.recommended_route_id &&
    nextAnalysis.recommendation.recommended_route_id &&
    prevAnalysis.recommendation.recommended_route_id !==
      nextAnalysis.recommendation.recommended_route_id
  ) {
    const newWinner = nextAnalysis.routes.find(
      (r) => r.route_id === nextAnalysis.recommendation.recommended_route_id,
    );
    alerts.push(
      makeAlert(
        'recommendation_changed',
        'warning',
        `New safest corridor recommended: ${newWinner?.summary ?? nextAnalysis.recommendation.recommended_route_id}`,
        nextAnalysis.recommendation.recommendation_reason,
        newWinner?.route_id ?? null,
      ),
    );
  }

  return alerts;
}

export function summarizeSession(session: MonitorSession): MonitorSessionSummary {
  const activeRoute = getActiveRoute(session.analysis, session.active_route_id);
  return {
    session_id: session.session_id,
    unit_id: session.unit_id,
    status: session.status,
    origin_label: session.analysis.trip_parameters.origin.short_name,
    destination_label: session.analysis.trip_parameters.destination.short_name,
    active_route_id: activeRoute.route_id,
    active_route_summary: activeRoute.summary,
    load_weight_lbs: session.analysis.trip_parameters.load_weight_lbs,
    progress_percent: session.telemetry.progress_percent,
    mile_marker: session.telemetry.mile_marker,
    total_miles: activeRoute.distance_miles,
    remaining_miles: session.telemetry.remaining_miles,
    current_risk: session.telemetry.current_risk,
    highest_corridor_risk: activeRoute.risk_summary.highest_risk,
    is_safe_to_travel: activeRoute.is_safe_to_travel,
    unacknowledged_alerts: session.alerts.filter((a) => !a.acknowledged).length,
    last_weather_check_at: session.last_weather_check_at,
    next_weather_check_at: session.next_weather_check_at,
    refresh_interval_seconds: session.refresh_interval_seconds,
    connected_clients: session.connected_clients,
    updated_at: session.updated_at,
  };
}

export class TripMonitorManager {
  private readonly sessions = new Map<string, MonitorSession>();
  private readonly sessionSubscribers = new Map<string, Set<WebSocket>>();
  private readonly fleetSubscribers = new Set<WebSocket>();
  private readonly refreshTimers = new Map<string, NodeJS.Timeout>();
  private readonly createFreshOrchestrator: () => RouteAnalysisOrchestrator;

  constructor(createFreshOrchestrator: () => RouteAnalysisOrchestrator) {
    this.createFreshOrchestrator = createFreshOrchestrator;
  }

  public listSessionSummaries(): MonitorSessionSummary[] {
    return Array.from(this.sessions.values())
      .sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at))
      .map(summarizeSession);
  }

  public getSession(sessionId: string): MonitorSession | null {
    return this.sessions.get(sessionId) ?? null;
  }

  public getActiveCount(): number {
    let count = 0;
    for (const s of this.sessions.values()) {
      if (s.status === 'active') count += 1;
    }
    return count;
  }

  public async createSession(input: CreateMonitorSessionInput): Promise<MonitorSession> {
    const validatedReq = validateRouteGenerationPayload(
      input.request as unknown as Record<string, unknown>,
    );

    const refreshSeconds = input.refresh_interval_seconds ?? 300;
    if (!ALLOWED_REFRESH_INTERVALS.has(refreshSeconds)) {
      throw new ValidationError(
        { refresh_interval_seconds: ['Must be 60, 300, or 900 seconds.'] },
        'Invalid refresh_interval_seconds.',
      );
    }

    const rawUnit = (input.unit_id ?? '').trim();
    const unitId = rawUnit.length > 0 ? rawUnit.slice(0, 32) : `UNIT-${Math.floor(100 + Math.random() * 900)}`;

    // Enforce bounded active sessions cap
    if (this.sessions.size >= MAX_ACTIVE_SESSIONS) {
      const oldestStopped = Array.from(this.sessions.values()).find((s) => s.status === 'stopped');
      if (oldestStopped) {
        this.sessions.delete(oldestStopped.session_id);
      } else {
        const oldestKey = this.sessions.keys().next().value;
        if (oldestKey) {
          this.clearTimer(oldestKey);
          this.sessions.delete(oldestKey);
        }
      }
    }

    const analysis: RouteAnalysisResponse =
      input.analysis && input.analysis.routes.length > 0
        ? input.analysis
        : ((await this.createFreshOrchestrator().analyzeTrip(
            validatedReq,
          )) as unknown as RouteAnalysisResponse);

    const activeRoute = getActiveRoute(
      analysis,
      input.active_route_id ?? analysis.recommendation.recommended_route_id ?? analysis.routes[0].route_id,
    );

    const now = new Date();
    const nowIso = now.toISOString();
    const nextCheckIso = new Date(now.getTime() + refreshSeconds * 1000).toISOString();
    const sessionId = `mon-${crypto.randomUUID().slice(0, 10)}`;

    const originPos = interpolatePositionAtMile(activeRoute, 0);
    const telemetry = buildTelemetryFromPosition(activeRoute, originPos, 'origin', 0, null, nowIso);

    const initialAlerts: MonitorAlert[] = [
      {
        id: `alt-${crypto.randomUUID().slice(0, 8)}`,
        session_id: sessionId,
        type: 'session_started',
        severity: activeRoute.is_safe_to_travel ? 'info' : 'critical',
        title: `Live monitoring active for ${unitId}`,
        message: `Tracking ${analysis.trip_parameters.origin.short_name} → ${analysis.trip_parameters.destination.short_name} via ${activeRoute.summary}. Live Open-Meteo re-checks every ${Math.round(refreshSeconds / 60)} min.`,
        route_id: activeRoute.route_id,
        mile_marker: 0,
        created_at: nowIso,
        acknowledged: false,
        acknowledged_at: null,
      },
    ];

    if (!activeRoute.is_safe_to_travel) {
      const firstNoTravel = activeRoute.checkpoints.find((c) => c.risk.is_no_travel);
      initialAlerts.unshift({
        id: `alt-${crypto.randomUUID().slice(0, 8)}`,
        session_id: sessionId,
        type: 'no_travel_detected',
        severity: 'critical',
        title: 'Active corridor currently contains No Travel conditions',
        message:
          firstNoTravel?.risk.reason ??
          'Weather conditions exceed safe commercial operating limits.',
        route_id: activeRoute.route_id,
        mile_marker: firstNoTravel?.mile_marker ?? null,
        created_at: nowIso,
        acknowledged: false,
        acknowledged_at: null,
      });
    }

    const session: MonitorSession = {
      session_id: sessionId,
      unit_id: unitId,
      status: 'active',
      created_at: nowIso,
      updated_at: nowIso,
      last_weather_check_at: nowIso,
      next_weather_check_at: nextCheckIso,
      refresh_interval_seconds: refreshSeconds,
      refresh_count: 1,
      active_route_id: activeRoute.route_id,
      request: {
        origin: validatedReq.origin,
        destination: validatedReq.destination,
        departure_time: validatedReq.departureTime.toISOString(),
        load_weight_lbs: validatedReq.loadWeightLbs,
        checkpoint_interval_miles: validatedReq.checkpointIntervalMiles,
      },
      telemetry,
      analysis,
      alerts: initialAlerts,
      connected_clients: 0,
    };

    this.sessions.set(sessionId, session);
    this.scheduleNextRefresh(sessionId);
    this.broadcastFleetSnapshot();
    return session;
  }

  public updateTelemetry(sessionId: string, input: TelemetryUpdateInput): MonitorSession {
    const session = this.requireSession(sessionId);
    if (session.status !== 'active') {
      throw new ValidationError(
        { session_id: ['Monitoring session is already stopped.'] },
        'Cannot update telemetry on a stopped session.',
      );
    }

    const route = getActiveRoute(session.analysis, session.active_route_id);
    const nowIso = new Date().toISOString();

    let pos: { latitude: number; longitude: number; mile_marker: number };
    if (typeof input.latitude === 'number' && typeof input.longitude === 'number') {
      if (
        !Number.isFinite(input.latitude) ||
        !Number.isFinite(input.longitude) ||
        input.latitude < -90 ||
        input.latitude > 90 ||
        input.longitude < -180 ||
        input.longitude > 180
      ) {
        throw new ValidationError(
          { coordinates: ['Latitude must be [-90, 90] and longitude must be [-180, 180].'] },
          'Invalid GPS coordinates.',
        );
      }
      pos = snapCoordinatesToRoute(route, input.latitude, input.longitude);
    } else if (typeof input.mile_marker === 'number') {
      if (!Number.isFinite(input.mile_marker) || input.mile_marker < 0) {
        throw new ValidationError(
          { mile_marker: ['mile_marker must be a non-negative number.'] },
          'Invalid mile_marker.',
        );
      }
      pos = interpolatePositionAtMile(route, input.mile_marker);
    } else {
      throw new ValidationError(
        { telemetry: ['Missing position payload.'] },
        'Provide either latitude/longitude or mile_marker.',
      );
    }

    const speed =
      typeof input.speed_mph === 'number' && Number.isFinite(input.speed_mph) && input.speed_mph >= 0
        ? roundTo(Math.min(100, input.speed_mph), 1)
        : null;
    const heading =
      typeof input.heading_deg === 'number' && Number.isFinite(input.heading_deg)
        ? roundTo(((input.heading_deg % 360) + 360) % 360, 0)
        : null;

    const prevRisk = session.telemetry.current_risk;
    const telemetry = buildTelemetryFromPosition(route, pos, input.source, speed, heading, nowIso);
    session.telemetry = telemetry;
    session.updated_at = nowIso;

    let raisedAlert: MonitorAlert | undefined;
    const enteredRiskOrder = telemetry.current_risk ? RISK_ORDER[telemetry.current_risk] : 0;
    const prevRiskOrder = prevRisk ? RISK_ORDER[prevRisk] : 0;

    if (enteredRiskOrder >= 3 && enteredRiskOrder > prevRiskOrder) {
      const cp = route.checkpoints[telemetry.nearest_checkpoint_index];
      raisedAlert = {
        id: `alt-${crypto.randomUUID().slice(0, 8)}`,
        session_id: sessionId,
        type: telemetry.current_risk === 'no_travel' ? 'no_travel_detected' : 'weather_escalation',
        severity: telemetry.current_risk === 'no_travel' || telemetry.current_risk === 'severe' ? 'critical' : 'warning',
        title: `${session.unit_id} entered ${cp?.risk.overall_risk_label ?? telemetry.current_risk} zone at Mile ${telemetry.mile_marker.toFixed(1)}`,
        message: cp?.risk.reason ?? 'Elevated weather risk at current truck position.',
        route_id: route.route_id,
        mile_marker: telemetry.mile_marker,
        created_at: nowIso,
        acknowledged: false,
        acknowledged_at: null,
      };
      this.prependAlerts(session, [raisedAlert]);
    }

    this.broadcastToSession(sessionId, {
      event: 'monitor:telemetry_updated',
      payload: {
        session_id: sessionId,
        telemetry,
        updated_at: nowIso,
        ...(raisedAlert ? { alert: raisedAlert } : {}),
      },
    });
    this.broadcastFleetSnapshot();
    return session;
  }

  public selectActiveRoute(sessionId: string, routeId: string): MonitorSession {
    const session = this.requireSession(sessionId);
    const matching = session.analysis.routes.find((r) => r.route_id === routeId);
    if (!matching) {
      throw new ValidationError(
        { route_id: ['Unknown route_id for this session.'] },
        'Route ID not found in monitored session.',
      );
    }
    const nowIso = new Date().toISOString();
    session.active_route_id = matching.route_id;
    const snapped = interpolatePositionAtMile(matching, session.telemetry.mile_marker);
    session.telemetry = buildTelemetryFromPosition(
      matching,
      snapped,
      session.telemetry.source,
      session.telemetry.speed_mph,
      session.telemetry.heading_deg,
      nowIso,
    );
    session.updated_at = nowIso;

    this.broadcastToSession(sessionId, {
      event: 'monitor:session_state',
      payload: { session },
    });
    this.broadcastFleetSnapshot();
    return session;
  }

  public async refreshSessionWeather(sessionId: string): Promise<{
    session: MonitorSession;
    new_alerts: MonitorAlert[];
  }> {
    const session = this.requireSession(sessionId);
    if (session.status !== 'active') {
      throw new ValidationError(
        { session_id: ['Cannot refresh a stopped monitoring session.'] },
        'Monitoring session is stopped.',
      );
    }

    const validatedReq = validateRouteGenerationPayload(
      session.request as unknown as Record<string, unknown>,
    );
    const prevAnalysis = session.analysis;
    const nextAnalysis = (await this.createFreshOrchestrator().analyzeTrip(
      validatedReq,
    )) as unknown as RouteAnalysisResponse;

    const now = new Date();
    const nowIso = now.toISOString();
    const nextCheckIso = new Date(
      now.getTime() + session.refresh_interval_seconds * 1000,
    ).toISOString();

    const newAlerts = diffAnalysisForAlerts(
      sessionId,
      prevAnalysis,
      nextAnalysis,
      session.active_route_id,
      nowIso,
    );

    session.analysis = nextAnalysis;
    session.last_weather_check_at = nowIso;
    session.next_weather_check_at = nextCheckIso;
    session.refresh_count += 1;
    session.updated_at = nowIso;

    const route = getActiveRoute(nextAnalysis, session.active_route_id);
    session.active_route_id = route.route_id;
    const snappedPos = interpolatePositionAtMile(route, session.telemetry.mile_marker);
    session.telemetry = buildTelemetryFromPosition(
      route,
      snappedPos,
      session.telemetry.source,
      session.telemetry.speed_mph,
      session.telemetry.heading_deg,
      nowIso,
    );

    if (newAlerts.length > 0) {
      this.prependAlerts(session, newAlerts);
    }

    this.scheduleNextRefresh(sessionId);

    this.broadcastToSession(sessionId, {
      event: 'monitor:weather_refreshed',
      payload: {
        session_id: sessionId,
        last_weather_check_at: session.last_weather_check_at,
        next_weather_check_at: session.next_weather_check_at,
        refresh_count: session.refresh_count,
        analysis: nextAnalysis,
        telemetry: session.telemetry,
        new_alerts: newAlerts,
      },
    });
    this.broadcastFleetSnapshot();

    return { session, new_alerts: newAlerts };
  }

  public acknowledgeAlert(sessionId: string, alertId: string): MonitorSession {
    const session = this.requireSession(sessionId);
    const alert = session.alerts.find((a) => a.id === alertId);
    if (!alert) {
      throw new RoutingDomainError('Alert not found.', {
        code: 'ALERT_NOT_FOUND',
        statusCode: 404,
      });
    }

    // Idempotent: acknowledging an already-acknowledged alert is a safe no-op
    if (!alert.acknowledged) {
      const nowIso = new Date().toISOString();
      alert.acknowledged = true;
      alert.acknowledged_at = nowIso;
      session.updated_at = nowIso;

      this.broadcastToSession(sessionId, {
        event: 'monitor:alert_acknowledged',
        payload: {
          session_id: sessionId,
          alert_id: alertId,
          acknowledged_at: nowIso,
        },
      });
      this.broadcastFleetSnapshot();
    }

    return session;
  }

  public stopSession(sessionId: string): MonitorSession {
    const session = this.requireSession(sessionId);
    this.clearTimer(sessionId);

    if (session.status !== 'stopped') {
      const nowIso = new Date().toISOString();
      session.status = 'stopped';
      session.next_weather_check_at = null;
      session.updated_at = nowIso;

      this.broadcastToSession(sessionId, {
        event: 'monitor:session_stopped',
        payload: {
          session_id: sessionId,
          stopped_at: nowIso,
        },
      });
      this.broadcastFleetSnapshot();
    }

    return session;
  }

  // --- WebSocket Room & Presence Management ---

  public subscribeFleet(ws: WebSocket): void {
    this.fleetSubscribers.add(ws);
    this.sendEvent(ws, {
      event: 'monitor:fleet_snapshot',
      payload: { sessions: this.listSessionSummaries() },
    });
  }

  public subscribeSession(ws: WebSocket, sessionId: string): void {
    const session = this.sessions.get(sessionId);
    if (!session) {
      this.sendEvent(ws, {
        event: 'monitor:error',
        payload: { code: 'SESSION_NOT_FOUND', detail: `Monitoring session ${sessionId} not found.` },
      });
      return;
    }

    let room = this.sessionSubscribers.get(sessionId);
    if (!room) {
      room = new Set<WebSocket>();
      this.sessionSubscribers.set(sessionId, room);
    }
    room.add(ws);
    session.connected_clients = room.size;

    this.sendEvent(ws, {
      event: 'monitor:session_state',
      payload: { session },
    });
    this.broadcastFleetSnapshot();
  }

  public unsubscribeSession(ws: WebSocket, sessionId: string): void {
    const room = this.sessionSubscribers.get(sessionId);
    if (!room) return;
    room.delete(ws);
    const session = this.sessions.get(sessionId);
    if (session) {
      session.connected_clients = room.size;
    }
    if (room.size === 0) {
      this.sessionSubscribers.delete(sessionId);
    }
  }

  public detachSocket(ws: WebSocket): void {
    this.fleetSubscribers.delete(ws);
    for (const [sessionId, room] of this.sessionSubscribers.entries()) {
      if (room.delete(ws)) {
        const session = this.sessions.get(sessionId);
        if (session) {
          session.connected_clients = room.size;
        }
        if (room.size === 0) {
          this.sessionSubscribers.delete(sessionId);
        }
      }
    }
  }

  public dispose(): void {
    for (const timer of this.refreshTimers.values()) {
      clearTimeout(timer);
    }
    this.refreshTimers.clear();
    this.sessionSubscribers.clear();
    this.fleetSubscribers.clear();
    this.sessions.clear();
  }

  private requireSession(sessionId: string): MonitorSession {
    const session = this.sessions.get(sessionId);
    if (!session) {
      throw new RoutingDomainError(`Monitoring session "${sessionId}" was not found.`, {
        code: 'SESSION_NOT_FOUND',
        statusCode: 404,
      });
    }
    return session;
  }

  private prependAlerts(session: MonitorSession, newAlerts: MonitorAlert[]): void {
    const existingIds = new Set(session.alerts.map((a) => a.id));
    const unique = newAlerts.filter((a) => !existingIds.has(a.id));
    session.alerts = [...unique, ...session.alerts].slice(0, MAX_ALERTS_PER_SESSION);
  }

  private scheduleNextRefresh(sessionId: string): void {
    this.clearTimer(sessionId);
    const session = this.sessions.get(sessionId);
    if (!session || session.status !== 'active') return;

    const timer = setTimeout(() => {
      void this.refreshSessionWeather(sessionId).catch((err: unknown) => {
        const current = this.sessions.get(sessionId);
        if (!current || current.status !== 'active') return;
        this.broadcastToSession(sessionId, {
          event: 'monitor:error',
          payload: {
            code: 'WEATHER_REFRESH_FAILED',
            detail:
              err instanceof Error
                ? err.message
                : 'Scheduled live weather refresh failed; will retry on next interval.',
          },
        });
        this.scheduleNextRefresh(sessionId);
      });
    }, session.refresh_interval_seconds * 1000);

    timer.unref?.();
    this.refreshTimers.set(sessionId, timer);
  }

  private clearTimer(sessionId: string): void {
    const existing = this.refreshTimers.get(sessionId);
    if (existing) {
      clearTimeout(existing);
      this.refreshTimers.delete(sessionId);
    }
  }

  private broadcastToSession(sessionId: string, event: ServerMonitorEvent): void {
    const room = this.sessionSubscribers.get(sessionId);
    if (!room) return;
    for (const client of room) {
      this.sendEvent(client, event);
    }
  }

  private broadcastFleetSnapshot(): void {
    if (this.fleetSubscribers.size === 0) return;
    const payload: ServerMonitorEvent = {
      event: 'monitor:fleet_snapshot',
      payload: { sessions: this.listSessionSummaries() },
    };
    for (const client of this.fleetSubscribers) {
      this.sendEvent(client, payload);
    }
  }

  private sendEvent(ws: WebSocket, event: ServerMonitorEvent): void {
    if (ws.readyState === 1 /* OPEN */) {
      ws.send(JSON.stringify(event));
    }
  }
}
