import { useCallback, useEffect, useRef, useState } from 'react';
import {
  acknowledgeMonitorAlert,
  createMonitorSession,
  fetchMonitorSession,
  getMonitoringWebSocketUrl,
  listMonitorSessions,
  postMonitorTelemetry,
  stopMonitorSession,
  triggerMonitorWeatherRefresh,
} from '../services/monitoringService';
import type { RouteAnalysisResponse } from '../types/analysis';
import type { ApiError } from '../types/api';
import type {
  MonitorAlert,
  MonitorSession,
  MonitorSessionSummary,
  MonitorTripRequestInput,
  ServerMonitorEvent,
} from '../types/monitoring';

export type WsConnectionStatus = 'disconnected' | 'connecting' | 'connected' | 'reconnecting';

function mergeAlertsIdempotently(
  existing: MonitorAlert[],
  incoming: MonitorAlert[],
): MonitorAlert[] {
  const byId = new Map<string, MonitorAlert>();
  for (const alert of incoming) {
    byId.set(alert.id, alert);
  }
  for (const alert of existing) {
    if (!byId.has(alert.id)) {
      byId.set(alert.id, alert);
    }
  }
  return Array.from(byId.values()).sort(
    (a, b) => Date.parse(b.created_at) - Date.parse(a.created_at),
  );
}

interface UseLiveMonitoringOptions {
  onAnalysisRefreshed?: (analysis: RouteAnalysisResponse) => void;
}

