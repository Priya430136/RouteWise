import { useMemo } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  CheckCircle2,
  CloudRain,
  Snowflake,
  Wind,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { AnalyzedCheckpoint, AnalyzedRoute } from '../../types/analysis';
import type { RiskLevel } from '../../types/api';
import {
  formatIsoTimestamp,
  formatMiles,
  formatPrecip,
  formatWind,
} from '../../utils/formatters';
import { getRiskPresentation } from '../../utils/riskStyles';

interface WeatherSummaryPanelProps {
  route: AnalyzedRoute;
  onSelectCheckpoint: (checkpointIndex: number) => void;
}

const RISK_LEVELS: RiskLevel[] = ['low', 'moderate', 'high', 'severe', 'no_travel'];

export function WeatherSummaryPanel({
  route,
  onSelectCheckpoint,
}: WeatherSummaryPanelProps) {
  const stats = useMemo(() => {
    let maxWind = -1;
    let maxWindCp: AnalyzedCheckpoint | null = null;
    let maxGust = -1;
    let windSum = 0;
    let windCount = 0;

    let maxRain = -1;
    let maxRainCp: AnalyzedCheckpoint | null = null;
    let rainActiveCount = 0;

    let maxSnow = -1;
    let maxSnowCp: AnalyzedCheckpoint | null = null;
    let snowActiveCount = 0;

    let loadEscalationCount = 0;
    const criticalCheckpoints: AnalyzedCheckpoint[] = [];

    for (const cp of route.checkpoints) {
      const w = cp.weather;
      if (w) {
        if (w.wind_speed_mph !== null) {
          windSum += w.wind_speed_mph;
          windCount += 1;
          if (w.wind_speed_mph > maxWind) {
            maxWind = w.wind_speed_mph;
            maxWindCp = cp;
          }
        }
        if (w.wind_gusts_mph != null && w.wind_gusts_mph > maxGust) {
          maxGust = w.wind_gusts_mph;
        }
        if (w.rain_in_hr !== null) {
          if (w.rain_in_hr > 0) rainActiveCount += 1;
          if (w.rain_in_hr > maxRain) {
            maxRain = w.rain_in_hr;
            maxRainCp = cp;
          }
        }
        if (w.snow_in_hr !== null) {
          if (w.snow_in_hr > 0) snowActiveCount += 1;
          if (w.snow_in_hr > maxSnow) {
            maxSnow = w.snow_in_hr;
            maxSnowCp = cp;
          }
        }
      }

      if (cp.risk.load_rule_applied) {
        loadEscalationCount += 1;
      }

      if (
        cp.risk.overall_risk === 'no_travel' ||
        cp.risk.overall_risk === 'severe' ||
        cp.risk.overall_risk === 'high'
      ) {
        criticalCheckpoints.push(cp);
      }
    }

    return {
      maxWind: maxWind >= 0 ? maxWind : null,
      maxWindCp,
      maxGust: maxGust >= 0 ? maxGust : null,
      avgWind: windCount > 0 ? windSum / windCount : null,
      maxRain: maxRain >= 0 ? maxRain : null,
      maxRainCp,
      rainActiveCount,
      maxSnow: maxSnow >= 0 ? maxSnow : null,
      maxSnowCp,
      snowActiveCount,
      loadEscalationCount,
      criticalCheckpoints,
    };
  }, [route]);

  const riskDistributionData = useMemo(
    () =>
      RISK_LEVELS.map((level) => {
        const pres = getRiskPresentation(level);
        return {
          level,
          name: pres.label,
          miles: route.risk_summary.miles_by_risk[level] ?? 0,
          checkpoints: route.risk_summary.counts_by_risk[level] ?? 0,
          color: pres.swatchHex,
        };
      }),
    [route],
  );

  const profileData = useMemo(
    () =>
      route.checkpoints.map((cp) => ({
        mile: Number(cp.mile_marker.toFixed(1)),
        wind: cp.weather?.wind_speed_mph ?? 0,
        gust: cp.weather?.wind_gusts_mph ?? null,
        precip: Number(
          ((cp.weather?.rain_in_hr ?? 0) + (cp.weather?.snow_in_hr ?? 0)).toFixed(2),
        ),
        eta: formatIsoTimestamp(cp.estimated_arrival_time),
      })),
    [route],
  );
  const hasGustSeries = useMemo(
    () => profileData.some((pt) => pt.gust !== null),
    [profileData],
  );

  return (
    <section aria-label="Weather Risk Summary" className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2 pb-4 border-b border-slate-100">
        <div>
          <h2 className="text-base font-semibold text-navy-900">
            Weather Risk Summary · {route.summary}
          </h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Forecast metrics evaluated at each checkpoint&apos;s estimated arrival time ({route.available_weather_count} of{' '}
            {route.checkpoint_count} checkpoints sampled).
          </p>
        </div>
        {stats.loadEscalationCount > 0 && (
          <span className="text-xs font-medium text-amber-800 whitespace-nowrap">
            Load-weight wind rule triggered at {stats.loadEscalationCount}{' '}
            {stats.loadEscalationCount === 1 ? 'checkpoint' : 'checkpoints'}
          </span>
        )}
      </div>

      {/* Wind, Rain, Snow Conditions */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 divide-y md:divide-y-0 md:divide-x divide-slate-100">
        <div className="pt-2 md:pt-0 md:pr-4 space-y-1.5">
          <div className="flex items-center gap-2 text-xs font-medium text-slate-500">
            <Wind className="w-4 h-4 text-teal-700" />
            <span>Wind Conditions</span>
          </div>
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-2xl font-mono tabular-nums font-bold text-navy-900">
              {formatWind(stats.maxWind)}
            </span>
            <span className="text-xs font-mono tabular-nums text-slate-500">
              {stats.maxGust !== null
                ? `Gusts ${Math.round(stats.maxGust)} mph · Avg ${formatWind(stats.avgWind)}`
                : `Avg ${formatWind(stats.avgWind)}`}
            </span>
          </div>
          <p className="text-xs text-slate-500">
            {stats.maxWindCp
              ? `Peak sustained at Mile ${stats.maxWindCp.mile_marker.toFixed(1)} · ${formatIsoTimestamp(stats.maxWindCp.estimated_arrival_time)}`
              : 'Wind readings unavailable'}
          </p>
        </div>

        <div className="pt-4 md:pt-0 md:px-4 space-y-1.5">
          <div className="flex items-center gap-2 text-xs font-medium text-slate-500">
            <CloudRain className="w-4 h-4 text-teal-700" />
            <span>Rainfall Intensity</span>
          </div>
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-2xl font-mono tabular-nums font-bold text-navy-900">
              {formatPrecip(stats.maxRain)}
            </span>
            <span className="text-xs font-mono tabular-nums text-slate-500">
              {stats.rainActiveCount} wet {stats.rainActiveCount === 1 ? 'pt' : 'pts'}
            </span>
          </div>
          <p className="text-xs text-slate-500">
            {stats.maxRain !== null && stats.maxRain > 0 && stats.maxRainCp
              ? `Peak at Mile ${stats.maxRainCp.mile_marker.toFixed(1)} · ${formatIsoTimestamp(stats.maxRainCp.estimated_arrival_time)}`
              : 'No measurable rain forecast along ETA window'}
          </p>
        </div>

        <div className="pt-4 md:pt-0 md:pl-4 space-y-1.5">
          <div className="flex items-center gap-2 text-xs font-medium text-slate-500">
            <Snowflake className="w-4 h-4 text-teal-700" />
            <span>Snowfall Intensity</span>
          </div>
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-2xl font-mono tabular-nums font-bold text-navy-900">
              {formatPrecip(stats.maxSnow)}
            </span>
            <span className="text-xs font-mono tabular-nums text-slate-500">
              {stats.snowActiveCount} snow {stats.snowActiveCount === 1 ? 'pt' : 'pts'}
            </span>
          </div>
          <p className="text-xs text-slate-500">
            {stats.maxSnow !== null && stats.maxSnow > 0 && stats.maxSnowCp
              ? `Peak at Mile ${stats.maxSnowCp.mile_marker.toFixed(1)} · ${formatIsoTimestamp(stats.maxSnowCp.estimated_arrival_time)}`
              : 'No measurable snowfall forecast along ETA window'}
          </p>
        </div>
      </div>

      {/* Charts Row */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 pt-4 border-t border-slate-100">
        {/* Risk Mileage Distribution */}
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-navy-900">Risk Mileage Distribution</h3>
            <span className="text-xs text-slate-500">Segment-weighted miles</span>
          </div>
          <div className="h-52 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={riskDistributionData}
                layout="vertical"
                margin={{ top: 4, right: 20, left: 8, bottom: 4 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" horizontal={false} />
                <XAxis
                  type="number"
                  tick={{ fontSize: 11, fill: '#64748B' }}
                  axisLine={{ stroke: '#CBD5E1' }}
                  tickLine={false}
                  unit=" mi"
                />
                <YAxis
                  type="category"
                  dataKey="name"
                  width={76}
                  tick={{ fontSize: 12, fill: '#0F1E36' }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  cursor={{ fill: '#F8FAFC' }}
                  contentStyle={{
                    borderRadius: 8,
                    border: '1px solid #E2E8F0',
                    fontSize: 12,
                  }}
                  formatter={(value) => [formatMiles(Number(value ?? 0)), 'Exposure']}
                />
                <Bar dataKey="miles" radius={[0, 4, 4, 0]} maxBarSize={22}>
                  {riskDistributionData.map((entry) => (
                    <Cell key={entry.level} fill={entry.color} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Wind Profile Along Route */}
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-navy-900">Wind Speed Profile Along Route</h3>
            <span className="text-xs text-slate-500">Forecast mph by mile marker</span>
          </div>
          <div className="h-52 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart
                data={profileData}
                margin={{ top: 8, right: 16, left: 0, bottom: 4 }}
              >
                <defs>
                  <linearGradient id="windFillGradient" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#0F766E" stopOpacity={0.22} />
                    <stop offset="95%" stopColor="#0F766E" stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                <XAxis
                  dataKey="mile"
                  tick={{ fontSize: 11, fill: '#64748B' }}
                  axisLine={{ stroke: '#CBD5E1' }}
                  tickLine={false}
                  tickFormatter={(v) => `${v}m`}
                />
                <YAxis
                  tick={{ fontSize: 11, fill: '#64748B' }}
                  axisLine={false}
                  tickLine={false}
                  width={36}
                />
                <Tooltip
                  contentStyle={{
                    borderRadius: 8,
                    border: '1px solid #E2E8F0',
                    fontSize: 12,
                  }}
                  labelFormatter={(mile) => `Mile ${mile}`}
                  formatter={(value, name) => [
                    `${Number(value ?? 0).toFixed(1)} mph`,
                    name === 'gust' ? 'Wind Gusts' : 'Sustained Wind',
                  ]}
                />
                <Area
                  type="monotone"
                  dataKey="wind"
                  stroke="#0F766E"
                  strokeWidth={2}
                  fill="url(#windFillGradient)"
                />
                {hasGustSeries && (
                  <Area
                    type="monotone"
                    dataKey="gust"
                    stroke="#D97706"
                    strokeWidth={1.5}
                    strokeDasharray="4 4"
                    fill="none"
                    connectNulls
                  />
                )}
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Critical Checkpoints */}
      <div className="pt-4 border-t border-slate-100 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-navy-900">Critical Checkpoints</h3>
          <span className="text-xs font-mono tabular-nums text-slate-500">
            {stats.criticalCheckpoints.length} High / Severe / No Travel
          </span>
        </div>

        {stats.criticalCheckpoints.length === 0 ? (
          <div className="flex items-center gap-2.5 text-sm text-teal-800 bg-teal-50/50 border border-teal-100 rounded-lg px-4 py-3">
            <CheckCircle2 className="w-4 h-4 text-teal-700 shrink-0" />
            <span>
              No High, Severe, or No Travel weather checkpoints forecast along {route.summary} for this departure window.
            </span>
          </div>
        ) : (
          <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg overflow-hidden">
            {stats.criticalCheckpoints.map((cp) => {
              const pres = getRiskPresentation(cp.risk.overall_risk);
              return (
                <button
                  key={cp.checkpoint_index}
                  type="button"
                  onClick={() => onSelectCheckpoint(cp.checkpoint_index)}
                  className="w-full text-left px-4 py-3 hover:bg-slate-50 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                >
                  <div className="flex items-start gap-2.5 min-w-0">
                    {cp.risk.is_no_travel ? (
                      <AlertOctagon className="w-4 h-4 text-red-800 shrink-0 mt-0.5" />
                    ) : (
                      <AlertTriangle className="w-4 h-4 text-orange-700 shrink-0 mt-0.5" />
                    )}
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-x-2 text-xs">
                        <span className="font-mono tabular-nums font-semibold text-navy-900">
                          Mile {cp.mile_marker.toFixed(1)}
                        </span>
                        <span className="text-slate-300" aria-hidden="true">
                          ·
                        </span>
                        <span className="font-mono tabular-nums text-slate-600">
                          {formatIsoTimestamp(cp.estimated_arrival_time)}
                        </span>
                        <span className="text-slate-300" aria-hidden="true">
                          ·
                        </span>
                        <span className={`font-semibold ${pres.textClass}`}>{pres.label}</span>
                      </div>
                      <p className="mt-0.5 text-xs text-slate-600 truncate">{cp.risk.reason}</p>
                    </div>
                  </div>
                  <span className="text-xs font-medium text-teal-700 whitespace-nowrap shrink-0">
                    View row
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
