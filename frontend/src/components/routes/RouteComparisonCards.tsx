import {
  AlertOctagon,
  AlertTriangle,
  CheckCircle2,
  Clock,
  ShieldCheck,
} from 'lucide-react';
import type { AnalyzedRoute } from '../../types/analysis';
import type { RiskLevel } from '../../types/api';
import {
  formatArrivalTime,
  formatDuration,
  formatMiles,
  formatRiskScore,
} from '../../utils/formatters';
import { getRiskPresentation, getSafetyStatusPresentation } from '../../utils/riskStyles';

interface RouteComparisonCardsProps {
  routes: AnalyzedRoute[];
  departureTime: string;
  selectedRouteId: string | null;
  onSelectRoute: (routeId: string) => void;
}

const RISK_ORDER: RiskLevel[] = ['low', 'moderate', 'high', 'severe', 'no_travel'];

export function RouteComparisonCards({
  routes,
  departureTime,
  selectedRouteId,
  onSelectRoute,
}: RouteComparisonCardsProps) {
  return (
    <section aria-label="Route Comparison" className="space-y-3">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold text-navy-900">Route Comparison</h2>
          <p className="text-xs text-slate-500">
            Select any route option to inspect its weather breakdown, map corridor, and checkpoint schedule.
          </p>
        </div>
        {routes.length < 3 && (
          <p className="text-xs text-slate-500">
            Routing provider returned {routes.length} real highway{' '}
            {routes.length === 1 ? 'corridor' : 'corridors'} (no synthetic alternatives fabricated).
          </p>
        )}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
        {routes.map((route) => {
          const isSelected = route.route_id === selectedRouteId;
          const safety = getSafetyStatusPresentation(route.safety_status);
          const totalRiskMiles =
            route.risk_summary.low_risk_miles +
            route.risk_summary.moderate_risk_miles +
            route.risk_summary.high_risk_miles +
            route.risk_summary.severe_risk_miles +
            route.risk_summary.no_travel_miles;

          return (
            <button
              key={route.route_id}
              type="button"
              onClick={() => onSelectRoute(route.route_id)}
              aria-pressed={isSelected}
              className={`text-left bg-white rounded-xl border p-5 flex flex-col justify-between gap-4 transition-all focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700 ${
                isSelected
                  ? 'border-teal-600 ring-2 ring-teal-600/20'
                  : route.is_recommended
                    ? 'border-teal-300 hover:border-teal-500'
                    : !route.is_safe_to_travel
                      ? 'border-red-200 hover:border-red-400'
                      : 'border-slate-200 hover:border-slate-300'
              }`}
            >
              <div className="space-y-4 w-full">
                {/* Header Row */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="inline-flex items-center gap-1.5 font-medium">
                      <span className="font-mono tabular-nums text-slate-500">
                        Rank {route.rank}
                      </span>
                      {route.is_recommended && (
                        <>
                          <span className="text-slate-300" aria-hidden="true">
                            ·
                          </span>
                          <span className="inline-flex items-center gap-1 font-semibold text-teal-700">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Recommended
                          </span>
                        </>
                      )}
                    </span>

                    <span
                      className={`inline-flex items-center gap-1 font-semibold whitespace-nowrap ${safety.textClass}`}
                    >
                      {route.safety_status === 'unsafe_no_travel' ? (
                        <AlertOctagon className="w-3.5 h-3.5" />
                      ) : route.safety_status === 'safe' ? (
                        <ShieldCheck className="w-3.5 h-3.5" />
                      ) : (
                        <AlertTriangle className="w-3.5 h-3.5" />
                      )}
                      {safety.shortLabel}
                    </span>
                  </div>

                  <h3 className="text-base font-bold text-navy-900 leading-snug">
                    {route.summary}
                  </h3>
                </div>

                {/* No Travel Warning */}
                {!route.is_safe_to_travel && (
                  <div className="rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-900 flex items-start gap-2">
                    <AlertOctagon className="w-4 h-4 text-red-700 shrink-0 mt-0.5" />
                    <span>
                      <strong>No Travel Warning:</strong>{' '}
                      {route.risk_summary.no_travel_checkpoint_count}{' '}
                      {route.risk_summary.no_travel_checkpoint_count === 1
                        ? 'checkpoint'
                        : 'checkpoints'}{' '}
                      ({formatMiles(route.risk_summary.no_travel_miles)}) exceed safety limits.
                    </span>
                  </div>
                )}

                {/* Primary Trip Stats */}
                <div className="grid grid-cols-3 gap-3 py-3 border-y border-slate-100">
                  <div>
                    <div className="text-[11px] text-slate-500">Distance</div>
                    <div className="mt-0.5 text-sm font-mono tabular-nums font-semibold text-navy-900">
                      {formatMiles(route.distance_miles)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500">Duration</div>
                    <div className="mt-0.5 text-sm font-mono tabular-nums font-semibold text-navy-900">
                      {formatDuration(route.duration_seconds)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500">Est. Arrival</div>
                    <div className="mt-0.5 text-xs font-mono tabular-nums font-semibold text-navy-900 leading-5">
                      {formatArrivalTime(departureTime, route.duration_seconds)}
                    </div>
                  </div>
                </div>

                {/* Risk Exposure Breakdown */}
                <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-slate-500">Severe Miles</dt>
                    <dd
                      className={`font-mono tabular-nums font-semibold ${
                        route.risk_summary.severe_risk_miles > 0 ? 'text-rose-700' : 'text-navy-900'
                      }`}
                    >
                      {formatMiles(route.risk_summary.severe_risk_miles)}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-slate-500">High-Risk Miles</dt>
                    <dd
                      className={`font-mono tabular-nums font-semibold ${
                        route.risk_summary.high_risk_miles > 0 ? 'text-orange-700' : 'text-navy-900'
                      }`}
                    >
                      {formatMiles(route.risk_summary.high_risk_miles)}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-slate-500">Average Risk</dt>
                    <dd className="font-mono tabular-nums font-semibold text-navy-900">
                      {formatRiskScore(route.risk_summary.average_risk_score)}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-slate-500">Risky Checkpoints</dt>
                    <dd className="font-mono tabular-nums font-semibold text-navy-900">
                      {route.risk_summary.risky_checkpoint_count} / {route.checkpoint_count}
                    </dd>
                  </div>
                </dl>

                {/* Proportional Risk Distribution Strip */}
                {totalRiskMiles > 0 && (
                  <div className="space-y-1.5">
                    <div
                      className="h-2 w-full rounded-full overflow-hidden flex bg-slate-100"
                      aria-label="Route mileage risk distribution"
                    >
                      {RISK_ORDER.map((level) => {
                        const miles = route.risk_summary.miles_by_risk[level] ?? 0;
                        if (miles <= 0) return null;
                        const pct = (miles / totalRiskMiles) * 100;
                        const pres = getRiskPresentation(level);
                        return (
                          <div
                            key={level}
                            style={{ width: `${pct}%`, backgroundColor: pres.swatchHex }}
                            title={`${pres.label}: ${formatMiles(miles)}`}
                          />
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              {/* Footer Delta */}
              <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-2 text-xs">
                <span className="text-slate-600 line-clamp-2">
                  {route.comparison_vs_recommended.summary}
                </span>
                <span className="inline-flex items-center gap-1 font-medium text-teal-700 whitespace-nowrap shrink-0">
                  {isSelected ? (
                    'Inspecting'
                  ) : (
                    <>
                      <Clock className="w-3 h-3" />
                      Inspect
                    </>
                  )}
                </span>
              </div>
            </button>
          );
        })}
      </div>
    </section>
  );
}
