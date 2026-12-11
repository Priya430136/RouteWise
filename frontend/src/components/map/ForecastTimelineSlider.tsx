import { useEffect, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Clock,
  Pause,
  Play,
  RotateCcw,
} from 'lucide-react';
import { formatIsoTimestamp } from '../../utils/formatters';
import type { ForecastSliderMode, HourlyCorridorPeak } from '../../utils/forecastProjection';
import { getRiskPresentation } from '../../utils/riskStyles';

interface ForecastTimelineSliderProps {
  timestamps: string[];
  hourlyPeaks: HourlyCorridorPeak[];
  hourOffset: number;
  mode: ForecastSliderMode;
  outOfHorizonCount: number;
  onHourChange: (hour: number) => void;
  onModeChange: (mode: ForecastSliderMode) => void;
}

export function ForecastTimelineSlider({
  timestamps,
  hourlyPeaks,
  hourOffset,
  mode,
  outOfHorizonCount,
  onHourChange,
  onModeChange,
}: ForecastTimelineSliderProps) {
  const [isPlaying, setIsPlaying] = useState(false);
  const maxHour = Math.max(0, timestamps.length - 1);
  const activeTimestamp = timestamps[hourOffset] ?? null;

  useEffect(() => {
    if (!isPlaying) return undefined;
    if (hourOffset >= maxHour) {
      setIsPlaying(false);
      return undefined;
    }

    const timer = window.setInterval(() => {
      onHourChange(Math.min(maxHour, hourOffset + 1));
    }, 650);

    return () => window.clearInterval(timer);
  }, [isPlaying, hourOffset, maxHour, onHourChange]);

  useEffect(() => {
    if (hourOffset >= maxHour && isPlaying) {
      setIsPlaying(false);
    }
  }, [hourOffset, maxHour, isPlaying]);

  if (timestamps.length === 0) {
    return null;
  }

  const handleTogglePlay = () => {
    if (isPlaying) {
      setIsPlaying(false);
      return;
    }
    if (hourOffset >= maxHour) {
      onHourChange(0);
    }
    setIsPlaying(true);
  };

  const handleReset = () => {
    setIsPlaying(false);
    onHourChange(0);
  };

  return (
    <div
      aria-label="0 to 48 hour forecast slider"
      className="px-5 py-4 bg-slate-50/80 border-t border-slate-200 space-y-3"
    >
      {/* Top Row: Forecast Time Readout + Controls + Mode Switch */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-navy-900">
            <Clock className="w-4 h-4 text-teal-700 shrink-0" />
            <span>Forecast Horizon</span>
          </div>
          <span className="text-slate-300" aria-hidden="true">
            ·
          </span>
          <span className="font-mono tabular-nums text-xs font-semibold text-teal-800">
            {activeTimestamp ? formatIsoTimestamp(activeTimestamp) : '—'}
          </span>
          <span className="font-mono tabular-nums text-xs text-slate-500">
            ({hourOffset === 0 ? 'Planned +0h' : `+${hourOffset}h`} / +{maxHour}h)
          </span>
          {outOfHorizonCount > 0 && (
            <>
              <span className="text-slate-300" aria-hidden="true">
                ·
              </span>
              <span className="text-xs text-amber-800">
                {outOfHorizonCount}{' '}
                {outOfHorizonCount === 1 ? 'checkpoint' : 'checkpoints'} beyond {maxHour}h forecast data
              </span>
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Playback Controls */}
          <div className="inline-flex items-center gap-1">
            <button
              type="button"
              onClick={handleTogglePlay}
              aria-label={isPlaying ? 'Pause forecast playback' : 'Play 48-hour forecast'}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-navy-900 rounded-md hover:bg-navy-800 transition-colors whitespace-nowrap"
            >
              {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
              <span>{isPlaying ? 'Pause' : 'Play'}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setIsPlaying(false);
                onHourChange(Math.max(0, hourOffset - 1));
              }}
              disabled={hourOffset <= 0}
              aria-label="Previous forecast hour"
              className="inline-flex items-center justify-center w-8 h-8 rounded-md border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 disabled:opacity-40 transition-colors"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => {
                setIsPlaying(false);
                onHourChange(Math.min(maxHour, hourOffset + 1));
              }}
              disabled={hourOffset >= maxHour}
              aria-label="Next forecast hour"
              className="inline-flex items-center justify-center w-8 h-8 rounded-md border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 disabled:opacity-40 transition-colors"
            >
              <ChevronRight className="w-4 h-4" />
            </button>

            {hourOffset > 0 && (
              <button
                type="button"
                onClick={handleReset}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-100 transition-colors whitespace-nowrap"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Reset 0h</span>
              </button>
            )}
          </div>

          {/* Mode Toggle: Departure Shift (ETA) vs Corridor Snapshot */}
          <div
            role="group"
            aria-label="Forecast slider evaluation mode"
            className="inline-flex items-center p-0.5 bg-slate-200/80 rounded-lg"
          >
            <button
              type="button"
              aria-pressed={mode === 'shifted_eta'}
              onClick={() => onModeChange('shifted_eta')}
              className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                mode === 'shifted_eta'
                  ? 'bg-white text-navy-900 shadow-xs'
                  : 'text-slate-600 hover:text-navy-900'
              }`}
            >
              Departure Shift (ETA)
            </button>
            <button
              type="button"
              aria-pressed={mode === 'corridor_snapshot'}
              onClick={() => onModeChange('corridor_snapshot')}
              className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                mode === 'corridor_snapshot'
                  ? 'bg-white text-navy-900 shadow-xs'
                  : 'text-slate-600 hover:text-navy-900'
              }`}
            >
              Corridor Snapshot
            </button>
          </div>
        </div>
      </div>

      {/* Interactive 48-Hour Peak Risk Mini Timeline */}
      {hourlyPeaks.length > 0 && (
        <div
          aria-label="Hourly corridor peak risk strip"
          className="flex items-end gap-[2px] h-7 pt-1"
        >
          {hourlyPeaks.map((item) => {
            const pres = getRiskPresentation(item.peakRiskLevel);
            const active = item.hourOffset === hourOffset;
            const heightPct = Math.max(24, (item.peakRiskScore / 5) * 100);
            return (
              <button
                key={item.hourOffset}
                type="button"
                onClick={() => {
                  setIsPlaying(false);
                  onHourChange(item.hourOffset);
                }}
                title={`+${item.hourOffset}h (${formatIsoTimestamp(item.timestamp)}) · Peak: ${pres.label} · Max Wind ${item.maxWindMph} mph`}
                aria-label={`Jump to +${item.hourOffset} hours (${pres.label} risk)`}
                className="flex-1 h-full flex items-end group focus:outline-none"
              >
                <span
                  className={`w-full rounded-t-[2px] transition-opacity ${
                    active ? 'ring-1 ring-navy-900 opacity-100' : 'opacity-65 group-hover:opacity-100'
                  }`}
                  style={{
                    height: `${heightPct}%`,
                    backgroundColor: pres.swatchHex,
                  }}
                />
              </button>
            );
          })}
        </div>
      )}

      {/* Smooth Range Slider */}
      <div className="space-y-1.5">
        <input
          type="range"
          min={0}
          max={maxHour}
          step={1}
          value={hourOffset}
          onChange={(e) => {
            setIsPlaying(false);
            onHourChange(Number(e.target.value));
          }}
          aria-label="Forecast hour offset from departure"
          className="w-full h-2 bg-slate-200 rounded-lg appearance-none cursor-pointer accent-teal-700"
        />

        <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-500">
          <span>+0h</span>
          {maxHour >= 12 && <span>+12h</span>}
          {maxHour >= 24 && <span>+24h</span>}
          {maxHour >= 36 && <span>+36h</span>}
          <span>+{maxHour}h</span>
        </div>
      </div>

      <p className="text-[11px] text-slate-500">
        {mode === 'shifted_eta'
          ? 'Departure Shift mode shifts truck departure by the selected hours and matches each checkpoint’s resulting ETA to actual Open-Meteo hourly forecasts.'
          : 'Corridor Snapshot mode evaluates weather risk simultaneously across all routes at the exact forecast timestamp selected above.'}
      </p>
    </div>
  );
}
