import { ArrowRight, Bell, Radio } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { useFleetMonitorStream } from '../hooks/useLiveMonitoring';
import { formatIsoTimestamp, formatMiles, formatWeightLbs } from '../utils/formatters';
import { getRiskPresentation } from '../utils/riskStyles';

export function LiveMonitorPage() {
  const { sessions, connectionStatus, loading, error } = useFleetMonitorStream();
  const navigate = useNavigate();

  const activeCount = sessions.filter((s) => s.status === 'active').length;

  return (
    <div className="max-w-6xl space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-navy-900">Live Fleet Monitor</h1>
          <p className="mt-1 text-sm text-slate-600">
            Real-time WebSocket dispatch board syncing active truck locations, scheduled Open-Meteo weather checks, and corridor hazard alerts across all connected screens.
          </p>
        </div>

        <div className="flex items-center gap-2 text-xs font-medium text-slate-600 shrink-0">
          <span
            className={`w-2 h-2 rounded-full ${
              connectionStatus === 'connected'
                ? 'bg-emerald-500'
                : connectionStatus === 'reconnecting' || connectionStatus === 'connecting'
                  ? 'bg-amber-500'
                  : 'bg-rose-500'
            }`}
            aria-hidden="true"
          />
          <span>
            {connectionStatus === 'connected'
              ? `WebSocket Connected · ${activeCount} active`
              : connectionStatus === 'reconnecting'
                ? 'Reconnecting…'
                : 'Connecting…'}
          </span>
        </div>
      </div>

      {error && (
        <div role="alert" className="bg-rose-50 border border-rose-200 rounded-xl px-4 py-3 text-xs text-rose-800">
          {error}
        </div>
      )}

      {loading ? (
        <div className="bg-white border border-slate-200 rounded-xl p-8 text-sm text-slate-500">
          Connecting to real-time monitoring stream…
        </div>
      ) : sessions.length === 0 ? (
        <section className="bg-white border border-slate-200 rounded-xl p-8 sm:p-10 space-y-4">
          <div className="w-10 h-10 rounded-lg bg-teal-50 border border-teal-100 flex items-center justify-center text-teal-700">
            <Radio className="w-5 h-5" />
          </div>
          <div className="space-y-1.5">
            <h2 className="text-base font-semibold text-navy-900">No active monitored trips</h2>
            <p className="text-sm text-slate-600 max-w-lg leading-relaxed">
              Analyze any live freight corridor on the Route Dashboard and click{' '}
              <strong className="font-semibold text-navy-900">Start Live Monitoring</strong> to stream truck telemetry and scheduled weather updates here in real time.
            </p>
          </div>
          <div className="pt-2">
            <Link
              to="/dashboard"
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-teal-700 rounded-lg hover:bg-teal-600 transition-colors"
            >
              <span>Open Route Dashboard</span>
              <ArrowRight className="w-4 h-4" />
            </Link>
          </div>
        </section>
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100 overflow-hidden">
          {sessions.map((item) => {
            const currentRisk = getRiskPresentation(item.current_risk);
            const corridorRisk = getRiskPresentation(item.highest_corridor_risk);

            return (
              <div
                key={item.session_id}
                className="p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 hover:bg-slate-50/70 transition-colors"
              >
                <div className="space-y-2 min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs">
                    <span className="font-mono font-bold text-navy-900">{item.unit_id}</span>
                    <span className="text-slate-300" aria-hidden="true">
                      ·
                    </span>
                    <span
                      className={`font-medium ${
                        item.status === 'active' ? 'text-teal-700' : 'text-slate-500'
                      }`}
                    >
                      {item.status === 'active' ? 'Active Monitoring' : 'Stopped'}
                    </span>
                    <span className="text-slate-300" aria-hidden="true">
                      ·
                    </span>
                    <span className="font-mono tabular-nums text-slate-500">
                      {formatWeightLbs(item.load_weight_lbs)}
                    </span>
                    <span className="text-slate-300" aria-hidden="true">
                      ·
                    </span>
                    <span className="font-mono tabular-nums text-slate-500">
                      Last check {formatIsoTimestamp(item.last_weather_check_at)}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-baseline gap-x-2">
                    <h2 className="text-base font-semibold text-navy-900">
                      {item.origin_label} → {item.destination_label}
                    </h2>
                    <span className="text-xs text-slate-500">via {item.active_route_summary}</span>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs">
                    <span className="font-mono tabular-nums text-slate-700">
                      Mile {item.mile_marker.toFixed(1)} / {formatMiles(item.total_miles)} (
                      {item.progress_percent.toFixed(0)}%)
                    </span>
                    <span className="font-medium" style={{ color: currentRisk.swatchHex }}>
                      Zone: {currentRisk.label}
                    </span>
                    <span className="font-medium" style={{ color: corridorRisk.swatchHex }}>
                      Peak Corridor: {corridorRisk.label}
                    </span>
                    {item.unacknowledged_alerts > 0 && (
                      <span className="inline-flex items-center gap-1 font-semibold text-amber-800">
                        <Bell className="w-3.5 h-3.5" />
                        {item.unacknowledged_alerts} alert{item.unacknowledged_alerts === 1 ? '' : 's'}
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-3 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      navigate('/dashboard', {
                        state: { attachSessionId: item.session_id },
                      })
                    }
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-navy-900 rounded-lg hover:bg-navy-800 transition-colors whitespace-nowrap"
                  >
                    <span>Open Live Map</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
