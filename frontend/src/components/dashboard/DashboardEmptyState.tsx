import { ArrowRight, FlaskConical, Play } from 'lucide-react';
import { Link } from 'react-router-dom';
import { APP_CONFIG } from '../../config/appConfig';
import { DEMO_SCENARIOS, type DemoScenarioDefinition } from '../../data/demoScenarios';
import type { RouteGenerationRequest } from '../../types/routing';
import { getDefaultDepartureDateTime } from '../../utils/formatters';
import { BaseCorridorMap } from '../map/BaseCorridorMap';

interface DashboardEmptyStateProps {
  onLaunchSample: (request: RouteGenerationRequest) => void;
  onLaunchDemo: (scenario: DemoScenarioDefinition) => void;
}

export function DashboardEmptyState({
  onLaunchSample,
  onLaunchDemo,
}: DashboardEmptyStateProps) {
  const handleRunSample = () => {
    const dt = getDefaultDepartureDateTime();
    const departureIso = new Date(`${dt.date}T${dt.time}`).toISOString();
    onLaunchSample({
      origin: 'Chicago, IL',
      destination: 'Detroit, MI',
      departure_time: departureIso,
      load_weight_lbs: 42000,
      checkpoint_interval_miles: 25,
    });
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
      <section className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6 flex flex-col justify-between gap-6">
        <div className="space-y-4">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-xl bg-white border border-slate-200 p-1.5 flex items-center justify-center shrink-0">
              <img
                src={APP_CONFIG.logoUrl}
                alt={`${APP_CONFIG.appName} logo`}
                className="w-full h-full object-contain"
              />
            </div>
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-teal-700">
                {APP_CONFIG.appCategory}
              </p>
              <p className="text-sm font-semibold text-navy-900">{APP_CONFIG.appTagline}</p>
            </div>
          </div>

          <div className="space-y-2">
            <h2 className="text-lg font-bold tracking-tight text-navy-900">
              Ready to evaluate freight corridors
            </h2>
            <p className="text-sm text-slate-600 leading-relaxed">
              {APP_CONFIG.appSubtitle} Enter your origin, destination, departure window, and trailer load weight above to compare highway corridors.
            </p>
          </div>

          <ol className="divide-y divide-slate-100 text-xs text-slate-600">
            <li className="py-2.5 flex gap-3">
              <span className="font-mono font-semibold text-teal-700 shrink-0">01.</span>
              <span>Generates real highway routes and interpolates checkpoints every 10, 25, or 50 miles.</span>
            </li>
            <li className="py-2.5 flex gap-3">
              <span className="font-mono font-semibold text-teal-700 shrink-0">02.</span>
              <span>Samples Open-Meteo wind, rain, snow, and temperature at each checkpoint&apos;s estimated arrival time.</span>
            </li>
            <li className="py-2.5 flex gap-3">
              <span className="font-mono font-semibold text-teal-700 shrink-0">03.</span>
              <span>Applies Spotter load-weight wind rules and ranks routes by Severe miles, High miles, average risk, and travel time.</span>
            </li>
          </ol>
        </div>

        <div className="pt-4 border-t border-slate-100 space-y-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={handleRunSample}
              className="inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-medium text-white bg-navy-900 rounded-lg hover:bg-navy-800 transition-colors whitespace-nowrap"
            >
              <Play className="w-3.5 h-3.5" />
              <span>Run Live Chicago → Detroit</span>
            </button>

            <button
              type="button"
              onClick={() => onLaunchDemo(DEMO_SCENARIOS[0])}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-medium text-navy-900 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap"
            >
              <FlaskConical className="w-3.5 h-3.5 text-teal-700" />
              <span>Open 3-Route Storm Demo</span>
            </button>
          </div>

          <div>
            <Link
              to="/risk-rules"
              className="inline-flex items-center gap-1.5 text-xs font-medium text-teal-700 hover:text-teal-600 transition-colors whitespace-nowrap"
            >
              <span>Inspect Spotter Risk &amp; Load Rules</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>
        </div>
      </section>

      <div className="lg:col-span-7 flex flex-col">
        <BaseCorridorMap />
      </div>
    </div>
  );
}
