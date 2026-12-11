import { useEffect, useState } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  Bell,
  Check,
  LocateFixed,
  MapPin,
  Radio,
  RefreshCw,
  Square,
} from 'lucide-react';
import type { WsConnectionStatus } from '../../hooks/useLiveMonitoring';
import type { AnalyzedRoute, RouteAnalysisResponse } from '../../types/analysis';
import type { MonitorSession, MonitorTripRequestInput } from '../../types/monitoring';
import { formatDuration, formatIsoTimestamp, formatMiles } from '../../utils/formatters';
import { getRiskPresentation } from '../../utils/riskStyles';

interface LiveMonitoringPanelProps {
  analysis: RouteAnalysisResponse;
  activeRoute: AnalyzedRoute;
  tripRequest: MonitorTripRequestInput | null;
  isDemoMode: boolean;
  session: MonitorSession | null;
  connectionStatus: WsConnectionStatus;
  starting: boolean;
  refreshing: boolean;
  gpsActive: boolean;
  gpsError: string | null;
  monitorError: string | null;
  onStartMonitoring: (params: {
    unitId: string;
    activeRouteId: string;
    refreshIntervalSeconds: number;
    request: MonitorTripRequestInput;
    analysis: RouteAnalysisResponse;
  }) => Promise<void>;
  onRefreshWeather: () => Promise<void>;
  onToggleLiveGps: () => void;
  onRecordCheckIn: (mileMarker: number, speedMph: number | null) => Promise<void>;
  onAcknowledgeAlert: (alertId: string) => Promise<void>;
  onStopMonitoring: () => Promise<void>;
  onJumpToCheckpoint: (checkpointIndex: number) => void;
}

const REFRESH_OPTIONS = [
  { label: 'Every 1 min', seconds: 60 },
  { label: 'Every 5 min', seconds: 300 },
  { label: 'Every 15 min', seconds: 900 },
] as const;

