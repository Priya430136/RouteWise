import { ArrowRight, CheckCircle2, Clock, RotateCcw, Scale, ShieldAlert, Sparkles } from 'lucide-react';
import type { AnalyzedRoute, RouteAnalysisResponse, SafetyStatus } from '../../types/analysis';
import type { DepartureWindowAnalysis, ForecastSliderMode } from '../../utils/forecastProjection';
import { formatIsoTimestamp, formatWeightLbs } from '../../utils/formatters';

interface DecisionIntelligenceBarProps {
  baseAnalysis: RouteAnalysisResponse;
  effectiveAnalysis: RouteAnalysisResponse;
  activeRoute: AnalyzedRoute;
  plannedLoadWeightLbs: number;
  effectiveLoadWeightLbs: number;
  forecastHour: number;
  forecastMode: ForecastSliderMode;
  departureWindows: DepartureWindowAnalysis | null;
  onSimulatedWeightChange: (weightLbs: number) => void;
  onResetSimulatedWeight: () => void;
  onApplyDepartureWindow: (hourOffset: number) => void;
}

const WEIGHT_PRESETS = [
  { label: '25k', value: 25_000, title: 'Light load (below both wind escalation thresholds)' },
  { label: '30k', value: 30_000, title: 'Exact 30,000 lb boundary (no >30k escalation yet)' },
  { label: '35k', value: 35_000, title: '>30,000 lb rule active (45–54 mph wind → No Travel)' },
  { label: '40k', value: 40_000, title: 'Exact 40,000 lb boundary (no >40k escalation yet)' },
  { label: '45k', value: 45_000, title: '>40,000 lb rule active (35–44 mph wind → Severe)' },
  { label: '80k', value: 80_000, title: 'Standard Class 8 max gross weight (80,000 lb)' },
] as const;

const SAFETY_BAR_CLASSES: Record<SafetyStatus, string> = {
  safe: 'bg-emerald-500 hover:bg-emerald-600',
  moderate_caution: 'bg-amber-400 hover:bg-amber-500',
  high_caution: 'bg-orange-500 hover:bg-orange-600',
  unsafe_no_travel: 'bg-red-600 hover:bg-red-700',
};

const SAFETY_TEXT: Record<SafetyStatus, string> = {
  safe: 'Safe',
  moderate_caution: 'Moderate Caution',
  high_caution: 'High Caution',
  unsafe_no_travel: 'No Travel',
};

