"""DRF views for checkpoint weather sampling and route+weather enrichment."""

from __future__ import annotations

from typing import Any

from rest_framework import status
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.routing.exceptions import RoutingDomainError
from apps.routing.serializers import RouteGenerationRequestSerializer
from apps.routing.services.routing import RoutingService
from apps.weather.exceptions import WeatherDomainError
from apps.weather.serializers import CheckpointWeatherRequestSerializer
from apps.weather.services.weather_service import CheckpointWeatherService


def _validation_error(errors: dict[str, Any]) -> Response:
    return Response(
        {
            "code": "VALIDATION_ERROR",
            "detail": "One or more request parameters are invalid.",
            "errors": errors,
        },
        status=status.HTTP_400_BAD_REQUEST,
    )


class CheckpointWeatherView(APIView):
    """
    POST /api/v1/weather/checkpoints/
    Samples checkpoints along a GeoJSON route coordinate list, estimates arrival
    times at each checkpoint, and attaches ETA-matched Open-Meteo forecasts plus
    the 0-48h corridor forecast horizon.
    """

    authentication_classes: list[Any] = []
    permission_classes: list[Any] = []

    def get_weather_service(self) -> CheckpointWeatherService:
        return CheckpointWeatherService()

    def post(self, request: Request) -> Response:
        serializer = CheckpointWeatherRequestSerializer(data=request.data)
        if not serializer.is_valid():
            return _validation_error(serializer.errors)

        data = serializer.validated_data
        try:
            service = self.get_weather_service()
            profile = service.build_route_weather_profile(
                route_id=data["route_id"],
                summary=data["summary"],
                coordinates=data["coordinates"],
                distance_miles=data["distance_miles"],
                duration_seconds=data["duration_seconds"],
                departure_time=data["departure_time"],
                checkpoint_interval_miles=data["checkpoint_interval_miles"],
                segment_durations=data.get("segment_durations"),
            )
        except WeatherDomainError as exc:
            return Response(exc.to_error_payload(), status=exc.status_code)

        return Response(
            {
                "weather_provider": "open-meteo",
                "units": {
                    "wind_speed": "mph",
                    "rain": "in/hr",
                    "snow": "in/hr",
                    "temperature": "fahrenheit",
                },
                "route": profile.to_dict(),
            },
            status=status.HTTP_200_OK,
        )


class RouteWeatherView(APIView):
    """
    POST /api/v1/routes/weather/
    Generates up to 3 driving routes via RoutingService and enriches every route
    with ETA-aligned checkpoint weather and 0-48h corridor forecast data.
    Risk scoring and route recommendation are intentionally deferred to Phase 4.
    """

    authentication_classes: list[Any] = []
    permission_classes: list[Any] = []

    def get_routing_service(self) -> RoutingService:
        return RoutingService()

    def get_weather_service(self) -> CheckpointWeatherService:
        return CheckpointWeatherService()

    def post(self, request: Request) -> Response:
        serializer = RouteGenerationRequestSerializer(data=request.data)
        if not serializer.is_valid():
            return _validation_error(serializer.errors)

        data = serializer.validated_data
        try:
            route_result = self.get_routing_service().generate_routes(
                origin=data["origin"],
                destination=data["destination"],
                departure_time=data["departure_time"],
                load_weight_lbs=data["load_weight_lbs"],
                checkpoint_interval_miles=data["checkpoint_interval_miles"],
            )
            weather_service = self.get_weather_service()
            enriched_routes: list[dict[str, Any]] = []
            for route in route_result.routes:
                profile = weather_service.build_route_weather_profile(
                    route_id=route.route_id,
                    summary=route.summary,
                    coordinates=route.coordinates,
                    distance_miles=route.distance_miles,
                    duration_seconds=route.duration_seconds,
                    departure_time=route_result.departure_time,
                    checkpoint_interval_miles=route_result.checkpoint_interval_miles,
                    segment_durations=route.segment_durations or None,
                )
                route_dict = route.to_dict()
                profile_dict = profile.to_dict()
                route_dict["eta_estimation_method"] = profile_dict["eta_estimation_method"]
                route_dict["eta_approximation_note"] = profile_dict["eta_approximation_note"]
                route_dict["checkpoint_count"] = profile_dict["checkpoint_count"]
                route_dict["available_weather_count"] = profile_dict["available_weather_count"]
                route_dict["missing_weather_count"] = profile_dict["missing_weather_count"]
                route_dict["checkpoints"] = profile_dict["checkpoints"]
                route_dict["forecast_horizon"] = profile_dict["forecast_horizon"]
                enriched_routes.append(route_dict)
        except (RoutingDomainError, WeatherDomainError) as exc:
            return Response(exc.to_error_payload(), status=exc.status_code)

        response_payload = route_result.to_dict()
        response_payload["weather_provider"] = "open-meteo"
        response_payload["units"] = {
            "wind_speed": "mph",
            "rain": "in/hr",
            "snow": "in/hr",
            "temperature": "fahrenheit",
        }
        response_payload["routes"] = enriched_routes
        return Response(response_payload, status=status.HTTP_200_OK)