export function LiveMonitoringPanel({
  analysis,
  activeRoute,
  tripRequest,
  isDemoMode,
  session,
  connectionStatus,
  starting,
  refreshing,
  gpsActive,
  gpsError,
  monitorError,
  onStartMonitoring,
  onRefreshWeather,
  onToggleLiveGps,
  onRecordCheckIn,
  onAcknowledgeAlert,
  onStopMonitoring,
  onJumpToCheckpoint,
}: LiveMonitoringPanelProps) {
  const [unitId, setUnitId] = useState('UNIT-408');
  const [refreshSeconds, setRefreshSeconds] = useState<number>(300);
  const [checkInMile, setCheckInMile] = useState<number>(0);
  const [checkInSpeed, setCheckInSpeed] = useState<string>('58');

  useEffect(() => {
    if (session) {
      setCheckInMile(Math.round(session.telemetry.mile_marker));
    } else {
      setCheckInMile(0);
    }
  }, [session?.session_id, session?.telemetry.mile_marker]);

  const effectiveRequest: MonitorTripRequestInput = tripRequest ?? {
    origin: analysis.trip_parameters.origin.label,
    destination: analysis.trip_parameters.destination.label,
    departure_time: analysis.trip_parameters.departure_time,
    load_weight_lbs: analysis.trip_parameters.load_weight_lbs,
    checkpoint_interval_miles: analysis.trip_parameters.checkpoint_interval_miles,
  };

  const handleStart = () => {
    void onStartMonitoring({
      unitId: unitId.trim() || 'UNIT-408',
      activeRouteId: activeRoute.route_id,
      refreshIntervalSeconds: refreshSeconds,
      request: effectiveRequest,
      analysis,
    });
  };

  const handleCheckInSubmit = () => {
    const parsedSpeed = checkInSpeed.trim() === '' ? null : Number(checkInSpeed);
    void onRecordCheckIn(
      checkInMile,
      parsedSpeed !== null && Number.isFinite(parsedSpeed) ? parsedSpeed : null,
    );
  };

  // Inactive / Ready-to-Monitor state
  if (!session || session.status === 'stopped') {
    return (
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-sm font-semibold text-navy-900">
              <Radio className="w-4 h-4 text-teal-700 shrink-0" />
              <h2>Real-Time Trip Monitoring</h2>
            </div>
            <p className="text-xs text-slate-600 max-w-2xl leading-relaxed">
              {isDemoMode
                ? 'Run any live trip above to enable WebSocket real-time weather monitoring, browser GPS tracking, and live hazard alerts.'
                : 'Open a live WebSocket monitoring session to track truck progress along this corridor, re-poll live Open-Meteo forecasts on a schedule, and receive immediate hazard alerts.'}
            </p>
          </div>

          {!isDemoMode && (
            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <label className="sr-only" htmlFor="monitor-unit-id">
                Truck unit ID
              </label>
              <input
                id="monitor-unit-id"
                type="text"
                value={unitId}
                onChange={(e) => setUnitId(e.target.value)}
                maxLength={24}
                placeholder="UNIT-408"
                className="w-28 px-3 py-2 text-xs font-mono font-medium text-navy-900 bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
              />

              <label className="sr-only" htmlFor="monitor-refresh-interval">
                Forecast refresh interval
              </label>
              <select
                id="monitor-refresh-interval"
                value={refreshSeconds}
                onChange={(e) => setRefreshSeconds(Number(e.target.value))}
                className="px-3 py-2 text-xs font-medium text-navy-900 bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
              >
                {REFRESH_OPTIONS.map((opt) => (
                  <option key={opt.seconds} value={opt.seconds}>
                    {opt.label}
                  </option>
                ))}
              </select>

              <button
                type="button"
                disabled={starting}
                onClick={handleStart}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-teal-700 rounded-lg hover:bg-teal-600 disabled:opacity-60 transition-colors whitespace-nowrap"
              >
                <Radio className="w-3.5 h-3.5" />
                <span>{starting ? 'Starting Stream…' : 'Start Live Monitoring'}</span>
              </button>
            </div>
          )}
        </div>

        {session?.status === 'stopped' && (
          <p className="text-xs text-slate-500 pt-2 border-t border-slate-100">
            Previous session ({session.unit_id}) stopped at {formatIsoTimestamp(session.updated_at)}.
          </p>
        )}

        {monitorError && (
          <p role="alert" className="text-xs text-rose-700 font-medium">
            {monitorError}
          </p>
        )}
      </section>
    );
  }

  const riskPres = getRiskPresentation(session.telemetry.current_risk);
  const unacknowledgedCount = session.alerts.filter((a) => !a.acknowledged).length;

  return (
    <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
      {/* Live Stream Header Bar */}
      <div className="px-5 py-4 bg-navy-950 text-white flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 min-w-0">
          <div className="inline-flex items-center gap-2 text-sm font-semibold">
            <span
              className={`w-2 h-2 rounded-full shrink-0 ${
                connectionStatus === 'connected'
                  ? 'bg-emerald-400'
                  : connectionStatus === 'reconnecting' || connectionStatus === 'connecting'
                    ? 'bg-amber-400'
                    : 'bg-rose-400'
              }`}
              aria-hidden="true"
            />
            <span className="font-mono">{session.unit_id}</span>
            <span className="text-slate-400 font-normal">·</span>
            <span className="text-xs font-medium text-teal-300">
              {connectionStatus === 'connected'
                ? 'Live WebSocket Connected'
                : connectionStatus === 'reconnecting'
                  ? 'Reconnecting WebSocket…'
                  : connectionStatus === 'connecting'
                    ? 'Connecting WebSocket…'
                    : 'Disconnected'}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-x-2 text-xs text-slate-300">
            <span>{activeRoute.summary}</span>
            <span className="text-slate-600" aria-hidden="true">
              ·
            </span>
            <span className="font-mono tabular-nums">
              Last check: {formatIsoTimestamp(session.last_weather_check_at)}
            </span>
            {session.next_weather_check_at && (
              <>
                <span className="text-slate-600" aria-hidden="true">
                  ·
                </span>
                <span className="font-mono tabular-nums">
                  Next: {formatIsoTimestamp(session.next_weather_check_at)}
                </span>
              </>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={refreshing}
            onClick={() => void onRefreshWeather()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-navy-800 border border-white/15 rounded-lg hover:bg-navy-700 disabled:opacity-60 transition-colors whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            <span>{refreshing ? 'Checking Open-Meteo…' : 'Check Live Weather Now'}</span>
          </button>

          <button
            type="button"
            onClick={onToggleLiveGps}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
              gpsActive
                ? 'bg-teal-600 text-white border-teal-400 hover:bg-teal-500'
                : 'bg-navy-800 text-slate-100 border-white/15 hover:bg-navy-700'
            }`}
          >
            <LocateFixed className="w-3.5 h-3.5" />
            <span>{gpsActive ? 'Stop Live GPS' : 'Share Live GPS'}</span>
          </button>

          <button
            type="button"
            onClick={() => void onStopMonitoring()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-rose-200 bg-rose-950/60 border border-rose-500/35 rounded-lg hover:bg-rose-900/70 transition-colors whitespace-nowrap"
          >
            <Square className="w-3 h-3 fill-current" />
            <span>Stop</span>
          </button>
        </div>
      </div>

      {/* Real-Time Telemetry Strip */}
      <div className="px-5 py-4 grid grid-cols-2 lg:grid-cols-4 gap-4 border-b border-slate-100">
        <div>
          <p className="text-[11px] font-medium text-slate-500">Corridor Progress</p>
          <p className="mt-1 font-mono text-base font-bold text-navy-900 tabular-nums">
            Mile {session.telemetry.mile_marker.toFixed(1)}{' '}
            <span className="text-xs font-normal text-slate-500">
              ({session.telemetry.progress_percent.toFixed(1)}%)
            </span>
          </p>
          <div className="mt-1.5 h-1.5 w-full bg-slate-100 rounded-full overflow-hidden">
            <div
              className="h-full bg-teal-600 transition-all duration-200"
              style={{ width: `${Math.min(100, Math.max(0, session.telemetry.progress_percent))}%` }}
            />
          </div>
        </div>

        <div>
          <p className="text-[11px] font-medium text-slate-500">Remaining Haul</p>
          <p className="mt-1 font-mono text-base font-bold text-navy-900 tabular-nums">
            {formatMiles(session.telemetry.remaining_miles)}
          </p>
          <p className="text-xs text-slate-500 font-mono tabular-nums">
            Est. {formatDuration(session.telemetry.remaining_duration_seconds)} remaining
          </p>
        </div>

        <div>
          <p className="text-[11px] font-medium text-slate-500">Current Zone Risk</p>
          <p
            className="mt-1 text-base font-bold"
            style={{ color: riskPres.swatchHex }}
          >
            {riskPres.label}
          </p>
          <button
            type="button"
            onClick={() => onJumpToCheckpoint(session.telemetry.nearest_checkpoint_index)}
            className="text-xs text-teal-700 hover:text-teal-600 font-medium"
          >
            Inspect Checkpoint #{session.telemetry.nearest_checkpoint_index + 1}
          </button>
        </div>

        <div>
          <p className="text-[11px] font-medium text-slate-500">Position Telemetry</p>
          <p className="mt-1 font-mono text-sm font-semibold text-navy-900 tabular-nums">
            {session.telemetry.speed_mph !== null
              ? `${session.telemetry.speed_mph.toFixed(0)} mph`
              : 'Stationary'}
            {' · '}
            <span className="capitalize text-slate-600 font-sans font-medium">
              {session.telemetry.source === 'gps'
                ? 'Live GPS'
                : session.telemetry.source === 'checkin'
                  ? 'Check-In'
                  : 'Origin'}
            </span>
          </p>
          <p className="text-[11px] font-mono text-slate-500 tabular-nums">
            {session.telemetry.latitude.toFixed(4)}, {session.telemetry.longitude.toFixed(4)}
          </p>
        </div>
      </div>

      {/* Dispatcher Milepost Check-In Bar (Real server-authoritative mutation broadcast to all clients) */}
      <div className="px-5 py-3 bg-slate-50/70 border-b border-slate-100 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-xs text-slate-600">
          <MapPin className="w-3.5 h-3.5 text-teal-700 shrink-0" />
          <span className="font-medium text-navy-900">Dispatcher Position Check-In</span>
          <span className="text-slate-400">·</span>
          <span>Broadcast truck milepost across all open dispatch screens</span>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-2">
            <label htmlFor="checkin-mile-slider" className="text-xs font-mono text-slate-700 tabular-nums whitespace-nowrap">
              Mile {checkInMile} / {Math.round(activeRoute.distance_miles)}
            </label>
            <input
              id="checkin-mile-slider"
              type="range"
              min={0}
              max={Math.max(1, Math.round(activeRoute.distance_miles))}
              step={1}
              value={checkInMile}
              onChange={(e) => setCheckInMile(Number(e.target.value))}
              className="w-32 sm:w-44 accent-teal-700 cursor-pointer"
            />
          </div>

          <div className="flex items-center gap-1.5">
            <label htmlFor="checkin-speed-input" className="text-xs text-slate-500">
              Speed
            </label>
            <input
              id="checkin-speed-input"
              type="number"
              min={0}
              max={85}
              value={checkInSpeed}
              onChange={(e) => setCheckInSpeed(e.target.value)}
              className="w-16 px-2 py-1 text-xs font-mono tabular-nums bg-white border border-slate-300 rounded-md text-navy-900"
            />
            <span className="text-xs text-slate-500">mph</span>
          </div>

          <button
            type="button"
            onClick={handleCheckInSubmit}
            className="px-3 py-1.5 text-xs font-semibold text-white bg-navy-900 rounded-lg hover:bg-navy-800 transition-colors whitespace-nowrap"
          >
            Record Check-In
          </button>
        </div>
      </div>

      {/* Errors if any */}
      {(gpsError || monitorError) && (
        <div
          role="alert"
          className="px-5 py-2.5 bg-rose-50 border-b border-rose-200 text-xs text-rose-800 flex flex-wrap gap-4"
        >
          {gpsError && <span>GPS: {gpsError}</span>}
          {monitorError && <span>Stream: {monitorError}</span>}
        </div>
      )}

      {/* Real-Time Alert Feed */}
      <div className="px-5 py-3.5 space-y-2.5">
        <div className="flex items-center justify-between gap-2 text-xs">
          <div className="inline-flex items-center gap-1.5 font-semibold text-navy-900">
            <Bell className="w-3.5 h-3.5 text-teal-700" />
            <span>Live Monitoring Alerts</span>
            <span className="text-slate-400 font-normal">·</span>
            <span className="font-mono tabular-nums text-slate-600 font-normal">
              {unacknowledgedCount} unacknowledged
            </span>
          </div>
          <span className="text-[11px] font-mono tabular-nums text-slate-500">
            Forecast checks: {session.refresh_count} · Dispatch clients: {Math.max(1, session.connected_clients)}
          </span>
        </div>

        <ul className="divide-y divide-slate-100 max-h-48 overflow-y-auto">
          {session.alerts.slice(0, 8).map((alert) => {
            const isCritical = alert.severity === 'critical';
            const isWarning = alert.severity === 'warning';
            return (
              <li
                key={alert.id}
                className={`py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs ${
                  alert.acknowledged ? 'opacity-65' : ''
                }`}
              >
                <div className="flex items-start gap-2.5 min-w-0">
                  {isCritical ? (
                    <AlertOctagon className="w-4 h-4 text-red-700 shrink-0 mt-0.5" />
                  ) : isWarning ? (
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  ) : (
                    <Radio className="w-4 h-4 text-teal-700 shrink-0 mt-0.5" />
                  )}
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-x-2">
                      <span
                        className={`font-semibold ${
                          isCritical
                            ? 'text-red-900'
                            : isWarning
                              ? 'text-amber-900'
                              : 'text-navy-900'
                        }`}
                      >
                        {alert.title}
                      </span>
                      <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                        {formatIsoTimestamp(alert.created_at)}
                      </span>
                    </div>
                    <p className="text-slate-600 mt-0.5 leading-snug">{alert.message}</p>
                  </div>
                </div>

                {!alert.acknowledged ? (
                  <button
                    type="button"
                    onClick={() => void onAcknowledgeAlert(alert.id)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-navy-900 bg-white border border-slate-300 rounded-md hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 self-start sm:self-center"
                  >
                    <Check className="w-3 h-3" />
                    <span>Acknowledge</span>
                  </button>
                ) : (
                  <span className="text-[11px] text-slate-400 whitespace-nowrap shrink-0">
                    Acknowledged
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}