export function DecisionIntelligenceBar({
  baseAnalysis,
  effectiveAnalysis,
  activeRoute,
  plannedLoadWeightLbs,
  effectiveLoadWeightLbs,
  forecastHour,
  forecastMode,
  departureWindows,
  onSimulatedWeightChange,
  onResetSimulatedWeight,
  onApplyDepartureWindow,
}: DecisionIntelligenceBarProps) {
  const isWeightSimulated = Math.abs(effectiveLoadWeightLbs - plannedLoadWeightLbs) >= 1;
  const sliderMax = Math.max(80_000, Math.min(120_000, Math.ceil(plannedLoadWeightLbs / 10_000) * 10_000));
  const tick30Pct = (30_000 / sliderMax) * 100;
  const tick40Pct = (40_000 / sliderMax) * 100;

  // Count active load-weight rule escalations on the selected route
  const escalatedCount = activeRoute.checkpoints.filter(
    (cp) =>
      cp.risk.load_rule_applied !== null &&
      cp.risk.load_rule_applied.rule_id !== 'wind_55_plus_any_load',
  ).length;
  const noTravelLoadEscalations = activeRoute.checkpoints.filter(
    (cp) => cp.risk.load_rule_applied?.rule_id === 'wind_45_to_54_load_over_30000',
  ).length;

  const recommendationShiftedByWeight =
    isWeightSimulated &&
    baseAnalysis.recommendation.recommended_route_id !==
      effectiveAnalysis.recommendation.recommended_route_id;

  const isViewingOptimal =
    departureWindows !== null &&
    forecastMode === 'shifted_eta' &&
    forecastHour === departureWindows.optimalWindow.hourOffset;

  return (
    <section
      aria-label="Decision intelligence controls"
      className="grid grid-cols-1 lg:grid-cols-2 gap-4"
    >
      {/* 1. Live Load-Weight "What-If" Sensitivity Simulator */}
      <div className="bg-white border border-slate-200 rounded-xl shadow-xs p-4 sm:p-5 flex flex-col justify-between gap-3.5">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-navy-900/5 border border-slate-200 flex items-center justify-center shrink-0 mt-0.5">
              <Scale className="w-4 h-4 text-navy-900" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-sm font-semibold text-navy-900">
                  Load-Weight What-If Simulator
                </h2>
                {isWeightSimulated && (
                  <span className="text-[11px] font-semibold uppercase tracking-wide text-teal-700 bg-teal-50 border border-teal-200 px-1.5 py-0.5 rounded">
                    Simulated
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                Drag across 30k &amp; 40k lb rules to test live map, heatmap, and route ranking updates.
              </p>
            </div>
          </div>

          <div className="text-right shrink-0">
            <p className="text-base font-bold font-mono text-navy-900 tabular-nums">
              {formatWeightLbs(effectiveLoadWeightLbs)}
            </p>
            {isWeightSimulated && (
              <button
                type="button"
                onClick={onResetSimulatedWeight}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-teal-700 hover:text-teal-800 mt-0.5"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Reset ({formatWeightLbs(plannedLoadWeightLbs)})</span>
              </button>
            )}
          </div>
        </div>

        {/* Range Slider with Exact Spotter 30k / 40k Boundary Markers */}
        <div className="space-y-1.5">
          <div className="relative pt-1">
            <input
              type="range"
              aria-label="Simulated truck load weight in pounds"
              min={0}
              max={sliderMax}
              step={1000}
              value={effectiveLoadWeightLbs}
              onChange={(e) => onSimulatedWeightChange(Number(e.target.value))}
              className="w-full h-2 bg-slate-200 rounded-lg appearance-none cursor-pointer accent-teal-600"
            />
            <div className="relative h-4 mt-1 text-[10px] font-mono text-slate-500 select-none">
              <span className="absolute left-0">0</span>
              <span
                style={{ left: `${tick30Pct}%` }}
                className="absolute -translate-x-1/2 font-semibold text-amber-700"
                title="45–54 mph wind + >30,000 lb → No Travel"
              >
                30k
              </span>
              <span
                style={{ left: `${tick40Pct}%` }}
                className="absolute -translate-x-1/2 font-semibold text-orange-700"
                title="35–44 mph wind + >40,000 lb → Severe"
              >
                40k
              </span>
              <span className="absolute right-0">{Math.round(sliderMax / 1000)}k lb</span>
            </div>
          </div>

          {/* Preset Quick-Jump Buttons */}
          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
            {WEIGHT_PRESETS.filter((p) => p.value <= sliderMax).map((preset) => {
              const selected = Math.abs(effectiveLoadWeightLbs - preset.value) < 500;
              return (
                <button
                  key={preset.value}
                  type="button"
                  title={preset.title}
                  onClick={() => onSimulatedWeightChange(preset.value)}
                  className={`px-2 py-1 text-[11px] font-mono font-medium rounded-md border transition-colors ${
                    selected
                      ? 'bg-navy-900 text-white border-navy-900'
                      : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100 hover:border-slate-300'
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Live Load-Rule Impact Readout */}
        <div
          className={`rounded-lg px-3 py-2 text-xs border flex items-center justify-between gap-2 ${
            noTravelLoadEscalations > 0 || recommendationShiftedByWeight
              ? 'bg-red-50/80 border-red-200 text-red-900'
              : escalatedCount > 0
                ? 'bg-amber-50/80 border-amber-200 text-amber-950'
                : 'bg-slate-50 border-slate-200 text-slate-700'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            {noTravelLoadEscalations > 0 || recommendationShiftedByWeight ? (
              <ShieldAlert className="w-3.5 h-3.5 text-red-600 shrink-0" />
            ) : (
              <CheckCircle2 className="w-3.5 h-3.5 text-teal-600 shrink-0" />
            )}
            <span className="truncate">
              {recommendationShiftedByWeight
                ? effectiveAnalysis.recommendation.all_routes_unsafe
                  ? `At ${formatWeightLbs(effectiveLoadWeightLbs)}, all corridors escalate to No Travel.`
                  : `At ${formatWeightLbs(effectiveLoadWeightLbs)}, optimal corridor shifts to ${effectiveAnalysis.routes[0]?.summary}.`
                : escalatedCount > 0
                  ? `${escalatedCount} checkpoint${escalatedCount === 1 ? '' : 's'} on ${activeRoute.summary} escalated by load-weight wind rules.`
                  : effectiveLoadWeightLbs <= 30_000
                    ? 'Below 30,000 lb: no cargo-weight wind escalations apply.'
                    : 'No checkpoints on this route hit 35+ mph wind thresholds at this hour.'}
            </span>
          </div>
          <span className="text-[11px] font-mono font-semibold shrink-0">
            {effectiveLoadWeightLbs > 40_000
              ? '>40k + >30k active'
              : effectiveLoadWeightLbs > 30_000
                ? '>30k active'
                : 'Base rules'}
          </span>
        </div>
      </div>

      {/* 2. Smart Departure-Window Advisor (0–48h) */}
      <div className="bg-white border border-slate-200 rounded-xl shadow-xs p-4 sm:p-5 flex flex-col justify-between gap-3.5">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-teal-50 border border-teal-200 flex items-center justify-center shrink-0 mt-0.5">
              <Sparkles className="w-4 h-4 text-teal-700" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-sm font-semibold text-navy-900">
                  Smart Departure-Window Advisor
                </h2>
                {departureWindows && (
                  <span className="text-[11px] font-mono text-slate-500">
                    0–{departureWindows.evaluatedHorizonHours}h full coverage
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">
                {departureWindows
                  ? departureWindows.improvementSummary
                  : 'Hourly corridor forecast grid unavailable for departure window scanning.'}
              </p>
            </div>
          </div>

          {departureWindows && departureWindows.hasMeaningfulImprovement && (
            <button
              type="button"
              onClick={() =>
                onApplyDepartureWindow(
                  isViewingOptimal ? 0 : departureWindows.optimalWindow.hourOffset,
                )
              }
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                isViewingOptimal
                  ? 'bg-slate-100 text-navy-900 border border-slate-300 hover:bg-slate-200'
                  : 'bg-teal-600 text-white hover:bg-teal-700 shadow-xs'
              }`}
            >
              {isViewingOptimal ? (
                <>
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Reset to +0h</span>
                </>
              ) : (
                <>
                  <span>Apply +{departureWindows.optimalWindow.hourOffset}h</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </>
              )}
            </button>
          )}
        </div>

        {/* Interactive Clickable Hourly Departure Safety Strip */}
        {departureWindows && departureWindows.hourlyWindows.length > 0 && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px] text-slate-500">
              <span className="inline-flex items-center gap-1 font-medium text-slate-700">
                <Clock className="w-3 h-3 text-teal-600" />
                Click any departure hour to preview on map
              </span>
              <span className="font-mono text-navy-900 font-medium">
                Viewing: +{forecastHour}h ({formatIsoTimestamp(effectiveAnalysis.trip_parameters.departure_time)})
              </span>
            </div>

            <div
              role="group"
              aria-label="Departure hour safety windows"
              className="flex items-end gap-0.5 h-9 bg-slate-50 border border-slate-200 rounded-lg p-1.5"
            >
              {departureWindows.hourlyWindows.map((win) => {
                const isSelected =
                  forecastMode === 'shifted_eta' && forecastHour === win.hourOffset;
                const isOptimal = win.hourOffset === departureWindows.optimalWindow.hourOffset;
                const barHeight =
                  win.safetyStatus === 'unsafe_no_travel'
                    ? 'h-full'
                    : win.safetyStatus === 'high_caution'
                      ? 'h-4/5'
                      : win.safetyStatus === 'moderate_caution'
                        ? 'h-3/5'
                        : 'h-2/5';

                return (
                  <button
                    key={win.hourOffset}
                    type="button"
                    onClick={() => onApplyDepartureWindow(win.hourOffset)}
                    title={`+${win.hourOffset}h (${formatIsoTimestamp(win.departureIso)}): ${SAFETY_TEXT[win.safetyStatus]} · ${win.severeMiles.toFixed(1)} Severe mi, ${win.highMiles.toFixed(1)} High mi · Best: ${win.recommendedRouteSummary}`}
                    className={`flex-1 min-w-[4px] rounded-xs transition-all cursor-pointer relative ${barHeight} ${
                      SAFETY_BAR_CLASSES[win.safetyStatus]
                    } ${
                      isSelected
                        ? 'ring-2 ring-navy-900 ring-offset-1 opacity-100'
                        : isOptimal && departureWindows.hasMeaningfulImprovement
                          ? 'ring-2 ring-teal-600 ring-offset-1 opacity-95'
                          : 'opacity-75 hover:opacity-100'
                    }`}
                  />
                );
              })}
            </div>

            {/* Quick-compare chips for top distinct windows */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
              <div className="flex flex-wrap items-center gap-1.5">
                {departureWindows.topWindows.map((win) => {
                  const isSelected =
                    forecastMode === 'shifted_eta' && forecastHour === win.hourOffset;
                  const isOptimal =
                    win.hourOffset === departureWindows.optimalWindow.hourOffset &&
                    departureWindows.hasMeaningfulImprovement;
                  return (
                    <button
                      key={win.hourOffset}
                      type="button"
                      onClick={() => onApplyDepartureWindow(win.hourOffset)}
                      className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-mono rounded-md border transition-colors ${
                        isSelected
                          ? 'bg-navy-900 text-white border-navy-900'
                          : isOptimal
                            ? 'bg-teal-50 text-teal-900 border-teal-300 hover:bg-teal-100'
                            : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      <span className="font-semibold">+{win.hourOffset}h</span>
                      <span className="opacity-75">
                        {win.allRoutesUnsafe
                          ? 'No Travel'
                          : win.severeMiles > 0
                            ? `${win.severeMiles.toFixed(0)}mi Sev`
                            : win.highMiles > 0
                              ? `${win.highMiles.toFixed(0)}mi High`
                              : 'Clear'}
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center gap-2 text-[10px] text-slate-500">
                <span className="inline-flex items-center gap-1">
                  <span className="w-2 h-2 rounded-xs bg-emerald-500" />
                  Safe
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-2 h-2 rounded-xs bg-amber-400" />
                  Mod
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-2 h-2 rounded-xs bg-orange-500" />
                  High
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-2 h-2 rounded-xs bg-red-600" />
                  No Travel
                </span>
              </div>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
