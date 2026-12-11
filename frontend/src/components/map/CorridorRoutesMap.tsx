import { Fragment, memo, useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import { Flame, Layers, MapPin } from 'lucide-react';
import {
  CircleMarker,
  MapContainer,
  Marker,
  Polyline,
  Popup,
  TileLayer,
  useMap,
} from 'react-leaflet';
import { APP_CONFIG } from '../../config/appConfig';
import type {
  AnalyzedCheckpoint,
  AnalyzedRoute,
  CorridorHeatmapPoint,
} from '../../types/analysis';
import type { RiskLevel } from '../../types/api';
import type { TruckTelemetry } from '../../types/monitoring';
import type { ResolvedLocation } from '../../types/routing';
import {
  formatArrivalTime,
  formatDuration,
  formatIsoTimestamp,
  formatMiles,
  formatPrecip,
  formatTemp,
  formatWind,
} from '../../utils/formatters';
import type { ForecastSliderMode, HourlyCorridorPeak } from '../../utils/forecastProjection';
import { prepareRouteLatLngs, type LatLngTuple } from '../../utils/geometrySimplify';
import { getRiskPresentation, getRouteCorridorColor } from '../../utils/riskStyles';
import { CorridorHeatmapLayer, type HeatmapMetric } from './CorridorHeatmapLayer';
import { ForecastTimelineSlider } from './ForecastTimelineSlider';

interface CorridorRoutesMapProps {
  origin: ResolvedLocation;
  destination: ResolvedLocation;
  departureTime: string;
  routes: AnalyzedRoute[];
  heatmapTimestamps: string[];
  heatmapPoints: CorridorHeatmapPoint[];
  hourlyPeaks: HourlyCorridorPeak[];
  forecastHour: number;
  forecastMode: ForecastSliderMode;
  selectedRouteId: string | null;
  selectedCheckpointIndex: number | null;
  onSelectRoute: (routeId: string) => void;
  onSelectCheckpoint: (checkpointIndex: number) => void;
  onForecastHourChange: (hour: number) => void;
  onForecastModeChange: (mode: ForecastSliderMode) => void;
  liveTelemetry?: {
    unitId: string;
    telemetry: TruckTelemetry;
  } | null;
}

const RISK_LEGEND_LEVELS: RiskLevel[] = ['low', 'moderate', 'high', 'severe', 'no_travel'];

function createEndpointIcon(label: 'A' | 'B', bgColor: string): L.DivIcon {
  return L.divIcon({
    className: 'routewise-endpoint-marker',
    html: `<div style="
      width: 28px;
      height: 28px;
      border-radius: 9999px;
      background: ${bgColor};
      color: #ffffff;
      border: 2.5px solid #ffffff;
      box-shadow: 0 2px 8px rgba(9, 19, 34, 0.35);
      display: flex;
      align-items: center;
      justify-content: center;
      font-family: 'Plus Jakarta Sans', sans-serif;
      font-weight: 700;
      font-size: 12px;
      line-height: 1;
    ">${label}</div>`,
    iconSize: [28, 28],
    iconAnchor: [14, 14],
    popupAnchor: [0, -14],
  });
}

const ORIGIN_ICON = createEndpointIcon('A', '#0F1E36');
const DESTINATION_ICON = createEndpointIcon('B', '#0F766E');

function createLiveTruckIcon(unitId: string, riskHex: string): L.DivIcon {
  const safeUnit = unitId.replace(/[<>&"']/g, '');
  return L.divIcon({
    className: 'routewise-live-truck-marker',
    html: `<div style="display:flex;flex-direction:column;align-items:center;transform:translate(-50%,-50%);">
      <div style="
        background:#091322;
        color:#FFFFFF;
        border:2px solid ${riskHex};
        border-radius:9999px;
        width:34px;
        height:34px;
        display:flex;
        align-items:center;
        justify-content:center;
        box-shadow:0 4px 12px rgba(9,19,34,0.45);
      ">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#FFFFFF" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2"/>
          <path d="M15 18H9"/>
          <path d="M19 18h2a1 1 0 0 0 1-1v-3.65a1 1 0 0 0-.22-.624l-3.48-4.35A1 1 0 0 0 17.52 8H14"/>
          <circle cx="17" cy="18" r="2"/>
          <circle cx="7" cy="18" r="2"/>
        </svg>
      </div>
      <div style="
        margin-top:3px;
        padding:1px 6px;
        background:#091322;
        color:#FFFFFF;
        border-radius:4px;
        font-family:'JetBrains Mono',monospace;
        font-size:10px;
        font-weight:600;
        white-space:nowrap;
        box-shadow:0 2px 6px rgba(9,19,34,0.3);
      ">${safeUnit}</div>
    </div>`,
    iconSize: [0, 0],
    iconAnchor: [0, 0],
    popupAnchor: [0, -20],
  });
}

/**
 * Fits the map viewport once per trip geometry (never resets user pan/zoom
 * while scrubbing the 0–48h forecast slider or switching route selection).
 */
const FitBoundsOnce = memo(function FitBoundsOnce({
  tripKey,
  boundsPoints,
}: {
  tripKey: string;
  boundsPoints: LatLngTuple[];
}) {
  const map = useMap();
  const fittedKeyRef = useRef<string | null>(null);

  useEffect(() => {
    if (boundsPoints.length < 2) return;
    if (fittedKeyRef.current === tripKey) return;
    fittedKeyRef.current = tripKey;
    map.fitBounds(boundsPoints, { padding: [44, 44], maxZoom: 11 });
  }, [map, tripKey, boundsPoints]);

  return null;
});

interface SimplifiedRouteEntry {
  route: AnalyzedRoute;
  positions: LatLngTuple[];
  color: string;
}

const RoutePolylinesLayer = memo(function RoutePolylinesLayer({
  entries,
  selectedRouteId,
  onSelectRoute,
}: {
  entries: SimplifiedRouteEntry[];
  selectedRouteId: string | null;
  onSelectRoute: (routeId: string) => void;
}) {
  // Draw non-selected, non-recommended routes first; recommended & selected on top
  const ordered = useMemo(() => {
    return [...entries].sort((a, b) => {
      const aPriority =
        (a.route.route_id === selectedRouteId ? 2 : 0) + (a.route.is_recommended ? 1 : 0);
      const bPriority =
        (b.route.route_id === selectedRouteId ? 2 : 0) + (b.route.is_recommended ? 1 : 0);
      return aPriority - bPriority;
    });
  }, [entries, selectedRouteId]);

  return (
    <>
      {ordered.map(({ route, positions, color }) => {
        const isSelected = route.route_id === selectedRouteId;
        const isUnsafe = !route.is_safe_to_travel;
        const strokeColor = isUnsafe ? '#991B1B' : color;
        const mainWeight = route.is_recommended ? 5.5 : isSelected ? 5 : 3.5;

        return (
          <Fragment key={route.route_id}>
            {/* Crisp white road casing underneath recommended or selected corridor */}
            {(route.is_recommended || isSelected) && (
              <Polyline
                positions={positions}
                interactive={false}
                pathOptions={{
                  color: '#FFFFFF',
                  weight: mainWeight + 4,
                  opacity: 0.9,
                  lineCap: 'round',
                  lineJoin: 'round',
                }}
              />
            )}

            <Polyline
              positions={positions}
              pathOptions={{
                color: strokeColor,
                weight: mainWeight,
                opacity: isSelected || route.is_recommended ? 0.95 : 0.72,
                dashArray: isUnsafe ? '8 6' : undefined,
                lineCap: 'round',
                lineJoin: 'round',
              }}
              eventHandlers={{
                click: () => onSelectRoute(route.route_id),
              }}
            />
          </Fragment>
        );
      })}
    </>
  );
});

const EndpointMarkersLayer = memo(function EndpointMarkersLayer({
  origin,
  destination,
  departureTime,
  selectedRoute,
}: {
  origin: ResolvedLocation;
  destination: ResolvedLocation;
  departureTime: string;
  selectedRoute: AnalyzedRoute | null;
}) {
  return (
    <>
      <Marker position={[origin.latitude, origin.longitude]} icon={ORIGIN_ICON} zIndexOffset={900}>
        <Popup>
          <div className="text-xs space-y-1 min-w-[190px]">
            <div className="font-semibold text-navy-900">Origin · {origin.short_name}</div>
            <div className="text-slate-600">{origin.label}</div>
            <div className="pt-1 border-t border-slate-200 font-mono text-[11px] text-slate-700">
              Departure: {formatIsoTimestamp(departureTime)}
            </div>
          </div>
        </Popup>
      </Marker>

      <Marker
        position={[destination.latitude, destination.longitude]}
        icon={DESTINATION_ICON}
        zIndexOffset={900}
      >
        <Popup>
          <div className="text-xs space-y-1 min-w-[190px]">
            <div className="font-semibold text-navy-900">
              Destination · {destination.short_name}
            </div>
            <div className="text-slate-600">{destination.label}</div>
            {selectedRoute && (
              <div className="pt-1 border-t border-slate-200 font-mono text-[11px] text-slate-700 space-y-0.5">
                <div>Route: {selectedRoute.summary}</div>
                <div>
                  Est. Arrival: {formatArrivalTime(departureTime, selectedRoute.duration_seconds)}
                </div>
                <div>
                  {formatMiles(selectedRoute.distance_miles)} ·{' '}
                  {formatDuration(selectedRoute.duration_seconds)}
                </div>
              </div>
            )}
          </div>
        </Popup>
      </Marker>
    </>
  );
});

const CheckpointPopupContent = memo(function CheckpointPopupContent({
  routeSummary,
  checkpoint,
}: {
  routeSummary: string;
  checkpoint: AnalyzedCheckpoint;
}) {
  const overall = getRiskPresentation(checkpoint.risk.overall_risk);
  const windRisk = getRiskPresentation(checkpoint.risk.wind_risk);
  const rainRisk = getRiskPresentation(checkpoint.risk.rain_risk);
  const snowRisk = getRiskPresentation(checkpoint.risk.snow_risk);

  return (
    <div className="text-xs space-y-2 min-w-[230px] max-w-[270px]">
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="font-semibold text-navy-900">
            Mile {checkpoint.mile_marker.toFixed(1)} · Checkpoint #{checkpoint.checkpoint_index + 1}
          </div>
          <div className="text-[11px] text-slate-500">{routeSummary}</div>
        </div>
        <span
          className="font-semibold whitespace-nowrap shrink-0"
          style={{ color: overall.swatchHex }}
        >
          {overall.label}
        </span>
      </div>

      <div className="grid grid-cols-2 gap-x-3 gap-y-1 pt-1.5 border-t border-slate-200 text-[11px]">
        <div>
          <span className="text-slate-500">ETA: </span>
          <span className="font-mono font-medium text-navy-900">
            {formatIsoTimestamp(checkpoint.estimated_arrival_time)}
          </span>
        </div>
        <div>
          <span className="text-slate-500">Segment: </span>
          <span className="font-mono font-medium text-navy-900">
            {checkpoint.segment_miles.toFixed(1)} mi
          </span>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-x-3 gap-y-1 pt-1.5 border-t border-slate-200 font-mono text-[11px]">
        <div>
          <span className="text-slate-500 font-sans">Wind: </span>
          <span className="text-navy-900">
            {formatWind(checkpoint.weather?.wind_speed_mph ?? null)}
          </span>
        </div>
        <div>
          <span className="text-slate-500 font-sans">Temp: </span>
          <span className="text-navy-900">
            {formatTemp(checkpoint.weather?.temperature_f ?? null)}
          </span>
        </div>
        <div>
          <span className="text-slate-500 font-sans">Rain: </span>
          <span className="text-navy-900">
            {formatPrecip(checkpoint.weather?.rain_in_hr ?? null)}
          </span>
        </div>
        <div>
          <span className="text-slate-500 font-sans">Snow: </span>
          <span className="text-navy-900">
            {formatPrecip(checkpoint.weather?.snow_in_hr ?? null)}
          </span>
        </div>
      </div>

      <div className="pt-1.5 border-t border-slate-200 text-[11px] flex items-center gap-1.5 flex-wrap">
        <span className="text-slate-500">Factors:</span>
        <span style={{ color: windRisk.swatchHex }} className="font-medium">
          Wind {windRisk.label}
        </span>
        <span className="text-slate-300">/</span>
        <span style={{ color: rainRisk.swatchHex }} className="font-medium">
          Rain {rainRisk.label}
        </span>
        <span className="text-slate-300">/</span>
        <span style={{ color: snowRisk.swatchHex }} className="font-medium">
          Snow {snowRisk.label}
        </span>
      </div>

      <p className="pt-1.5 border-t border-slate-200 text-[11px] text-slate-700 leading-snug">
        {checkpoint.risk.reason}
      </p>
    </div>
  );
});

const CheckpointMarkersLayer = memo(function CheckpointMarkersLayer({
  routes,
  selectedRouteId,
  selectedCheckpointIndex,
  showAllRoutesCheckpoints,
  onSelectRoute,
  onSelectCheckpoint,
}: {
  routes: AnalyzedRoute[];
  selectedRouteId: string | null;
  selectedCheckpointIndex: number | null;
  showAllRoutesCheckpoints: boolean;
  onSelectRoute: (routeId: string) => void;
  onSelectCheckpoint: (checkpointIndex: number) => void;
}) {
  const routesToRender = useMemo(() => {
    const list = showAllRoutesCheckpoints
      ? routes
      : routes.filter((r) => r.route_id === selectedRouteId);
    // Render selected route checkpoints last so they sit on top of alternative checkpoints
    return [...list].sort((a, b) =>
      a.route_id === selectedRouteId ? 1 : b.route_id === selectedRouteId ? -1 : 0,
    );
  }, [routes, selectedRouteId, showAllRoutesCheckpoints]);

  return (
    <>
      {routesToRender.map((route) => {
        const isSelectedRoute = route.route_id === selectedRouteId;
        return route.checkpoints.map((cp) => {
          // Skip exact origin/destination endpoints so A/B pins remain uncluttered
          if (cp.is_origin || cp.is_destination) {
            return null;
          }
          const pres = getRiskPresentation(cp.risk.overall_risk);
          const isSelectedCp = isSelectedRoute && cp.checkpoint_index === selectedCheckpointIndex;
          const radius = isSelectedCp
            ? 8.5
            : isSelectedRoute
              ? cp.risk.is_no_travel
                ? 7.5
                : 6
              : 4.5;

          return (
            <CircleMarker
              key={`${route.route_id}-cp-${cp.checkpoint_index}`}
              center={[cp.latitude, cp.longitude]}
              radius={radius}
              pathOptions={{
                color: '#FFFFFF',
                weight: isSelectedCp ? 2.5 : isSelectedRoute ? 2 : 1.5,
                fillColor: pres.swatchHex,
                fillOpacity: isSelectedRoute ? 0.96 : 0.78,
              }}
              eventHandlers={{
                click: () => {
                  if (!isSelectedRoute) {
                    onSelectRoute(route.route_id);
                  }
                  onSelectCheckpoint(cp.checkpoint_index);
                },
              }}
            >
              <Popup>
                <CheckpointPopupContent routeSummary={route.summary} checkpoint={cp} />
              </Popup>
            </CircleMarker>
          );
        });
      })}
    </>
  );
});

export function CorridorRoutesMap({
  origin,
  destination,
  departureTime,
  routes,
  heatmapTimestamps,
  heatmapPoints,
  hourlyPeaks,
  forecastHour,
  forecastMode,
  selectedRouteId,
  selectedCheckpointIndex,
  onSelectRoute,
  onSelectCheckpoint,
  onForecastHourChange,
  onForecastModeChange,
  liveTelemetry = null,
}: CorridorRoutesMapProps) {
  const [heatmapVisible, setHeatmapVisible] = useState(true);
  const [heatmapMetric, setHeatmapMetric] = useState<HeatmapMetric>('risk');
  const [showAllRoutesCheckpoints, setShowAllRoutesCheckpoints] = useState(true);

  const selectedRoute = useMemo(
    () => routes.find((r) => r.route_id === selectedRouteId) ?? routes[0] ?? null,
    [routes, selectedRouteId],
  );

  // Memoize simplified GeoJSON geometries per route so slider updates never re-simplify coordinates
  const simplifiedEntries = useMemo<SimplifiedRouteEntry[]>(() => {
    return routes.map((route) => ({
      route,
      positions: prepareRouteLatLngs(route.coordinates),
      color: getRouteCorridorColor(route.route_index, route.is_recommended),
    }));
  }, [routes]);

  const tripKey = `${origin.id}:${destination.id}:${routes.map((r) => r.route_id).join(',')}`;

  const boundsPoints = useMemo<LatLngTuple[]>(() => {
    const pts: LatLngTuple[] = [
      [origin.latitude, origin.longitude],
      [destination.latitude, destination.longitude],
    ];
    for (const entry of simplifiedEntries) {
      const step = Math.max(1, Math.floor(entry.positions.length / 40));
      for (let i = 0; i < entry.positions.length; i += step) {
        pts.push(entry.positions[i]);
      }
    }
    return pts;
  }, [origin, destination, simplifiedEntries]);

  const outOfHorizonCount = useMemo(() => {
    if (!selectedRoute) return 0;
    return selectedRoute.checkpoints.filter((cp) => cp.weather_status === 'out_of_forecast_range')
      .length;
  }, [selectedRoute]);

  return (
    <section
      aria-label="Interactive Route Map and Weather Heatmap"
      className="bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col"
    >
      {/* Map Header & Layer Controls */}
      <div className="px-5 py-4 border-b border-slate-200 flex flex-col xl:flex-row xl:items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-navy-900">
            Interactive Corridor Map &amp; Weather Heatmap
          </h2>
          <p className="text-xs text-slate-500">
            All alternative corridors, risk-coded checkpoints, and spatial corridor weather overlay. Click any route or checkpoint to inspect.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {/* Heatmap Visibility Toggle */}
          <button
            type="button"
            aria-pressed={heatmapVisible}
            onClick={() => setHeatmapVisible((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
              heatmapVisible
                ? 'bg-teal-50 border-teal-300 text-teal-800'
                : 'bg-white border-slate-300 text-slate-600 hover:bg-slate-50'
            }`}
          >
            <Flame className="w-3.5 h-3.5" />
            <span>Heatmap {heatmapVisible ? 'On' : 'Off'}</span>
          </button>

          {/* Heatmap Metric Selector */}
          {heatmapVisible && (
            <div
              role="group"
              aria-label="Weather heatmap metric"
              className="inline-flex items-center p-0.5 bg-slate-100 rounded-lg"
            >
              {(
                [
                  { id: 'risk', label: 'Risk' },
                  { id: 'wind', label: 'Wind' },
                  { id: 'precip', label: 'Precip' },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={heatmapMetric === item.id}
                  onClick={() => setHeatmapMetric(item.id)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    heatmapMetric === item.id
                      ? 'bg-white text-navy-900 shadow-xs'
                      : 'text-slate-600 hover:text-navy-900'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          )}

          {/* Checkpoint Scope Selector */}
          <div
            role="group"
            aria-label="Checkpoint visibility scope"
            className="inline-flex items-center p-0.5 bg-slate-100 rounded-lg"
          >
            <button
              type="button"
              aria-pressed={showAllRoutesCheckpoints}
              onClick={() => setShowAllRoutesCheckpoints(true)}
              className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                showAllRoutesCheckpoints
                  ? 'bg-white text-navy-900 shadow-xs'
                  : 'text-slate-600 hover:text-navy-900'
              }`}
            >
              <Layers className="w-3 h-3" />
              <span>All Routes</span>
            </button>
            <button
              type="button"
              aria-pressed={!showAllRoutesCheckpoints}
              onClick={() => setShowAllRoutesCheckpoints(false)}
              className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                !showAllRoutesCheckpoints
                  ? 'bg-white text-navy-900 shadow-xs'
                  : 'text-slate-600 hover:text-navy-900'
              }`}
            >
              <MapPin className="w-3 h-3" />
              <span>Selected Only</span>
            </button>
          </div>
        </div>
      </div>

      {/* Route Color Legend Strip */}
      <div className="px-5 py-2.5 bg-slate-50/70 border-b border-slate-100 flex flex-wrap items-center justify-between gap-x-6 gap-y-2 text-xs">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
          <span className="text-slate-500 font-medium">Routes:</span>
          {simplifiedEntries.map(({ route, color }) => {
            const active = route.route_id === selectedRoute?.route_id;
            const lineColor = !route.is_safe_to_travel ? '#991B1B' : color;
            return (
              <button
                key={route.route_id}
                type="button"
                onClick={() => onSelectRoute(route.route_id)}
                className={`inline-flex items-center gap-2 transition-colors whitespace-nowrap ${
                  active ? 'text-navy-900 font-semibold' : 'text-slate-600 hover:text-navy-900'
                }`}
              >
                <span
                  className="inline-block w-5 h-1 rounded-full"
                  style={{
                    backgroundColor: lineColor,
                    borderBottom: !route.is_safe_to_travel ? '1px dashed #991B1B' : undefined,
                  }}
                  aria-hidden="true"
                />
                <span>{route.summary}</span>
                {route.is_recommended && (
                  <span className="text-teal-700 font-medium">(Recommended)</span>
                )}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1 text-slate-600">
          <span className="text-slate-500 font-medium">Risk &amp; Heatmap:</span>
          {RISK_LEGEND_LEVELS.map((level) => {
            const pres = getRiskPresentation(level);
            return (
              <span key={level} className="inline-flex items-center gap-1.5 whitespace-nowrap">
                <span
                  className="w-2.5 h-2.5 rounded-full inline-block"
                  style={{ backgroundColor: pres.swatchHex }}
                  aria-hidden="true"
                />
                <span>{pres.label}</span>
              </span>
            );
          })}
        </div>
      </div>

      {/* Interactive Leaflet Viewport */}
      <div className="relative w-full h-[400px] sm:h-[480px] lg:h-[520px] bg-slate-100">
        <MapContainer
          center={APP_CONFIG.map.defaultCenter}
          zoom={APP_CONFIG.map.defaultZoom}
          scrollWheelZoom
          preferCanvas
          className="w-full h-full z-0"
        >
          <TileLayer
            attribution={APP_CONFIG.map.tileAttribution}
            url={APP_CONFIG.map.tileUrl}
          />

          <FitBoundsOnce tripKey={tripKey} boundsPoints={boundsPoints} />

          {/* Spatial Weather Heatmap rendered in dedicated pane BELOW route lines & markers */}
          <CorridorHeatmapLayer
            visible={heatmapVisible}
            metric={heatmapMetric}
            routes={routes}
            heatmapPoints={heatmapPoints}
            hourOffset={forecastHour}
            useProjectedCheckpoints={forecastMode === 'shifted_eta'}
          />

          {/* Distinguishable Alternative Routes + Highlighted Recommended Corridor */}
          <RoutePolylinesLayer
            entries={simplifiedEntries}
            selectedRouteId={selectedRoute?.route_id ?? null}
            onSelectRoute={onSelectRoute}
          />

          {/* Origin (A) & Destination (B) Markers */}
          <EndpointMarkersLayer
            origin={origin}
            destination={destination}
            departureTime={departureTime}
            selectedRoute={selectedRoute}
          />

          {/* Risk-Coded Checkpoint Markers with Detailed Popups */}
          <CheckpointMarkersLayer
            routes={routes}
            selectedRouteId={selectedRoute?.route_id ?? null}
            selectedCheckpointIndex={selectedCheckpointIndex}
            showAllRoutesCheckpoints={showAllRoutesCheckpoints}
            onSelectRoute={onSelectRoute}
            onSelectCheckpoint={onSelectCheckpoint}
          />

          {/* Live Truck Telemetry Marker (when Real-Time Monitoring session is active) */}
          {liveTelemetry && (
            <Marker
              position={[liveTelemetry.telemetry.latitude, liveTelemetry.telemetry.longitude]}
              icon={createLiveTruckIcon(
                liveTelemetry.unitId,
                getRiskPresentation(liveTelemetry.telemetry.current_risk).swatchHex,
              )}
              zIndexOffset={1100}
            >
              <Popup>
                <div className="text-xs space-y-1.5 min-w-[200px]">
                  <div className="font-mono font-bold text-navy-900">
                    {liveTelemetry.unitId} · Live Position
                  </div>
                  <div className="font-mono text-[11px] text-slate-700 tabular-nums space-y-0.5">
                    <div>
                      Mile {liveTelemetry.telemetry.mile_marker.toFixed(1)} (
                      {liveTelemetry.telemetry.progress_percent.toFixed(1)}%)
                    </div>
                    <div>
                      Remaining: {formatMiles(liveTelemetry.telemetry.remaining_miles)} ·{' '}
                      {formatDuration(liveTelemetry.telemetry.remaining_duration_seconds)}
                    </div>
                    <div>
                      Speed:{' '}
                      {liveTelemetry.telemetry.speed_mph !== null
                        ? `${liveTelemetry.telemetry.speed_mph.toFixed(0)} mph`
                        : 'Stationary'}{' '}
                      ({liveTelemetry.telemetry.source.toUpperCase()})
                    </div>
                    <div>
                      Updated: {formatIsoTimestamp(liveTelemetry.telemetry.updated_at)}
                    </div>
                  </div>
                </div>
              </Popup>
            </Marker>
          )}
        </MapContainer>
      </div>

      {/* Smooth 0–48 Hour Forecast Slider */}
      <ForecastTimelineSlider
        timestamps={heatmapTimestamps}
        hourlyPeaks={hourlyPeaks}
        hourOffset={forecastHour}
        mode={forecastMode}
        outOfHorizonCount={outOfHorizonCount}
        onHourChange={onForecastHourChange}
        onModeChange={onForecastModeChange}
      />
    </section>
  );
}
