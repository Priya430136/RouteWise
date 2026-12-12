import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  BarChart3,
  ChevronDown,
  ChevronUp,
  FlaskConical,
  GitCompareArrows,
  Radio,
  RotateCcw,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { MotionConfig, motion } from 'motion/react';
import { useLocation, useNavigate } from 'react-router-dom';
import { CheckpointDetailsTable } from '../components/checkpoints/CheckpointDetailsTable';
import { DashboardEmptyState } from '../components/dashboard/DashboardEmptyState';
import { DashboardErrorState } from '../components/dashboard/DashboardErrorState';
import { DashboardSkeleton } from '../components/dashboard/DashboardSkeleton';
import { LiveMonitoringPanel } from '../components/monitoring/LiveMonitoringPanel';
import { TripPlannerForm } from '../components/planner/TripPlannerForm';
import { DecisionIntelligenceBar } from '../components/routes/DecisionIntelligenceBar';
import { RecommendationBanner } from '../components/routes/RecommendationBanner';
import { RouteComparisonCards } from '../components/routes/RouteComparisonCards';
import { APP_CONFIG } from '../config/appConfig';
import { DEMO_SCENARIOS, type DemoScenarioDefinition } from '../data/demoScenarios';
import { useLiveMonitoring } from '../hooks/useLiveMonitoring';
import { useTripAnalysis, type SavedTripRecord } from '../hooks/useTripAnalysis';
import type { RouteAnalysisResponse } from '../types/analysis';
import type { RouteGenerationRequest } from '../types/routing';
import {
  analyzeDepartureWindows,
  computeHourlyCorridorPeaks,
  projectAnalysisToForecastHour,
  type ForecastSliderMode,
} from '../utils/forecastProjection';
import { formatIsoTimestamp, formatWeightLbs } from '../utils/formatters';

interface LocationState {
  loadTrip?: SavedTripRecord;
  resetTrip?: number;
  quickTrip?: RouteGenerationRequest;
  launchDemoId?: string;
  attachSessionId?: string;
}

type DashboardTab = 'comparison' | 'analytics' | 'monitoring';

const CorridorRoutesMap = lazy(() =>
  import('../components/map/CorridorRoutesMap').then((m) => ({
    default: m.CorridorRoutesMap,
  })),
);

const WeatherSummaryPanel = lazy(() =>
  import('../components/weather/WeatherSummaryPanel').then((m) => ({
    default: m.WeatherSummaryPanel,
  })),
);

function AnalysisModuleFallback({ label }: { label: string }) {
  return (
    <div className="min-h-32 flex items-center justify-center rounded-xl border border-slate-200 bg-white text-sm text-slate-500">
      Loading {label}…
    </div>
  );
}

