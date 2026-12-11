import { AlertOctagon, CheckCircle2, ShieldAlert } from 'lucide-react';
import type { RouteAnalysisResponse } from '../../types/analysis';
import {
  formatArrivalTime,
  formatDuration,
  formatMiles,
  formatRiskScore,
  formatWeightLbs,
} from '../../utils/formatters';

interface RecommendationBannerProps {
  analysis: RouteAnalysisResponse;
}

export function RecommendationBanner({ analysis }: RecommendationBannerProps) {
  const { recommendation, routes, trip_parameters } = analysis;
  const { origin, destination, departure_time, load_weight_lbs, checkpoint_interval_miles } =
    trip_parameters;
  const recommendedRoute = recommendation.recommended_route_id
    ? routes.find((r) => r.route_id === recommendation.recommended_route_id) ?? null
    : null;

  if (recommendation.all_routes_unsafe || !recommendedRoute) {
    return (
      <section
        aria-label="Route Safety Advisory"
        role="alert"
        className="bg-red-50 border border-red-300 rounded-xl p-5 sm:p-6 space-y-4"
      >
        <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <AlertOctagon className="w-5 h-5 text-red-800 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p className="text-xs font-semibold text-red-900">
                No Safe Route Available · All Corridors Flagged No Travel
              </p>
              <h2 className="text-lg font-bold text-red-950">
                Delay Dispatch — {origin.short_name} to {destination.short_name}
              </h2>
              <p className="text-sm text-red-900/90 max-w-3xl leading-relaxed">
                {recommendation.safety_advisory ?? recommendation.recommendation_reason}
              </p>
            </div>
          </div>

          <div className="text-xs text-red-900/80 font-mono tabular-nums shrink-0 lg:text-right">
            <div>Load: {formatWeightLbs(load_weight_lbs)}</div>
            <div>{routes.length} routes evaluated</div>
          </div>
        </div>
      </section>
    );
  }

  const hasCaution =
    recommendedRoute.safety_status === 'high_caution' ||
    recommendedRoute.safety_status === 'moderate_caution';

  return (
    <section
      aria-label="Recommended Route Summary"
      className={`rounded-xl border p-5 sm:p-6 ${
        hasCaution
          ? 'bg-amber-50/40 border-amber-200'
          : 'bg-teal-50/50 border-teal-200'
      }`}
    >
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-5">
        <div className="space-y-1.5 min-w-0">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-medium">
            {hasCaution ? (
              <ShieldAlert className="w-4 h-4 text-amber-700 shrink-0" />
            ) : (
              <CheckCircle2 className="w-4 h-4 text-teal-700 shrink-0" />
            )}
            <span className={hasCaution ? 'text-amber-800' : 'text-teal-800'}>
              Recommended Route
            </span>
            <span className="text-slate-300" aria-hidden="true">
              ·
            </span>
            <span className="text-slate-600">
              {origin.short_name} to {destination.short_name}
            </span>
            <span className="text-slate-300" aria-hidden="true">
              ·
            </span>
            <span className="font-mono tabular-nums text-slate-600">
              {formatWeightLbs(load_weight_lbs)}
            </span>
          </div>

          <h2 className="text-xl font-bold tracking-tight text-navy-900">
            {recommendedRoute.summary}
          </h2>

          <p className="text-sm text-slate-700 max-w-3xl leading-relaxed">
            {recommendation.recommendation_reason}
          </p>
        </div>

        <dl className="grid grid-cols-2 sm:grid-cols-4 gap-x-6 gap-y-3 pt-4 xl:pt-0 border-t xl:border-t-0 xl:border-l border-slate-200/80 xl:pl-6 shrink-0">
          <div>
            <dt className="text-xs text-slate-500">Distance</dt>
            <dd className="mt-0.5 text-sm font-mono tabular-nums font-semibold text-navy-900">
              {formatMiles(recommendedRoute.distance_miles)}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-slate-500">Duration</dt>
            <dd className="mt-0.5 text-sm font-mono tabular-nums font-semibold text-navy-900">
              {formatDuration(recommendedRoute.duration_seconds)}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-slate-500">Est. Arrival</dt>
            <dd className="mt-0.5 text-sm font-mono tabular-nums font-semibold text-navy-900">
              {formatArrivalTime(departure_time, recommendedRoute.duration_seconds)}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-slate-500">Avg Risk</dt>
            <dd className="mt-0.5 text-sm font-mono tabular-nums font-semibold text-navy-900">
              {formatRiskScore(recommendedRoute.risk_summary.average_risk_score)}
            </dd>
          </div>
        </dl>
      </div>

      <div className="mt-4 pt-3.5 border-t border-slate-200/70 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
        <span>
          Ranking priority: No Travel gate → Fewest Severe miles → Fewest High miles → Lowest avg risk → Shortest duration
        </span>
        <span className="font-mono tabular-nums">
          {routes.length} {routes.length === 1 ? 'route' : 'routes'} · Every {checkpoint_interval_miles} mi
        </span>
      </div>
    </section>
  );
}
