import { useEffect, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  ArrowLeftRight,
  Calendar,
  Clock,
  Loader2,
  MapPin,
  Navigation,
  Scale,
} from 'lucide-react';
import { APP_CONFIG } from '../../config/appConfig';
import type { ApiError, SamplingIntervalMiles } from '../../types/api';
import type { ResolvedLocation, RouteGenerationRequest } from '../../types/routing';
import { getDefaultDepartureDateTime } from '../../utils/formatters';

function toLocationText(value: string | ResolvedLocation | undefined): string {
  if (!value) return '';
  return typeof value === 'string' ? value : value.label;
}

interface TripPlannerFormProps {
  initialRequest?: RouteGenerationRequest | null;
  loading: boolean;
  apiError: ApiError | null;
  onSubmit: (request: RouteGenerationRequest) => void;
}

interface FieldErrors {
  origin?: string;
  destination?: string;
  departure_date?: string;
  departure_time?: string;
  load_weight_lbs?: string;
}

const SAMPLE_CORRIDORS = [
  { label: 'Denver → Cheyenne', origin: 'Denver, CO', destination: 'Cheyenne, WY', weight: 42000 },
  { label: 'Chicago → Detroit', origin: 'Chicago, IL', destination: 'Detroit, MI', weight: 36000 },
  { label: 'Dallas → Oklahoma City', origin: 'Dallas, TX', destination: 'Oklahoma City, OK', weight: 28000 },
] as const;

function parseIsoToLocalParts(iso: string): { date: string; time: string } {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) {
    return getDefaultDepartureDateTime();
  }
  const year = parsed.getFullYear();
  const month = String(parsed.getMonth() + 1).padStart(2, '0');
  const day = String(parsed.getDate()).padStart(2, '0');
  const hours = String(parsed.getHours()).padStart(2, '0');
  const minutes = String(parsed.getMinutes()).padStart(2, '0');
  return { date: `${year}-${month}-${day}`, time: `${hours}:${minutes}` };
}

function getLoadRuleHint(weight: number): string {
  if (Number.isNaN(weight) || weight < 0) return 'Enter gross trailer load weight (0 – 120,000 lb).';
  if (weight > 40000) {
    return 'Heavy load (>40,000 lb): 35–44 mph wind escalates to Severe; 45–54 mph triggers No Travel.';
  }
  if (weight > 30000) {
    return 'Medium-heavy load (>30,000 lb): 45–54 mph wind triggers No Travel; ≥55 mph No Travel.';
  }
  return 'Standard load (≤30,000 lb): standard wind thresholds apply; ≥55 mph triggers No Travel.';
}