export function RoutePlannerPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const state = (location.state as LocationState | null) ?? null;

  const {
    analysis: liveAnalysis,
    lastRequest,
    selectedRouteId,
    selectedCheckpointIndex,
    loading,
    error,
    runAnalysis,
    retry,
    selectRoute,
    selectCheckpoint,
    loadFromSaved,
    reset,
  } = useTripAnalysis(state?.loadTrip ?? null);

  const [demoScenario, setDemoScenario] = useState<{
    meta: DemoScenarioDefinition;
    data: RouteAnalysisResponse;
  } | null>(null);

  const [forecastHour, setForecastHour] = useState(0);
  const [forecastMode, setForecastMode] = useState<ForecastSliderMode>('shifted_eta');
  const [simulatedLoadWeightLbs, setSimulatedLoadWeightLbs] = useState<number | null>(null);
  const [isEditingTrip, setIsEditingTrip] = useState(false);
  const [activeTab, setActiveTab] = useState<DashboardTab>('comparison');

  const liveMonitor = useLiveMonitoring();

  const baseAnalysis = demoScenario
    ? demoScenario.data
    : liveMonitor.session
      ? liveMonitor.session.analysis
      : liveAnalysis;

  useEffect(() => {
    setForecastHour(0);
    setForecastMode('shifted_eta');
    setSimulatedLoadWeightLbs(null);
    if (baseAnalysis) {
      setIsEditingTrip(false);
    }
  }, [
    baseAnalysis?.trip_parameters.origin.id,
    baseAnalysis?.trip_parameters.destination.id,
    baseAnalysis?.trip_parameters.departure_time,
    baseAnalysis?.trip_parameters.load_weight_lbs,
  ]);

  useEffect(() => {
    if (state?.loadTrip) {
      setDemoScenario(null);
      liveMonitor.detachMonitoring();
      loadFromSaved(state.loadTrip);
      setActiveTab('comparison');
      setIsEditingTrip(false);
      navigate('/dashboard', { replace: true, state: null });
    } else if (state?.resetTrip) {
      setDemoScenario(null);
      liveMonitor.detachMonitoring();
      reset();
      setIsEditingTrip(false);
      setActiveTab('comparison');
      navigate('/dashboard', { replace: true, state: null });
    } else if (state?.quickTrip) {
      setDemoScenario(null);
      liveMonitor.detachMonitoring();
      setActiveTab('comparison');
      setIsEditingTrip(false);
      void runAnalysis(state.quickTrip);
      navigate('/dashboard', { replace: true, state: null });
    } else if (state?.launchDemoId) {
      liveMonitor.detachMonitoring();
      const scenario =
        DEMO_SCENARIOS.find((s) => s.id === state.launchDemoId) ?? DEMO_SCENARIOS[0];
      const built = scenario.build();
      setDemoScenario({ meta: scenario, data: built });
      setActiveTab('comparison');
      setIsEditingTrip(false);
      const defaultRoute =
        built.recommendation.recommended_route_id ?? built.routes[0]?.route_id ?? null;
      if (defaultRoute) {
        selectRoute(defaultRoute);
      }
      navigate('/dashboard', { replace: true, state: null });
    } else if (state?.attachSessionId) {
      setDemoScenario(null);
      setActiveTab('monitoring');
      setIsEditingTrip(false);
      void liveMonitor.attachToSession(state.attachSessionId).then((attached) => {
        if (attached) {
          selectRoute(attached.active_route_id);
        }
      });
      navigate('/dashboard', { replace: true, state: null });
    }
  }, [
    state,
    loadFromSaved,
    reset,
    runAnalysis,
    selectRoute,
    navigate,
    liveMonitor.attachToSession,
    liveMonitor.detachMonitoring,
  ]);

  const handleRunLiveAnalysis = (request: RouteGenerationRequest) => {
    setDemoScenario(null);
    liveMonitor.detachMonitoring();
    setIsEditingTrip(false);
    setActiveTab('comparison');
    void runAnalysis(request);
  };

  const handleLaunchDemo = (scenario: DemoScenarioDefinition) => {
    liveMonitor.detachMonitoring();
    const built = scenario.build();
    setDemoScenario({ meta: scenario, data: built });
    setIsEditingTrip(false);
    setActiveTab('comparison');
    const defaultRoute =
      built.recommendation.recommended_route_id ?? built.routes[0]?.route_id ?? null;
    if (defaultRoute) {
      selectRoute(defaultRoute);
    }
  };

  const handleExitDemo = () => {
    setDemoScenario(null);
  };

  const handleResetWorkspace = () => {
    setDemoScenario(null);
    liveMonitor.detachMonitoring();
    reset();
    setIsEditingTrip(false);
    setActiveTab('comparison');
  };

  const handleSelectRoute = (routeId: string) => {
    selectRoute(routeId);
    if (liveMonitor.session && liveMonitor.session.status === 'active') {
      liveMonitor.selectMonitoredRoute(routeId);
    }
  };

  const plannedLoadWeightLbs = baseAnalysis?.trip_parameters.load_weight_lbs ?? 40_000;
  const effectiveLoadWeightLbs = simulatedLoadWeightLbs ?? plannedLoadWeightLbs;
  const isWeightSimulated = Math.abs(effectiveLoadWeightLbs - plannedLoadWeightLbs) >= 1;

  // Dynamically project checkpoints, heatmap, risk summaries, and recommendation onto 0–48h slider & simulated weight
  const effectiveAnalysis = useMemo(() => {
    if (!baseAnalysis) return null;
    return projectAnalysisToForecastHour(
      baseAnalysis,
      forecastHour,
      forecastMode,
      simulatedLoadWeightLbs ?? undefined,
    );
  }, [baseAnalysis, forecastHour, forecastMode, simulatedLoadWeightLbs]);

  const hourlyPeaks = useMemo(
    () => (effectiveAnalysis ? computeHourlyCorridorPeaks(effectiveAnalysis) : []),
    [effectiveAnalysis],
  );

  const departureWindows = useMemo(
    () =>
      baseAnalysis
        ? analyzeDepartureWindows(baseAnalysis, simulatedLoadWeightLbs ?? undefined)
        : null,
    [baseAnalysis, simulatedLoadWeightLbs],
  );

  const handleApplyDepartureWindow = (hourOffset: number) => {
    setForecastMode('shifted_eta');
    setForecastHour(hourOffset);
  };

  const activeRoute = useMemo(() => {
    if (!effectiveAnalysis || effectiveAnalysis.routes.length === 0) return null;
    return (
      effectiveAnalysis.routes.find((r) => r.route_id === selectedRouteId) ??
      effectiveAnalysis.routes[0]
    );
  }, [effectiveAnalysis, selectedRouteId]);

  const handleSelectCheckpointAndScroll = (checkpointIndex: number) => {
    selectCheckpoint(checkpointIndex);
    setActiveTab('analytics');
    window.setTimeout(() => {
      const section = document.getElementById('checkpoint-details-section');
      if (section) {
        section.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }, 60);
  };

  const hasPopulatedAnalysis = Boolean(!loading && effectiveAnalysis && activeRoute);
  const showFullForm = !hasPopulatedAnalysis || isEditingTrip;
  const isMonitoringLive = liveMonitor.session?.status === 'active';
  const unacknowledgedAlerts =
    liveMonitor.session?.alerts.filter((a) => !a.acknowledged).length ?? 0;

  return (
    <MotionConfig reducedMotion="user">
      <div className="space-y-5">
        {/* Compact Page Header */}
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
          <div>
            {!hasPopulatedAnalysis && (
              <p className="text-xs font-semibold uppercase tracking-wider text-teal-700">
                {APP_CONFIG.appCategory}
              </p>
            )}
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-navy-900">
              {APP_CONFIG.appName} — {APP_CONFIG.appTagline}
            </h1>
            {!hasPopulatedAnalysis && (
              <p className="mt-1 text-sm text-slate-600 max-w-2xl">
                {APP_CONFIG.appSubtitle}
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
            <span className="text-slate-400">Storm Demo Fixtures:</span>
            {DEMO_SCENARIOS.map((scenario) => (
              <button
                key={scenario.id}
                type="button"
                onClick={() => handleLaunchDemo(scenario)}
                className={`font-medium transition-colors whitespace-nowrap ${
                  demoScenario?.meta.id === scenario.id
                    ? 'text-navy-900 underline underline-offset-2'
                    : 'text-slate-600 hover:text-teal-700'
                }`}
              >
                {scenario.name}
              </button>
            ))}
          </div>
        </div>

        {/* Explicitly Labelled Demo Mode Banner (strictly separate from live API calls) */}
        {demoScenario && (
          <div
            role="status"
            className="bg-amber-50 border border-amber-300 rounded-xl px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
          >
            <div className="flex items-start gap-2.5 text-xs text-amber-950">
              <FlaskConical className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              <div>
                <span className="font-semibold">
                  Demo Mode Active · {demoScenario.meta.name} (Deterministic Fixture)
                </span>
                <p className="mt-0.5 text-amber-900/90">
                  {demoScenario.meta.subtitle}. Use the 0–48h map slider or Load-Weight What-If control below to see live recommendation shifts.
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={handleExitDemo}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-amber-950 bg-white border border-amber-300 rounded-lg hover:bg-amber-100 transition-colors whitespace-nowrap shrink-0"
            >
              <X className="w-3.5 h-3.5" />
              <span>Exit Demo Mode</span>
            </button>
          </div>
        )}

        {/* Collapsible Single-Line Active Trip Summary Bar (keeps Map above the fold!) */}
        {hasPopulatedAnalysis && effectiveAnalysis && (
          <div className="bg-white border border-slate-200 rounded-xl shadow-xs px-4 py-3 flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs min-w-0">
              <div className="flex items-center gap-1.5 font-semibold text-sm text-navy-900">
                <span>{effectiveAnalysis.trip_parameters.origin.short_name}</span>
                <ArrowRight className="w-3.5 h-3.5 text-teal-600 shrink-0" />
                <span>{effectiveAnalysis.trip_parameters.destination.short_name}</span>
              </div>

              <span className="hidden sm:inline text-slate-300">|</span>

              <span className="font-mono text-slate-600">
                Depart: <strong className="text-navy-900">{formatIsoTimestamp(effectiveAnalysis.trip_parameters.departure_time)}</strong>
                {forecastHour > 0 && (
                  <span className="ml-1 text-teal-700 font-semibold">(+{forecastHour}h)</span>
                )}
              </span>

              <span className="hidden sm:inline text-slate-300">|</span>

              <span className="font-mono text-slate-600">
                Load:{' '}
                <strong className={isWeightSimulated ? 'text-teal-700' : 'text-navy-900'}>
                  {formatWeightLbs(effectiveLoadWeightLbs)}
                </strong>
                {isWeightSimulated && (
                  <span className="ml-1 text-[11px] font-sans font-medium text-teal-700">
                    (What-If)
                  </span>
                )}
              </span>

              <span className="hidden sm:inline text-slate-300">|</span>

              <span className="font-mono text-slate-600">
                Every {effectiveAnalysis.trip_parameters.checkpoint_interval_miles} mi
              </span>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setIsEditingTrip((prev) => !prev)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-navy-900 bg-slate-50 border border-slate-200 rounded-lg hover:bg-slate-100 transition-colors"
              >
                <SlidersHorizontal className="w-3.5 h-3.5 text-teal-700" />
                <span>{isEditingTrip ? 'Hide Trip Form' : 'Edit Trip'}</span>
                {isEditingTrip ? (
                  <ChevronUp className="w-3.5 h-3.5 text-slate-500" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5 text-slate-500" />
                )}
              </button>

              <button
                type="button"
                onClick={handleResetWorkspace}
                title="Start a new trip from scratch"
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:text-navy-900 hover:bg-slate-100 rounded-lg transition-colors"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">New</span>
              </button>
            </div>
          </div>
        )}

        {/* Trip Planner Form (Expanded automatically when empty/loading/error or when user clicks Edit Trip) */}
        {showFullForm && (
          <TripPlannerForm
            initialRequest={lastRequest}
            loading={loading}
            apiError={demoScenario ? null : error}
            onSubmit={handleRunLiveAnalysis}
          />
        )}

        {/* Real API Error State (never hidden or replaced by demo data) */}
        {!demoScenario && error && !loading && (
          <DashboardErrorState error={error} onRetry={retry} />
        )}

        {/* Loading Skeleton */}
        {loading && <DashboardSkeleton />}

        {/* Empty State */}
        {!loading && !effectiveAnalysis && !error && (
          <DashboardEmptyState
            onLaunchSample={handleRunLiveAnalysis}
            onLaunchDemo={handleLaunchDemo}
          />
        )}

        {/* Populated Analysis Workspace — Map-First Hierarchy */}
        {hasPopulatedAnalysis && effectiveAnalysis && activeRoute && (
          <motion.div
            key={`${demoScenario?.meta.id ?? 'live'}-${baseAnalysis?.trip_parameters.origin.id}-${baseAnalysis?.trip_parameters.destination.id}-${baseAnalysis?.trip_parameters.departure_time}-${baseAnalysis?.trip_parameters.load_weight_lbs}`}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            className="space-y-5"
          >
            {/* 1. Recommended Route / No Safe Route Verdict */}
            <RecommendationBanner analysis={effectiveAnalysis} />

            {/* 2. Interactive Corridor Map, Weather Heatmap & 0–48h Forecast Slider (Front & Center) */}
            <Suspense fallback={<AnalysisModuleFallback label="interactive map" />}>
              <CorridorRoutesMap
                origin={effectiveAnalysis.trip_parameters.origin}
                destination={effectiveAnalysis.trip_parameters.destination}
                departureTime={effectiveAnalysis.trip_parameters.departure_time}
                routes={effectiveAnalysis.routes}
                heatmapTimestamps={effectiveAnalysis.corridor_heatmap.timestamps}
                heatmapPoints={effectiveAnalysis.corridor_heatmap.points}
                hourlyPeaks={hourlyPeaks}
                forecastHour={forecastHour}
                forecastMode={forecastMode}
                selectedRouteId={activeRoute.route_id}
                selectedCheckpointIndex={selectedCheckpointIndex}
                onSelectRoute={handleSelectRoute}
                onSelectCheckpoint={selectCheckpoint}
                onForecastHourChange={setForecastHour}
                onForecastModeChange={setForecastMode}
                liveTelemetry={
                  liveMonitor.session && liveMonitor.session.status === 'active'
                    ? {
                        unitId: liveMonitor.session.unit_id,
                        telemetry: liveMonitor.session.telemetry,
                      }
                    : null
                }
              />
            </Suspense>

            {/* 3. Live Load-Weight What-If Simulator & Smart Departure-Window Advisor (Paired directly under Map) */}
            {baseAnalysis && (
              <DecisionIntelligenceBar
                baseAnalysis={baseAnalysis}
                effectiveAnalysis={effectiveAnalysis}
                activeRoute={activeRoute}
                plannedLoadWeightLbs={plannedLoadWeightLbs}
                effectiveLoadWeightLbs={effectiveLoadWeightLbs}
                forecastHour={forecastHour}
                forecastMode={forecastMode}
                departureWindows={departureWindows}
                onSimulatedWeightChange={(weight) => setSimulatedLoadWeightLbs(weight)}
                onResetSimulatedWeight={() => setSimulatedLoadWeightLbs(null)}
                onApplyDepartureWindow={handleApplyDepartureWindow}
              />
            )}

            {/* 4. Focused Workspace Section Tabs (Eliminates vertical clutter) */}
            <div className="space-y-4">
              <div
                role="tablist"
                aria-label="Route analysis sections"
                className="flex flex-wrap items-center gap-1.5 border-b border-slate-200 pb-2"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'comparison'}
                  onClick={() => setActiveTab('comparison')}
                  className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs sm:text-sm font-semibold rounded-lg transition-colors ${
                    activeTab === 'comparison'
                      ? 'bg-navy-900 text-white shadow-xs'
                      : 'text-slate-600 hover:text-navy-900 hover:bg-slate-100'
                  }`}
                >
                  <GitCompareArrows className="w-4 h-4" />
                  <span>Route Comparison</span>
                  <span
                    className={`px-1.5 py-0.5 text-[11px] font-mono rounded ${
                      activeTab === 'comparison'
                        ? 'bg-white/15 text-white'
                        : 'bg-slate-200/80 text-slate-700'
                    }`}
                  >
                    {effectiveAnalysis.routes.length}
                  </span>
                </button>

                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'analytics'}
                  onClick={() => setActiveTab('analytics')}
                  className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs sm:text-sm font-semibold rounded-lg transition-colors ${
                    activeTab === 'analytics'
                      ? 'bg-navy-900 text-white shadow-xs'
                      : 'text-slate-600 hover:text-navy-900 hover:bg-slate-100'
                  }`}
                >
                  <BarChart3 className="w-4 h-4" />
                  <span>Weather &amp; Checkpoints</span>
                  <span
                    className={`px-1.5 py-0.5 text-[11px] font-mono rounded ${
                      activeTab === 'analytics'
                        ? 'bg-white/15 text-white'
                        : 'bg-slate-200/80 text-slate-700'
                    }`}
                  >
                    {activeRoute.checkpoint_count}
                  </span>
                </button>

                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'monitoring'}
                  onClick={() => setActiveTab('monitoring')}
                  className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs sm:text-sm font-semibold rounded-lg transition-colors ${
                    activeTab === 'monitoring'
                      ? 'bg-navy-900 text-white shadow-xs'
                      : 'text-slate-600 hover:text-navy-900 hover:bg-slate-100'
                  }`}
                >
                  <Radio className="w-4 h-4" />
                  <span>Live Trip Monitoring</span>
                  {isMonitoringLive && (
                    <span
                      className={`inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-mono font-bold uppercase rounded border ${
                        activeTab === 'monitoring'
                          ? 'bg-emerald-500/20 text-emerald-300 border-emerald-400/30'
                          : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      }`}
                    >
                      <span
                        className={`w-1.5 h-1.5 rounded-full animate-pulse ${
                          activeTab === 'monitoring' ? 'bg-emerald-400' : 'bg-emerald-500'
                        }`}
                      />
                      Live
                    </span>
                  )}
                  {isMonitoringLive && unacknowledgedAlerts > 0 && (
                    <span className="px-1.5 py-0.5 text-[10px] font-mono font-bold rounded bg-red-600 text-white">
                      {unacknowledgedAlerts}
                    </span>
                  )}
                </button>
              </div>

              {/* Tab 1: Route Comparison Cards */}
              {activeTab === 'comparison' && (
                <RouteComparisonCards
                  routes={effectiveAnalysis.routes}
                  departureTime={effectiveAnalysis.trip_parameters.departure_time}
                  selectedRouteId={activeRoute.route_id}
                  onSelectRoute={handleSelectRoute}
                />
              )}

              {/* Tab 2: Weather Risk Summary Charts + Checkpoint Details Table */}
              {activeTab === 'analytics' && (
                <div className="space-y-5">
                  <Suspense fallback={<AnalysisModuleFallback label="weather analytics" />}>
                    <WeatherSummaryPanel
                      route={activeRoute}
                      onSelectCheckpoint={handleSelectCheckpointAndScroll}
                    />
                  </Suspense>
                  <CheckpointDetailsTable
                    route={activeRoute}
                    selectedCheckpointIndex={selectedCheckpointIndex}
                    onSelectCheckpoint={selectCheckpoint}
                  />
                </div>
              )}

              {/* Tab 3: Real-Time WebSocket Trip Monitoring & Live Hazard Alerts */}
              {activeTab === 'monitoring' && (
                <LiveMonitoringPanel
                  analysis={baseAnalysis ?? effectiveAnalysis}
                  activeRoute={activeRoute}
                  tripRequest={liveMonitor.session?.request ?? lastRequest}
                  isDemoMode={Boolean(demoScenario)}
                  session={liveMonitor.session}
                  connectionStatus={liveMonitor.connectionStatus}
                  starting={liveMonitor.starting}
                  refreshing={liveMonitor.refreshing}
                  gpsActive={liveMonitor.gpsActive}
                  gpsError={liveMonitor.gpsError}
                  monitorError={liveMonitor.monitorError}
                  onStartMonitoring={liveMonitor.startMonitoring}
                  onRefreshWeather={liveMonitor.refreshWeatherNow}
                  onToggleLiveGps={liveMonitor.toggleLiveGps}
                  onRecordCheckIn={async (mileMarker, speedMph) => {
                    await liveMonitor.sendTelemetry({
                      mile_marker: mileMarker,
                      speed_mph: speedMph,
                      source: 'checkin',
                    });
                  }}
                  onAcknowledgeAlert={liveMonitor.acknowledgeAlert}
                  onStopMonitoring={liveMonitor.stopMonitoring}
                  onJumpToCheckpoint={handleSelectCheckpointAndScroll}
                />
              )}
            </div>
          </motion.div>
        )}
      </div>
    </MotionConfig>
  );
}