export function useLiveMonitoring(options: UseLiveMonitoringOptions = {}) {
  const [session, setSession] = useState<MonitorSession | null>(null);
  const [connectionStatus, setConnectionStatus] = useState<WsConnectionStatus>('disconnected');
  const [starting, setStarting] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [gpsActive, setGpsActive] = useState(false);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [monitorError, setMonitorError] = useState<string | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const reconnectAttemptRef = useRef(0);
  const activeSessionIdRef = useRef<string | null>(null);
  const gpsWatchIdRef = useRef<number | null>(null);
  const onAnalysisRefreshedRef = useRef(options.onAnalysisRefreshed);

  useEffect(() => {
    onAnalysisRefreshedRef.current = options.onAnalysisRefreshed;
  }, [options.onAnalysisRefreshed]);

  const stopGpsWatch = useCallback(() => {
    if (gpsWatchIdRef.current !== null && 'geolocation' in navigator) {
      navigator.geolocation.clearWatch(gpsWatchIdRef.current);
      gpsWatchIdRef.current = null;
    }
    setGpsActive(false);
  }, []);

  const closeSocket = useCallback(() => {
    if (reconnectTimerRef.current !== null) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    if (wsRef.current) {
      wsRef.current.onclose = null;
      wsRef.current.onerror = null;
      wsRef.current.onmessage = null;
      wsRef.current.onopen = null;
      wsRef.current.close();
      wsRef.current = null;
    }
    setConnectionStatus('disconnected');
  }, []);

  const connectToSession = useCallback(
    (sessionId: string) => {
      closeSocket();
      activeSessionIdRef.current = sessionId;
      setConnectionStatus(reconnectAttemptRef.current > 0 ? 'reconnecting' : 'connecting');

      const ws = new WebSocket(getMonitoringWebSocketUrl());
      wsRef.current = ws;

      ws.onopen = () => {
        reconnectAttemptRef.current = 0;
        setConnectionStatus('connected');
        setMonitorError(null);
        ws.send(JSON.stringify({ action: 'subscribe_session', session_id: sessionId }));
      };

      ws.onmessage = (event) => {
        let parsed: ServerMonitorEvent;
        try {
          parsed = JSON.parse(String(event.data)) as ServerMonitorEvent;
        } catch {
          return;
        }

        switch (parsed.event) {
          case 'monitor:session_state':
            setSession(parsed.payload.session);
            break;

          case 'monitor:telemetry_updated':
            setSession((prev) => {
              if (!prev || prev.session_id !== parsed.payload.session_id) return prev;
              const nextAlerts = parsed.payload.alert
                ? mergeAlertsIdempotently(prev.alerts, [parsed.payload.alert])
                : prev.alerts;
              return {
                ...prev,
                telemetry: parsed.payload.telemetry,
                updated_at: parsed.payload.updated_at,
                alerts: nextAlerts,
              };
            });
            break;

          case 'monitor:weather_refreshed':
            setRefreshing(false);
            setSession((prev) => {
              if (!prev || prev.session_id !== parsed.payload.session_id) return prev;
              return {
                ...prev,
                last_weather_check_at: parsed.payload.last_weather_check_at,
                next_weather_check_at: parsed.payload.next_weather_check_at,
                refresh_count: parsed.payload.refresh_count,
                analysis: parsed.payload.analysis,
                telemetry: parsed.payload.telemetry,
                alerts: mergeAlertsIdempotently(prev.alerts, parsed.payload.new_alerts),
              };
            });
            onAnalysisRefreshedRef.current?.(parsed.payload.analysis);
            break;

          case 'monitor:alert_acknowledged':
            setSession((prev) => {
              if (!prev || prev.session_id !== parsed.payload.session_id) return prev;
              return {
                ...prev,
                alerts: prev.alerts.map((a) =>
                  a.id === parsed.payload.alert_id
                    ? { ...a, acknowledged: true, acknowledged_at: parsed.payload.acknowledged_at }
                    : a,
                ),
              };
            });
            break;

          case 'monitor:session_stopped':
            stopGpsWatch();
            setSession((prev) => {
              if (!prev || prev.session_id !== parsed.payload.session_id) return prev;
              return {
                ...prev,
                status: 'stopped',
                next_weather_check_at: null,
                updated_at: parsed.payload.stopped_at,
              };
            });
            break;

          case 'monitor:error':
            setRefreshing(false);
            setMonitorError(parsed.payload.detail);
            break;

          default:
            break;
        }
      };

      ws.onerror = () => {
        setMonitorError('Live monitoring connection interrupted. Reconnecting…');
      };

      ws.onclose = () => {
        wsRef.current = null;
        if (activeSessionIdRef.current !== sessionId) {
          setConnectionStatus('disconnected');
          return;
        }
        setConnectionStatus('reconnecting');
        const delayMs = Math.min(8000, 1000 * 2 ** reconnectAttemptRef.current);
        reconnectAttemptRef.current += 1;
        reconnectTimerRef.current = window.setTimeout(() => {
          if (activeSessionIdRef.current === sessionId) {
            connectToSession(sessionId);
          }
        }, delayMs);
      };
    },
    [closeSocket, stopGpsWatch],
  );

  useEffect(() => {
    return () => {
      activeSessionIdRef.current = null;
      stopGpsWatch();
      closeSocket();
    };
  }, [closeSocket, stopGpsWatch]);

  const startMonitoring = useCallback(
    async (params: {
      unitId: string;
      activeRouteId: string;
      refreshIntervalSeconds: number;
      request: MonitorTripRequestInput;
      analysis: RouteAnalysisResponse;
    }) => {
      setStarting(true);
      setMonitorError(null);
      try {
        const created = await createMonitorSession({
          unit_id: params.unitId,
          active_route_id: params.activeRouteId,
          refresh_interval_seconds: params.refreshIntervalSeconds,
          request: params.request,
          analysis: params.analysis,
        });
        setSession(created);
        connectToSession(created.session_id);
      } catch (err) {
        const apiErr = err as ApiError;
        setMonitorError(apiErr.message || 'Unable to start live monitoring session.');
      } finally {
        setStarting(false);
      }
    },
    [connectToSession],
  );

  const attachToSession = useCallback(
    async (sessionId: string): Promise<MonitorSession | null> => {
      setStarting(true);
      setMonitorError(null);
      try {
        const fetched = await fetchMonitorSession(sessionId);
        setSession(fetched);
        connectToSession(fetched.session_id);
        return fetched;
      } catch (err) {
        const apiErr = err as ApiError;
        setMonitorError(apiErr.message || 'Unable to load monitoring session.');
        return null;
      } finally {
        setStarting(false);
      }
    },
    [connectToSession],
  );

  const sendTelemetry = useCallback(
    async (payload: {
      latitude?: number;
      longitude?: number;
      mile_marker?: number;
      speed_mph?: number | null;
      heading_deg?: number | null;
      source: 'gps' | 'checkin';
    }) => {
      const sid = activeSessionIdRef.current;
      if (!sid) return;

      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(
          JSON.stringify({
            action: 'telemetry:update',
            session_id: sid,
            ...payload,
          }),
        );
        return;
      }

      try {
        const updated = await postMonitorTelemetry(sid, payload);
        setSession(updated);
      } catch (err) {
        const apiErr = err as ApiError;
        setMonitorError(apiErr.message || 'Failed to update truck telemetry.');
      }
    },
    [],
  );

  const toggleLiveGps = useCallback(() => {
    if (gpsActive) {
      stopGpsWatch();
      return;
    }

    if (!('geolocation' in navigator)) {
      setGpsError('Geolocation is not supported by this browser. Use Dispatcher Position Check-In below.');
      return;
    }

    setGpsError(null);
    setGpsActive(true);

    const handlePosition = (position: GeolocationPosition) => {
      setGpsError(null);
      const speedMph =
        typeof position.coords.speed === 'number' && Number.isFinite(position.coords.speed)
          ? Math.max(0, position.coords.speed * 2.23694)
          : null;
      const headingDeg =
        typeof position.coords.heading === 'number' && Number.isFinite(position.coords.heading)
          ? position.coords.heading
          : null;
      void sendTelemetry({
        latitude: position.coords.latitude,
        longitude: position.coords.longitude,
        speed_mph: speedMph,
        heading_deg: headingDeg,
        source: 'gps',
      });
    };

    const startWatch = (highAccuracy: boolean) => {
      if (gpsWatchIdRef.current !== null) {
        navigator.geolocation.clearWatch(gpsWatchIdRef.current);
        gpsWatchIdRef.current = null;
      }

      gpsWatchIdRef.current = navigator.geolocation.watchPosition(
        handlePosition,
        (geoErr) => {
          // On desktops/laptops without a hardware GPS chip, high-accuracy often times out or fails:
          // automatically fall back to standard Wi-Fi/network geolocation before reporting an error.
          if (highAccuracy && (geoErr.code === 2 || geoErr.code === 3)) {
            startWatch(false);
            return;
          }

          if (geoErr.code === 1) {
            setGpsError(
              'Location permission was blocked by the browser or preview frame. Allow Location access in your browser site settings, or use Dispatcher Position Check-In below.',
            );
          } else if (geoErr.code === 2) {
            setGpsError(
              'Device location is currently unavailable (common on desktops without GPS). Use Dispatcher Position Check-In below.',
            );
          } else if (geoErr.code === 3) {
            setGpsError(
              'Location request timed out. Ensure OS Location Services are enabled, or use Dispatcher Position Check-In below.',
            );
          } else {
            setGpsError(geoErr.message || 'Location permission denied or unavailable.');
          }
          stopGpsWatch();
        },
        highAccuracy
          ? { enableHighAccuracy: true, maximumAge: 10_000, timeout: 10_000 }
          : { enableHighAccuracy: false, maximumAge: 60_000, timeout: 20_000 },
      );
    };

    startWatch(true);
  }, [gpsActive, sendTelemetry, stopGpsWatch]);

  const refreshWeatherNow = useCallback(async () => {
    const sid = activeSessionIdRef.current;
    if (!sid) return;
    setRefreshing(true);
    setMonitorError(null);

    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ action: 'weather:refresh', session_id: sid }));
      return;
    }

    try {
      const result = await triggerMonitorWeatherRefresh(sid);
      setSession(result.session);
      onAnalysisRefreshedRef.current?.(result.session.analysis);
    } catch (err) {
      const apiErr = err as ApiError;
      setMonitorError(apiErr.message || 'Live weather refresh failed.');
    } finally {
      setRefreshing(false);
    }
  }, []);

  const acknowledgeAlert = useCallback(async (alertId: string) => {
    const sid = activeSessionIdRef.current;
    if (!sid) return;

    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(
        JSON.stringify({ action: 'alert:acknowledge', session_id: sid, alert_id: alertId }),
      );
      return;
    }

    try {
      const updated = await acknowledgeMonitorAlert(sid, alertId);
      setSession(updated);
    } catch (err) {
      const apiErr = err as ApiError;
      setMonitorError(apiErr.message || 'Failed to acknowledge alert.');
    }
  }, []);

  const selectMonitoredRoute = useCallback((routeId: string) => {
    const sid = activeSessionIdRef.current;
    if (!sid) return;
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(
        JSON.stringify({ action: 'session:select_route', session_id: sid, route_id: routeId }),
      );
    }
  }, []);

  const stopMonitoring = useCallback(async () => {
    const sid = activeSessionIdRef.current;
    stopGpsWatch();
    if (!sid) return;

    try {
      const stopped = await stopMonitorSession(sid);
      setSession(stopped);
    } catch (err) {
      const apiErr = err as ApiError;
      setMonitorError(apiErr.message || 'Failed to stop monitoring session.');
    } finally {
      activeSessionIdRef.current = null;
      closeSocket();
    }
  }, [closeSocket, stopGpsWatch]);

  const detachMonitoring = useCallback(() => {
    activeSessionIdRef.current = null;
    stopGpsWatch();
    closeSocket();
    setSession(null);
    setMonitorError(null);
    setGpsError(null);
  }, [closeSocket, stopGpsWatch]);

  return {
    session,
    connectionStatus,
    starting,
    refreshing,
    gpsActive,
    gpsError,
    monitorError,
    startMonitoring,
    attachToSession,
    sendTelemetry,
    toggleLiveGps,
    refreshWeatherNow,
    acknowledgeAlert,
    selectMonitoredRoute,
    stopMonitoring,
    detachMonitoring,
  };
}

