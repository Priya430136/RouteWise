import type { RoutingService } from '../routing/services/routingService.ts';
import type { ValidatedRouteRequest } from '../routing/validation.ts';
import type { CheckpointWeatherService } from '../weather/services/weatherService.ts';
import {
  RouteComparisonService,
  type EvaluatedCheckpointSegment,
  type RouteComparisonInput,
} from './comparisonService.ts';
import { WeatherRiskService } from './riskService.ts';
import type { RiskLevel } from './types.ts';

export interface CorridorHeatmapPoint {
  route_id: string;
  latitude: number;
  longitude: number;
  hourly: Array<{
    wind_speed_mph: number | null;
    wind_gusts_mph?: number | null;
    rain_in_hr: number | null;
    snow_in_hr: number | null;
    temperature_f: number | null;
    risk_score: number | null;
    overall_risk: RiskLevel | null;
  }>;
}

export class RouteAnalysisOrchestrator {
  private readonly routingService: RoutingService;
  private readonly weatherService: CheckpointWeatherService;
  private readonly riskService: WeatherRiskService;
  private readonly comparisonService: RouteComparisonService;

  constructor(
    routingService: RoutingService,
    weatherService: CheckpointWeatherService,
    riskService = new WeatherRiskService(),
    comparisonService = new RouteComparisonService(),
  ) {
    this.routingService = routingService;
    this.weatherService = weatherService;
    this.riskService = riskService;
    this.comparisonService = comparisonService;
  }

  public async analyzeTrip(request: ValidatedRouteRequest): Promise<Record<string, unknown>> {
    const routeResult = await this.routingService.generateRoutes(request);

    const profiles = await Promise.all(
      routeResult.routes.map((route) =>
        this.weatherService.buildRouteWeatherProfile({
          routeId: route.route_id,
          summary: route.summary,
          coordinates: route.coordinates,
          distanceMiles: route.distance_miles,
          durationSeconds: route.duration_seconds,
          departureTime: request.departureTime,
          checkpointIntervalMiles: request.checkpointIntervalMiles,
          segmentDurations: route.segment_durations.length > 0 ? route.segment_durations : undefined,
        }),
      ),
    );

    const comparisonInputs: RouteComparisonInput[] = [];
    let heatmapTimestamps: string[] = [];
    const heatmapPoints: CorridorHeatmapPoint[] = [];
    const seenCoords = new Set<string>();

    const routePayloadById = new Map<string, Record<string, unknown>>();

    routeResult.routes.forEach((route, idx) => {
      const profile = profiles[idx];
      const evaluatedSegments: EvaluatedCheckpointSegment[] = [];
      const mergedCheckpoints = profile.checkpoints.map((cp) => {
        const assessment = this.riskService.evaluateCheckpoint({
          checkpoint_index: cp.checkpoint_index,
          mile_marker: cp.mile_marker,
          segment_miles: cp.segment_miles,
          wind_speed_mph: cp.weather?.wind_speed_mph ?? null,
          rain_in_hr: cp.weather?.rain_in_hr ?? null,
          snow_in_hr: cp.weather?.snow_in_hr ?? null,
          load_weight_lbs: request.loadWeightLbs,
        });
        evaluatedSegments.push({
          checkpoint_index: cp.checkpoint_index,
          mile_marker: cp.mile_marker,
          segment_miles: cp.segment_miles,
          assessment,
        });
        return {
          ...cp,
          risk: assessment,
        };
      });

      if (heatmapTimestamps.length === 0 && profile.forecast_horizon.timestamps.length > 0) {
        heatmapTimestamps = profile.forecast_horizon.timestamps;
      }

      for (const hp of profile.forecast_horizon.corridor_points) {
        const key = `${hp.latitude.toFixed(3)}:${hp.longitude.toFixed(3)}`;
        if (seenCoords.has(key)) continue;
        seenCoords.add(key);

        const hourlyWithRisk = hp.hourly.map((slot) => {
          const slotEval = this.riskService.evaluateCheckpoint({
            wind_speed_mph: slot.wind_speed_mph,
            rain_in_hr: slot.rain_in_hr,
            snow_in_hr: slot.snow_in_hr,
            load_weight_lbs: request.loadWeightLbs,
          });
          return {
            ...slot,
            risk_score: slotEval.risk_score,
            overall_risk: slotEval.overall_risk,
          };
        });

        heatmapPoints.push({
          route_id: route.route_id,
          latitude: hp.latitude,
          longitude: hp.longitude,
          hourly: hourlyWithRisk,
        });
      }

      comparisonInputs.push({
        route_id: route.route_id,
        summary: route.summary,
        total_distance_miles: route.distance_miles,
        duration_seconds: route.duration_seconds,
        checkpoints: evaluatedSegments,
      });

      routePayloadById.set(route.route_id, {
        ...route,
        eta_estimation_method: profile.eta_estimation_method,
        eta_approximation_note: profile.eta_approximation_note,
        checkpoint_count: profile.checkpoint_count,
        available_weather_count: profile.available_weather_count,
        missing_weather_count: profile.missing_weather_count,
        checkpoints: mergedCheckpoints,
      });
    });

    const comparison = this.comparisonService.compareRoutes(comparisonInputs);
    const rankedRoutes = comparison.routes.map((metrics) => {
      const baseRoute = routePayloadById.get(metrics.route_id)!;
      return {
        ...baseRoute,
        rank: metrics.rank,
        is_recommended: metrics.is_recommended,
        is_safe_to_travel: metrics.is_safe_to_travel,
        safety_status: metrics.safety_status,
        comparison_note: metrics.comparison_note,
        comparison_vs_recommended: metrics.comparison_vs_recommended,
        risk_summary: {
          has_no_travel: !metrics.is_safe_to_travel,
          safety_status: metrics.safety_status,
          highest_risk: metrics.highest_risk,
          average_risk_score: metrics.average_risk_score,
          risky_checkpoint_count: metrics.risky_checkpoint_count,
          no_travel_checkpoint_count: metrics.no_travel_checkpoint_count,
          low_risk_miles: metrics.low_risk_miles,
          moderate_risk_miles: metrics.moderate_risk_miles,
          high_risk_miles: metrics.high_risk_miles,
          severe_risk_miles: metrics.severe_risk_miles,
          no_travel_miles: metrics.no_travel_miles,
          counts_by_risk: metrics.counts_by_risk,
          miles_by_risk: metrics.miles_by_risk,
        },
      };
    });

    return {
      ...routeResult,
      weather_provider: 'open-meteo',
      boundary_convention: this.riskService.boundaryConvention,
      units: {
        wind_speed: 'mph',
        rain: 'in/hr',
        snow: 'in/hr',
        temperature: 'fahrenheit',
      },
      recommendation: {
        recommended_route_id: comparison.recommended_route_id,
        all_routes_unsafe: comparison.all_routes_unsafe,
        deciding_factor: comparison.deciding_factor,
        recommendation_reason: comparison.recommendation_reason,
        safety_advisory: comparison.safety_advisory,
        priority_order: comparison.priority_order,
      },
      routes: rankedRoutes,
      corridor_heatmap: {
        hours_covered: 48,
        timestamps: heatmapTimestamps,
        points: heatmapPoints,
      },
    };
  }
}