export function TripPlannerForm({
  initialRequest,
  loading,
  apiError,
  onSubmit,
}: TripPlannerFormProps) {
  const defaultDt = getDefaultDepartureDateTime();

  const [origin, setOrigin] = useState(() => toLocationText(initialRequest?.origin));
  const [destination, setDestination] = useState(() => toLocationText(initialRequest?.destination));
  const [departureDate, setDepartureDate] = useState(() =>
    initialRequest?.departure_time
      ? parseIsoToLocalParts(initialRequest.departure_time).date
      : defaultDt.date,
  );
  const [departureTime, setDepartureTime] = useState(() =>
    initialRequest?.departure_time
      ? parseIsoToLocalParts(initialRequest.departure_time).time
      : defaultDt.time,
  );
  const [loadWeight, setLoadWeight] = useState(
    initialRequest?.load_weight_lbs !== undefined ? String(initialRequest.load_weight_lbs) : '38000',
  );
  const [intervalMiles, setIntervalMiles] = useState<SamplingIntervalMiles>(
    initialRequest?.checkpoint_interval_miles ?? APP_CONFIG.routing.defaultIntervalMiles,
  );
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});

  useEffect(() => {
    if (!initialRequest) return;
    setOrigin(toLocationText(initialRequest.origin));
    setDestination(toLocationText(initialRequest.destination));
    const parts = parseIsoToLocalParts(initialRequest.departure_time);
    setDepartureDate(parts.date);
    setDepartureTime(parts.time);
    setLoadWeight(String(initialRequest.load_weight_lbs));
    setIntervalMiles(initialRequest.checkpoint_interval_miles);
    setFieldErrors({});
  }, [initialRequest]);

  // Surface server-side field validation details if returned
  useEffect(() => {
    if (!apiError?.details) return;
    const serverErrors: FieldErrors = {};
    const details = apiError.details;
    const extractFirst = (val: unknown): string | undefined => {
      if (typeof val === 'string') return val;
      if (Array.isArray(val) && typeof val[0] === 'string') return val[0];
      return undefined;
    };
    if (details.origin) serverErrors.origin = extractFirst(details.origin);
    if (details.destination) serverErrors.destination = extractFirst(details.destination);
    if (details.departure_time) serverErrors.departure_time = extractFirst(details.departure_time);
    if (details.load_weight_lbs) serverErrors.load_weight_lbs = extractFirst(details.load_weight_lbs);

    if (Object.keys(serverErrors).length > 0) {
      setFieldErrors(serverErrors);
    }
  }, [apiError]);

  const validateAndBuild = (
    override?: Partial<{
      origin: string;
      destination: string;
      departureDate: string;
      departureTime: string;
      loadWeight: string;
      intervalMiles: SamplingIntervalMiles;
    }>,
  ): RouteGenerationRequest | null => {
    const o = (override?.origin ?? origin).trim();
    const d = (override?.destination ?? destination).trim();
    const dateVal = override?.departureDate ?? departureDate;
    const timeVal = override?.departureTime ?? departureTime;
    const weightRaw = override?.loadWeight ?? loadWeight;
    const intervalVal = override?.intervalMiles ?? intervalMiles;

    const errors: FieldErrors = {};

    if (o.length < 2) {
      errors.origin = 'Enter a valid origin city, state, or address.';
    }
    if (d.length < 2) {
      errors.destination = 'Enter a valid destination city, state, or address.';
    } else if (o.length >= 2 && o.toLowerCase() === d.toLowerCase()) {
      errors.destination = 'Destination must be different from origin.';
    }

    if (!dateVal) {
      errors.departure_date = 'Select a departure date.';
    }
    if (!timeVal) {
      errors.departure_time = 'Select a departure time.';
    }

    let departureIso = '';
    if (dateVal && timeVal) {
      const combined = new Date(`${dateVal}T${timeVal}`);
      if (Number.isNaN(combined.getTime())) {
        errors.departure_time = 'Enter a valid departure date and time.';
      } else {
        const diffHours = (combined.getTime() - Date.now()) / (1000 * 60 * 60);
        if (diffHours < -2) {
          errors.departure_time = 'Departure time cannot be more than 2 hours in the past.';
        } else if (diffHours > 48) {
          errors.departure_date = 'Departure must be within the 0–48 hour forecast horizon.';
        } else {
          departureIso = combined.toISOString();
        }
      }
    }

    const parsedWeight = Number(weightRaw);
    if (weightRaw.trim() === '' || Number.isNaN(parsedWeight)) {
      errors.load_weight_lbs = 'Enter a numeric truck load weight in pounds.';
    } else if (parsedWeight < 0 || parsedWeight > 120000) {
      errors.load_weight_lbs = 'Load weight must be between 0 and 120,000 lb.';
    }

    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) {
      return null;
    }

    return {
      origin: o,
      destination: d,
      departure_time: departureIso,
      load_weight_lbs: parsedWeight,
      checkpoint_interval_miles: intervalVal,
    };
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const request = validateAndBuild();
    if (request) {
      onSubmit(request);
    }
  };

  const handleSwap = () => {
    setOrigin(destination);
    setDestination(origin);
    setFieldErrors((prev) => ({ ...prev, origin: undefined, destination: undefined }));
  };

  const handlePresetClick = (preset: (typeof SAMPLE_CORRIDORS)[number]) => {
    const freshDt = getDefaultDepartureDateTime();
    setOrigin(preset.origin);
    setDestination(preset.destination);
    setDepartureDate(freshDt.date);
    setDepartureTime(freshDt.time);
    setLoadWeight(String(preset.weight));
    setFieldErrors({});
    const req = validateAndBuild({
      origin: preset.origin,
      destination: preset.destination,
      departureDate: freshDt.date,
      departureTime: freshDt.time,
      loadWeight: String(preset.weight),
    });
    if (req) {
      onSubmit(req);
    }
  };

  const numericWeight = Number(loadWeight);

  return (
    <section
      aria-label="Trip Planner"
      className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6"
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-5 border-b border-slate-100">
        <div>
          <h2 className="text-base font-semibold text-navy-900">Trip Planner</h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Enter corridor endpoints, departure window, trailer load weight, and weather checkpoint spacing.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
          <span className="text-slate-400">Quick corridors:</span>
          {SAMPLE_CORRIDORS.map((preset) => (
            <button
              key={preset.label}
              type="button"
              disabled={loading}
              onClick={() => handlePresetClick(preset)}
              className="text-teal-700 hover:text-teal-600 font-medium underline-offset-2 hover:underline disabled:opacity-50 transition-colors whitespace-nowrap"
            >
              {preset.label}
            </button>
          ))}
        </div>
      </div>

      <form onSubmit={handleSubmit} noValidate className="mt-5 space-y-5">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-start">
          {/* Origin */}
          <div className="md:col-span-5">
            <label htmlFor="trip-origin" className="block text-xs font-medium text-slate-700 mb-1.5">
              Origin
            </label>
            <div className="relative">
              <MapPin
                className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                id="trip-origin"
                name="origin"
                type="text"
                autoComplete="off"
                placeholder="e.g., Denver, CO"
                value={origin}
                onChange={(e) => {
                  setOrigin(e.target.value);
                  if (fieldErrors.origin) setFieldErrors((p) => ({ ...p, origin: undefined }));
                }}
                aria-invalid={Boolean(fieldErrors.origin)}
                aria-describedby={fieldErrors.origin ? 'trip-origin-error' : undefined}
                className={`w-full h-10 pl-9 pr-3 text-sm bg-white border rounded-lg text-navy-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600 transition-colors ${
                  fieldErrors.origin ? 'border-rose-400' : 'border-slate-300'
                }`}
              />
            </div>
            {fieldErrors.origin && (
              <p id="trip-origin-error" className="mt-1.5 flex items-center gap-1 text-xs text-rose-700">
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                <span>{fieldErrors.origin}</span>
              </p>
            )}
          </div>

          {/* Swap Button */}
          <div className="md:col-span-1 flex md:justify-center md:pt-6">
            <button
              type="button"
              onClick={handleSwap}
              aria-label="Swap origin and destination"
              title="Swap origin and destination"
              className="inline-flex items-center justify-center w-10 h-10 rounded-lg border border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100 hover:text-navy-900 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700"
            >
              <ArrowLeftRight className="w-4 h-4" />
            </button>
          </div>

          {/* Destination */}
          <div className="md:col-span-6">
            <label
              htmlFor="trip-destination"
              className="block text-xs font-medium text-slate-700 mb-1.5"
            >
              Destination
            </label>
            <div className="relative">
              <Navigation
                className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                id="trip-destination"
                name="destination"
                type="text"
                autoComplete="off"
                placeholder="e.g., Cheyenne, WY"
                value={destination}
                onChange={(e) => {
                  setDestination(e.target.value);
                  if (fieldErrors.destination) {
                    setFieldErrors((p) => ({ ...p, destination: undefined }));
                  }
                }}
                aria-invalid={Boolean(fieldErrors.destination)}
                aria-describedby={fieldErrors.destination ? 'trip-destination-error' : undefined}
                className={`w-full h-10 pl-9 pr-3 text-sm bg-white border rounded-lg text-navy-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600 transition-colors ${
                  fieldErrors.destination ? 'border-rose-400' : 'border-slate-300'
                }`}
              />
            </div>
            {fieldErrors.destination && (
              <p
                id="trip-destination-error"
                className="mt-1.5 flex items-center gap-1 text-xs text-rose-700"
              >
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                <span>{fieldErrors.destination}</span>
              </p>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-4 items-start">
          {/* Departure Date */}
          <div className="lg:col-span-3">
            <label
              htmlFor="trip-departure-date"
              className="block text-xs font-medium text-slate-700 mb-1.5"
            >
              Departure Date
            </label>
            <div className="relative">
              <Calendar
                className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                id="trip-departure-date"
                name="departure_date"
                type="date"
                value={departureDate}
                onChange={(e) => {
                  setDepartureDate(e.target.value);
                  if (fieldErrors.departure_date) {
                    setFieldErrors((p) => ({ ...p, departure_date: undefined }));
                  }
                }}
                aria-invalid={Boolean(fieldErrors.departure_date)}
                className={`w-full h-10 pl-9 pr-3 text-sm font-mono tabular-nums bg-white border rounded-lg text-navy-900 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600 transition-colors ${
                  fieldErrors.departure_date ? 'border-rose-400' : 'border-slate-300'
                }`}
              />
            </div>
            {fieldErrors.departure_date && (
              <p className="mt-1.5 flex items-center gap-1 text-xs text-rose-700">
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                <span>{fieldErrors.departure_date}</span>
              </p>
            )}
          </div>

          {/* Departure Time */}
          <div className="lg:col-span-2">
            <label
              htmlFor="trip-departure-time"
              className="block text-xs font-medium text-slate-700 mb-1.5"
            >
              Departure Time
            </label>
            <div className="relative">
              <Clock
                className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                id="trip-departure-time"
                name="departure_time"
                type="time"
                value={departureTime}
                onChange={(e) => {
                  setDepartureTime(e.target.value);
                  if (fieldErrors.departure_time) {
                    setFieldErrors((p) => ({ ...p, departure_time: undefined }));
                  }
                }}
                aria-invalid={Boolean(fieldErrors.departure_time)}
                className={`w-full h-10 pl-9 pr-3 text-sm font-mono tabular-nums bg-white border rounded-lg text-navy-900 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600 transition-colors ${
                  fieldErrors.departure_time ? 'border-rose-400' : 'border-slate-300'
                }`}
              />
            </div>
            {fieldErrors.departure_time && (
              <p className="mt-1.5 flex items-center gap-1 text-xs text-rose-700">
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                <span>{fieldErrors.departure_time}</span>
              </p>
            )}
          </div>

          {/* Truck Load Weight */}
          <div className="lg:col-span-3">
            <label
              htmlFor="trip-load-weight"
              className="block text-xs font-medium text-slate-700 mb-1.5"
            >
              Truck Load Weight (lb)
            </label>
            <div className="relative">
              <Scale
                className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                id="trip-load-weight"
                name="load_weight_lbs"
                type="number"
                min={0}
                max={120000}
                step={500}
                placeholder="38000"
                value={loadWeight}
                onChange={(e) => {
                  setLoadWeight(e.target.value);
                  if (fieldErrors.load_weight_lbs) {
                    setFieldErrors((p) => ({ ...p, load_weight_lbs: undefined }));
                  }
                }}
                aria-invalid={Boolean(fieldErrors.load_weight_lbs)}
                className={`w-full h-10 pl-9 pr-12 text-sm font-mono tabular-nums bg-white border rounded-lg text-navy-900 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600 transition-colors ${
                  fieldErrors.load_weight_lbs ? 'border-rose-400' : 'border-slate-300'
                }`}
              />
              <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-slate-400 font-mono">
                lb
              </span>
            </div>
            {fieldErrors.load_weight_lbs ? (
              <p className="mt-1.5 flex items-center gap-1 text-xs text-rose-700">
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                <span>{fieldErrors.load_weight_lbs}</span>
              </p>
            ) : (
              <p className="mt-1.5 text-[11px] text-slate-500 leading-snug">
                {getLoadRuleHint(numericWeight)}
              </p>
            )}
          </div>

          {/* Checkpoint Interval Selector */}
          <div className="lg:col-span-2">
            <span className="block text-xs font-medium text-slate-700 mb-1.5">
              Checkpoint Spacing
            </span>
            <div
              role="group"
              aria-label="Checkpoint spacing interval"
              className="grid grid-cols-3 p-1 h-10 bg-slate-100 rounded-lg gap-1"
            >
              {APP_CONFIG.routing.supportedIntervalsMiles.map((miles) => {
                const active = intervalMiles === miles;
                return (
                  <button
                    key={miles}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setIntervalMiles(miles)}
                    className={`text-xs font-mono tabular-nums font-medium rounded-md transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-white text-navy-900 shadow-xs'
                        : 'text-slate-600 hover:text-navy-900'
                    }`}
                  >
                    {miles} mi
                  </button>
                );
              })}
            </div>
          </div>

          {/* Submit */}
          <div className="lg:col-span-2 lg:pt-6">
            <button
              type="submit"
              disabled={loading}
              className="w-full h-10 inline-flex items-center justify-center gap-2 px-4 text-sm font-medium text-white bg-teal-700 rounded-lg hover:bg-teal-600 disabled:opacity-60 disabled:cursor-not-allowed transition-colors whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700"
            >
              {loading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Analyzing…</span>
                </>
              ) : (
                <span>Analyze Routes</span>
              )}
            </button>
          </div>
        </div>
      </form>
    </section>
  );
}
