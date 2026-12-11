import { useEffect, useState } from 'react';
import {
  AlertOctagon,
  ArrowRight,
  CheckCircle2,
  History,
  Trash2,
} from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import {
  clearSavedTrips,
  deleteSavedTrip,
  loadSavedTrips,
  type SavedTripRecord,
} from '../hooks/useTripAnalysis';
import {
  clearPersistedTrips,
  deletePersistedTrip,
  listPersistedTrips,
} from '../services/analysisService';
import {
  formatDuration,
  formatIsoTimestamp,
  formatMiles,
  formatWeightLbs,
} from '../utils/formatters';

export function SavedTripsPage() {
  const [trips, setTrips] = useState<SavedTripRecord[]>(() => loadSavedTrips());
  const navigate = useNavigate();

  useEffect(() => {
    const controller = new AbortController();
    listPersistedTrips(20, controller.signal)
      .then((res) => {
        if (controller.signal.aborted) return;
        const remote: SavedTripRecord[] = res.trips.map((item) => ({
          id: item.id,
          savedAt: item.saved_at,
          request: item.request,
          response: item.response,
        }));
        if (remote.length > 0) {
          setTrips((prev) => {
            const seen = new Set(remote.map((r) => r.id));
            const localOnly = prev.filter((item) => !seen.has(item.id));
            return [...remote, ...localOnly];
          });
        }
      })
      .catch(() => {
        // Keep localStorage fallback silently when offline or backend history is unavailable
      });

    return () => controller.abort();
  }, []);

  const handleOpenTrip = (record: SavedTripRecord) => {
    navigate('/dashboard', { state: { loadTrip: record } });
  };

  const handleDelete = (id: string) => {
    deleteSavedTrip(id);
    setTrips((prev) => prev.filter((item) => item.id !== id));
    void deletePersistedTrip(id).catch(() => {});
  };

  const handleClearAll = () => {
    clearSavedTrips();
    setTrips([]);
    void clearPersistedTrips().catch(() => {});
  };

  return (
    <div className="max-w-5xl space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-navy-900">Recent Trips</h1>
          <p className="mt-1 text-sm text-slate-600">
            Reopen previously analyzed corridors, weather risk profiles, and route recommendations.
          </p>
        </div>

        {trips.length > 0 && (
          <button
            type="button"
            onClick={handleClearAll}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-600 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 hover:text-rose-700 transition-colors whitespace-nowrap shrink-0"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Clear History</span>
          </button>
        )}
      </div>

      {trips.length === 0 ? (
        <section className="bg-white border border-slate-200 rounded-xl p-8 sm:p-10 space-y-4">
          <div className="w-10 h-10 rounded-lg bg-slate-100 flex items-center justify-center text-slate-500">
            <History className="w-5 h-5" />
          </div>
          <div className="space-y-1.5">
            <h2 className="text-base font-semibold text-navy-900">No analyzed trips yet</h2>
            <p className="text-sm text-slate-600 max-w-lg leading-relaxed">
              Run a trip analysis from the Route Dashboard to automatically store its route comparisons, weather forecasts, and checkpoint tables here for quick reload.
            </p>
          </div>
          <div className="pt-2">
            <Link
              to="/dashboard"
              className="inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-medium text-white bg-teal-700 rounded-lg hover:bg-teal-600 transition-colors"
            >
              <span>Go to Route Dashboard</span>
              <ArrowRight className="w-4 h-4" />
            </Link>
          </div>
        </section>
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100 overflow-hidden">
          {trips.map((record) => {
            const { response, request } = record;
            const rec = response.recommendation.recommended_route_id
              ? response.routes.find((r) => r.route_id === response.recommendation.recommended_route_id)
              : null;

            return (
              <div
                key={record.id}
                className="p-5 flex flex-col md:flex-row md:items-center justify-between gap-4 hover:bg-slate-50/60 transition-colors"
              >
                <div className="space-y-1.5 min-w-0">
                  <div className="flex flex-wrap items-center gap-x-2 text-xs text-slate-500">
                    <span className="font-mono tabular-nums">
                      Departure: {formatIsoTimestamp(request.departure_time)}
                    </span>
                    <span className="text-slate-300" aria-hidden="true">
                      ·
                    </span>
                    <span className="font-mono tabular-nums">
                      {formatWeightLbs(request.load_weight_lbs)}
                    </span>
                    <span className="text-slate-300" aria-hidden="true">
                      ·
                    </span>
                    <span className="font-mono tabular-nums">
                      Every {request.checkpoint_interval_miles} mi
                    </span>
                  </div>

                  <h2 className="text-base font-semibold text-navy-900">
                    {response.trip_parameters.origin.short_name} →{' '}
                    {response.trip_parameters.destination.short_name}
                  </h2>

                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                    {response.recommendation.all_routes_unsafe || !rec ? (
                      <span className="inline-flex items-center gap-1 font-semibold text-red-800">
                        <AlertOctagon className="w-3.5 h-3.5" />
                        No safe route available
                      </span>
                    ) : (
                      <>
                        <span className="inline-flex items-center gap-1 font-medium text-teal-700">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          {rec.summary}
                        </span>
                        <span className="text-slate-300" aria-hidden="true">
                          ·
                        </span>
                        <span className="font-mono tabular-nums text-slate-600">
                          {formatMiles(rec.distance_miles)} · {formatDuration(rec.duration_seconds)}
                        </span>
                      </>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleOpenTrip(record)}
                    className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-navy-900 rounded-lg hover:bg-navy-800 transition-colors whitespace-nowrap"
                  >
                    <span>Open Analysis</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label={`Remove ${response.trip_parameters.origin.short_name} to ${response.trip_parameters.destination.short_name}`}
                    onClick={() => handleDelete(record.id)}
                    className="inline-flex items-center justify-center w-9 h-9 rounded-lg border border-slate-200 text-slate-500 hover:text-rose-700 hover:border-rose-200 hover:bg-rose-50 transition-colors"
                  >
                    <Trash2 className="w-4 h-4" />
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
