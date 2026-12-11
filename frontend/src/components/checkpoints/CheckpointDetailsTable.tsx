import { useMemo, useState } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  Download,
  Search,
  ShieldCheck,
} from 'lucide-react';
import type { AnalyzedRoute } from '../../types/analysis';
import type { RiskLevel } from '../../types/api';
import {
  buildCheckpointsCsv,
  formatIsoTimestamp,
  formatPrecip,
  formatTemp,
  formatWind,
} from '../../utils/formatters';
import { getRiskPresentation } from '../../utils/riskStyles';

interface CheckpointDetailsTableProps {
  route: AnalyzedRoute;
  selectedCheckpointIndex: number | null;
  onSelectCheckpoint: (checkpointIndex: number) => void;
}

type RiskFilter = 'all' | 'risky' | RiskLevel;

const FILTER_OPTIONS: Array<{ value: RiskFilter; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'risky', label: 'Risky (High+)' },
  { value: 'low', label: 'Low' },
  { value: 'moderate', label: 'Moderate' },
  { value: 'high', label: 'High' },
  { value: 'severe', label: 'Severe' },
  { value: 'no_travel', label: 'No Travel' },
];

export function CheckpointDetailsTable({
  route,
  selectedCheckpointIndex,
  onSelectCheckpoint,
}: CheckpointDetailsTableProps) {
  const [riskFilter, setRiskFilter] = useState<RiskFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');

  const filteredCheckpoints = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return route.checkpoints.filter((cp) => {
      if (riskFilter === 'risky') {
        if (
          cp.risk.overall_risk !== 'high' &&
          cp.risk.overall_risk !== 'severe' &&
          cp.risk.overall_risk !== 'no_travel'
        ) {
          return false;
        }
      } else if (riskFilter !== 'all' && cp.risk.overall_risk !== riskFilter) {
        return false;
      }

      if (!q) return true;
      const searchable = [
        `mile ${cp.mile_marker.toFixed(1)}`,
        cp.risk.overall_risk_label,
        cp.risk.reason,
        formatIsoTimestamp(cp.estimated_arrival_time),
      ]
        .join(' ')
        .toLowerCase();
      return searchable.includes(q);
    });
  }, [route.checkpoints, riskFilter, searchQuery]);

  const handleExportCsv = () => {
    const csv = buildCheckpointsCsv(route);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `routewise-${route.route_id}-checkpoints.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  return (
    <section
      id="checkpoint-details-section"
      aria-label="Checkpoint Details"
      className="bg-white border border-slate-200 rounded-xl overflow-hidden"
    >
      {/* Header & Controls */}
      <div className="p-5 sm:p-6 border-b border-slate-200 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-navy-900">
              Checkpoint Weather &amp; Risk Schedule · {route.summary}
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              {route.eta_approximation_note}
            </p>
          </div>

          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-medium text-navy-900 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export CSV</span>
          </button>
        </div>

        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          {/* Interactive Risk Filter Bar */}
          <div
            role="group"
            aria-label="Filter checkpoints by risk level"
            className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg"
          >
            {FILTER_OPTIONS.map((opt) => {
              const active = riskFilter === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setRiskFilter(opt.value)}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-white text-navy-900 shadow-xs'
                      : 'text-slate-600 hover:text-navy-900'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          {/* Search */}
          <div className="relative w-full lg:w-64">
            <Search
              className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter mile or reason…"
              aria-label="Filter checkpoints"
              className="w-full h-9 pl-9 pr-3 text-xs bg-white border border-slate-300 rounded-lg text-navy-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
            />
          </div>
        </div>
      </div>

      {/* Data Table */}
      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse text-xs">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 font-medium">
              <th className="py-3 pl-5 pr-3 whitespace-nowrap">Distance</th>
              <th className="py-3 px-3 whitespace-nowrap">Est. Arrival</th>
              <th className="py-3 px-3 text-right whitespace-nowrap">Wind</th>
              <th className="py-3 px-3 text-right whitespace-nowrap">Rain</th>
              <th className="py-3 px-3 text-right whitespace-nowrap">Snow</th>
              <th className="py-3 px-3 text-right whitespace-nowrap">Temp</th>
              <th className="py-3 px-3 whitespace-nowrap">Individual Risk (W / R / S)</th>
              <th className="py-3 pl-3 pr-5 whitespace-nowrap">Overall Risk &amp; Reason</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {filteredCheckpoints.length === 0 ? (
              <tr>
                <td colSpan={8} className="py-10 px-6 text-center text-sm text-slate-500">
                  No checkpoints match the active filter.{' '}
                  <button
                    type="button"
                    onClick={() => {
                      setRiskFilter('all');
                      setSearchQuery('');
                    }}
                    className="text-teal-700 font-medium hover:underline"
                  >
                    Reset filters
                  </button>
                </td>
              </tr>
            ) : (
              filteredCheckpoints.map((cp) => {
                const overall = getRiskPresentation(cp.risk.overall_risk);
                const windPres = getRiskPresentation(cp.risk.wind_risk);
                const rainPres = getRiskPresentation(cp.risk.rain_risk);
                const snowPres = getRiskPresentation(cp.risk.snow_risk);
                const isSelected = cp.checkpoint_index === selectedCheckpointIndex;

                return (
                  <tr
                    key={cp.checkpoint_index}
                    onClick={() => onSelectCheckpoint(cp.checkpoint_index)}
                    className={`cursor-pointer transition-colors ${
                      isSelected
                        ? 'bg-teal-50/70'
                        : cp.risk.is_no_travel
                          ? 'bg-red-50/50 hover:bg-red-50/80'
                          : 'hover:bg-slate-50/80'
                    }`}
                  >
                    <td className="py-3 pl-5 pr-3 whitespace-nowrap">
                      <div className="font-mono tabular-nums font-semibold text-navy-900">
                        Mile {cp.mile_marker.toFixed(1)}
                      </div>
                      <div className="text-[11px] font-mono tabular-nums text-slate-400">
                        Seg {cp.segment_miles.toFixed(1)} mi
                      </div>
                    </td>

                    <td className="py-3 px-3 whitespace-nowrap font-mono tabular-nums text-slate-700">
                      {formatIsoTimestamp(cp.estimated_arrival_time)}
                    </td>

                    <td className="py-3 px-3 text-right whitespace-nowrap font-mono tabular-nums text-navy-900">
                      <div>{formatWind(cp.weather?.wind_speed_mph ?? null)}</div>
                      {cp.weather?.wind_gusts_mph != null && (
                        <div className="text-[11px] text-slate-400">
                          Gust {Math.round(cp.weather.wind_gusts_mph)} mph
                        </div>
                      )}
                    </td>

                    <td className="py-3 px-3 text-right whitespace-nowrap font-mono tabular-nums text-navy-900">
                      {formatPrecip(cp.weather?.rain_in_hr ?? null)}
                    </td>

                    <td className="py-3 px-3 text-right whitespace-nowrap font-mono tabular-nums text-navy-900">
                      {formatPrecip(cp.weather?.snow_in_hr ?? null)}
                    </td>

                    <td className="py-3 px-3 text-right whitespace-nowrap font-mono tabular-nums text-slate-600">
                      {formatTemp(cp.weather?.temperature_f ?? null)}
                    </td>

                    <td className="py-3 px-3 whitespace-nowrap">
                      <div className="flex items-center gap-1.5 text-[11px]">
                        <span className={`font-medium ${windPres.textClass}`}>
                          W: {windPres.label}
                        </span>
                        <span className="text-slate-300" aria-hidden="true">
                          /
                        </span>
                        <span className={`font-medium ${rainPres.textClass}`}>
                          R: {rainPres.label}
                        </span>
                        <span className="text-slate-300" aria-hidden="true">
                          /
                        </span>
                        <span className={`font-medium ${snowPres.textClass}`}>
                          S: {snowPres.label}
                        </span>
                      </div>
                    </td>

                    <td className="py-3 pl-3 pr-5 min-w-[240px]">
                      <div className={`inline-flex items-center gap-1.5 font-semibold ${overall.textClass}`}>
                        {cp.risk.is_no_travel ? (
                          <AlertOctagon className="w-3.5 h-3.5 shrink-0" />
                        ) : cp.risk.overall_risk === 'severe' || cp.risk.overall_risk === 'high' ? (
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                        ) : (
                          <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                        )}
                        <span>{overall.label}</span>
                      </div>
                      <p className="mt-0.5 text-[11px] text-slate-600 leading-snug max-w-md">
                        {cp.risk.reason}
                      </p>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      <div className="px-5 py-3 bg-slate-50/70 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
        <span className="font-mono tabular-nums">
          Showing {filteredCheckpoints.length} of {route.checkpoints.length} checkpoints
        </span>
        <span>Forecast units: Wind (mph) · Rain &amp; Snow (in/hr) · Temp (°F)</span>
      </div>
    </section>
  );
}
