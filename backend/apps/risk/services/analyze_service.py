"""End-to-end trip analysis orchestrator shared by DRF views and live monitoring."""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from typing import Any

from apps.risk.domain import CheckpointRiskInput
from apps.risk.services.comparison_service import (
    EvaluatedCheckpointSegment,
    RouteComparisonInput,
    RouteComparisonService,
)
from apps.risk.services.risk_service import WeatherRiskService
from apps.routing.domain import ResolvedLocation
from apps.routing.services.routing import RoutingService
from apps.weather.cache import WeatherForecastCache
from apps.weather.services.weather_service import CheckpointWeatherService


class RouteAnalysisOrchestrator:
    """Runs routing, ETA-matched weather sampling, risk evaluation, and route ranking."""

    def __init__(
        self,
        routing_service: RoutingService | None = None,
        weather_service: CheckpointWeatherService | None = None,
        risk_service: WeatherRiskService | None = None,
        comparison_service: RouteComparisonService | None = None,
        bypass_weather_cache: bool = False,
    ) -> None:
        self._routing_service = routing_service or RoutingService()
        if weather_service is not None:
            self._weather_service = weather_service
        elif bypass_weather_cache:
            self._weather_service = CheckpointWeatherService(
                forecast_cache=WeatherForecastCache(ttl_seconds=0)
            )
        else:
            self._weather_service = CheckpointWeatherService()
        self._risk_service = risk_service or WeatherRiskService()
        self._comparison_service = comparison_service or RouteComparisonService()

    def analyze_trip(
        self,
        *,
        origin: str | ResolvedLocation,
        destination: str | ResolvedLocation,
        departure_time: datetime,
        load_weight_lbs: float,
        checkpoint_interval_miles: int,
    ) -> dict[str, Any]:
        route_result = self._routing_service.generate_routes(
            origin=origin,
            destination=destination,
            departure_time=departure_time,
            load_weight_lbs=load_weight_lbs,
            checkpoint_interval_miles=checkpoint_interval_miles,
        )

        def _fetch_profile(route: Any) -> Any:
            return self._weather_service.build_route_weather_profile(
                route_id=route.route_id,
                summary=route.summary,
                coordinates=route.coordinates,
                distance_miles=route.distance_miles,
                duration_seconds=route.duration_seconds,
                departure_time=route_result.departure_time,
                checkpoint_interval_miles=route_result.checkpoint_interval_miles,
                segment_durations=route.segment_durations or None,
            )

        if len(route_result.routes) > 1:
            with ThreadPoolExecutor(max_workers=min(3, len(route_result.routes))) as pool:
                profiles = list(pool.map(_fetch_profile, route_result.routes))
        else:
            profiles = [_fetch_profile(route) for route in route_result.routes]

        route_payload_by_id: dict[str, dict[str, Any]] = {}
        comparison_inputs: list[RouteComparisonInput] = []
        heatmap_timestamps: list[str] = []
        heatmap_points: list[dict[str, Any]] = []
        seen_heatmap_coords: set[tuple[float, float]] = set()

        for route, profile in zip(route_result.routes, profiles):
            evaluated_segments: list[EvaluatedCheckpointSegment] = []
            merged_checkpoints: list[dict[str, Any]] = []
            for cp in profile.checkpoints:
                assessment = self._risk_service.evaluate_checkpoint(
                    CheckpointRiskInput(
                        checkpoint_index=cp.checkpoint.checkpoint_index,
                        mile_marker=cp.checkpoint.mile_marker,
                        segment_miles=cp.checkpoint.segment_miles,
                        wind_speed_mph=cp.weather.wind_speed_mph if cp.weather else None,
                        rain_in_hr=cp.weather.rain_in_hr if cp.weather else None,
                        snow_in_hr=cp.weather.snow_in_hr if cp.weather else None,
                        load_weight_lbs=load_weight_lbs,
                    )
                )
                evaluated_segments.append(
                    EvaluatedCheckpointSegment(
                        checkpoint_index=cp.checkpoint.checkpoint_index,
                        mile_marker=cp.checkpoint.mile_marker,
                        segment_miles=cp.checkpoint.segment_miles,
                        assessment=assessment,
                    )
                )
                merged = cp.to_dict()
                merged["risk"] = assessment.to_dict()
                merged_checkpoints.append(merged)

            profile_dict = profile.to_dict()
            if not heatmap_timestamps and profile_dict["forecast_horizon"]["timestamps"]:
                heatmap_timestamps = profile_dict["forecast_horizon"]["timestamps"]

            for hp in profile_dict["forecast_horizon"]["corridor_points"]:
                coord_key = (round(hp["latitude"], 3), round(hp["longitude"], 3))
                if coord_key in seen_heatmap_coords:
                    continue
                seen_heatmap_coords.add(coord_key)
                hourly_with_risk = []
                for slot in hp["hourly"]:
                    slot_eval = self._risk_service.evaluate_checkpoint(
                        CheckpointRiskInput(
                            wind_speed_mph=slot["wind_speed_mph"],
                            rain_in_hr=slot["rain_in_hr"],
                            snow_in_hr=slot["snow_in_hr"],
                            load_weight_lbs=load_weight_lbs,
                        )
                    )
                    hourly_with_risk.append(
                        {
                            **slot,
                            "risk_score": slot_eval.risk_score,
                            "overall_risk": (
                                slot_eval.overall_risk.value if slot_eval.overall_risk else None
                            ),
                        }
                    )
                heatmap_points.append(
                    {
                        "route_id": route.route_id,
                        "latitude": hp["latitude"],
                        "longitude": hp["longitude"],
                        "hourly": hourly_with_risk,
                    }
                )

            comparison_inputs.append(
                RouteComparisonInput(
                    route_id=route.route_id,
                    summary=route.summary,
                    total_distance_miles=route.distance_miles,
                    duration_seconds=route.duration_seconds,
                    checkpoints=tuple(evaluated_segments),
                )
            )

            route_dict = route.to_dict()
            route_dict.update(
                {
                    "eta_estimation_method": profile.eta_estimation_method,
                    "eta_approximation_note": profile.eta_approximation_note,
                    "checkpoint_count": profile.checkpoint_count,
                    "available_weather_count": profile.available_weather_count,
                    "missing_weather_count": profile.missing_weather_count,
                    "checkpoints": merged_checkpoints,
                }
            )
            route_payload_by_id[route.route_id] = route_dict

        comparison = self._comparison_service.compare_routes(comparison_inputs)
        ranked_routes: list[dict[str, Any]] = []
        for metrics in comparison.routes:
            m_dict = metrics.to_dict()
            route_dict = route_payload_by_id[metrics.route_id]
            route_dict.update(
                {
                    "rank": m_dict["rank"],
                    "is_recommended": m_dict["is_recommended"],
                    "is_safe_to_travel": m_dict["is_safe_to_travel"],
                    "safety_status": m_dict["safety_status"],
                    "comparison_note": m_dict["comparison_note"],
                    "comparison_vs_recommended": m_dict["comparison_vs_recommended"],
                    "risk_summary": {
                        "has_no_travel": not m_dict["is_safe_to_travel"],
                        "safety_status": m_dict["safety_status"],
                        "highest_risk": m_dict["highest_risk"],
                        "average_risk_score": m_dict["average_risk_score"],
                        "risky_checkpoint_count": m_dict["risky_checkpoint_count"],
                        "no_travel_checkpoint_count": m_dict["no_travel_checkpoint_count"],
                        "low_risk_miles": m_dict["low_risk_miles"],
                        "moderate_risk_miles": m_dict["moderate_risk_miles"],
                        "high_risk_miles": m_dict["high_risk_miles"],
                        "severe_risk_miles": m_dict["severe_risk_miles"],
                        "no_travel_miles": m_dict["no_travel_miles"],
                        "counts_by_risk": m_dict["counts_by_risk"],
                        "miles_by_risk": m_dict["miles_by_risk"],
                    },
                }
            )
            ranked_routes.append(route_dict)

        response_payload = route_result.to_dict()
        response_payload.update(
            {
                "weather_provider": "open-meteo",
                "boundary_convention": self._risk_service.boundary_convention,
                "units": {
                    "wind_speed": "mph",
                    "rain": "in/hr",
                    "snow": "in/hr",
                    "temperature": "fahrenheit",
                },
                "recommendation": {
                    "recommended_route_id": comparison.recommended_route_id,
                    "all_routes_unsafe": comparison.all_routes_unsafe,
                    "deciding_factor": comparison.deciding_factor,
                    "recommendation_reason": comparison.recommendation_reason,
                    "safety_advisory": comparison.safety_advisory,
                    "priority_order": list(comparison.priority_order),
                },
                "routes": ranked_routes,
                "corridor_heatmap": {
                    "hours_covered": 48,
                    "timestamps": heatmap_timestamps,
                    "points": heatmap_points,
                },
            }
        )
        return response_payload