export function useFleetMonitorStream() {
  const [sessions, setSessions] = useState<MonitorSessionSummary[]>([]);
  const [connectionStatus, setConnectionStatus] = useState<WsConnectionStatus>('connecting');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    let ws: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let attempts = 0;

    void listMonitorSessions()
      .then((data) => {
        if (!active) return;
        setSessions(data.sessions);
        setLoading(false);
      })
      .catch(() => {
        if (!active) return;
        setLoading(false);
      });

    const connect = () => {
      if (!active) return;
      setConnectionStatus(attempts > 0 ? 'reconnecting' : 'connecting');
      ws = new WebSocket(getMonitoringWebSocketUrl());

      ws.onopen = () => {
        if (!active) return;
        attempts = 0;
        setConnectionStatus('connected');
        setError(null);
        ws?.send(JSON.stringify({ action: 'subscribe_fleet' }));
      };

      ws.onmessage = (event) => {
        if (!active) return;
        try {
          const parsed = JSON.parse(String(event.data)) as ServerMonitorEvent;
          if (parsed.event === 'monitor:fleet_snapshot') {
            setSessions(parsed.payload.sessions);
            setLoading(false);
          } else if (parsed.event === 'monitor:error') {
            setError(parsed.payload.detail);
          }
        } catch {
          // Ignore malformed frame
        }
      };

      ws.onclose = () => {
        if (!active) return;
        setConnectionStatus('reconnecting');
        const delay = Math.min(8000, 1000 * 2 ** attempts);
        attempts += 1;
        reconnectTimer = window.setTimeout(connect, delay);
      };
    };

    connect();

    return () => {
      active = false;
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
      }
      if (ws) {
        ws.onclose = null;
        ws.close();
      }
    };
  }, []);

  return { sessions, connectionStatus, loading, error };
}
