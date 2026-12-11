"""DRF API views for checkpoint risk evaluation and end-to-end weather-aware route analysis."""

from __future__ import annotations

import logging
from typing import Any

from django.db import DatabaseError
from rest_framework import status
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.risk.domain import CheckpointRiskInput
from apps.risk.models import AnalyzedTrip
from apps.risk.serializers import RiskEvaluationRequestSerializer
from apps.risk.services.analyze_service import RouteAnalysisOrchestrator
from apps.risk.services.risk_service import WeatherRiskService
from apps.routing.exceptions import RoutingDomainError
from apps.routing.serializers import RouteGenerationRequestSerializer
from apps.routing.services.routing import RoutingService
from apps.weather.exceptions import WeatherDomainError
from apps.weather.services.weather_service import CheckpointWeatherService

logger = logging.getLogger(__name__)


class RiskEvaluateView(APIView):
    """POST /api/v1/risk/evaluate/ — Evaluates checkpoint weather against Spotter risk/load rules."""

    authentication_classes: list[Any] = []
    permission_classes: list[Any] = []

    def post(self, request: Request) -> Response:
        serializer = RiskEvaluationRequestSerializer(data=request.data)
        if not serializer.is_valid():
            return Response(
                {
                    "code": "VALIDATION_ERROR",
                    "detail": "One or more risk evaluation parameters are invalid.",
                    "errors": serializer.errors,
                },
                status=status.HTTP_400_BAD_REQUEST,
            )

        data = serializer.validated_data
        load_weight = float(data["load_weight_lbs"])
        inputs = [
            CheckpointRiskInput(
                checkpoint_index=int(item.get("checkpoint_index", idx)),
                mile_marker=float(item.get("mile_marker", 0.0)),
                segment_miles=float(item.get("segment_miles", 0.0)),
                wind_speed_mph=item.get("wind_speed_mph"),
                rain_in_hr=item.get("rain_in_hr"),
                snow_in_hr=item.get("snow_in_hr"),
                load_weight_lbs=load_weight,
            )
            for idx, item in enumerate(data["checkpoints"])
        ]

        service = WeatherRiskService()
        result = service.evaluate_checkpoints(inputs)
        result["load_weight_lbs"] = load_weight
        return Response(result, status=status.HTTP_200_OK)


class RouteAnalyzeView(APIView):
    """
    POST /api/v1/routes/analyze/ — Full end-to-end RouteWise pipeline delegated to
    RouteAnalysisOrchestrator (keeps HTTP views thin and single-source-of-truth).
    Automatically persists each completed analysis to PostgreSQL (`AnalyzedTrip`).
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
            return Response(
                {
                    "code": "VALIDATION_ERROR",
                    "detail": "One or more trip parameters are invalid.",
                    "errors": serializer.errors,
                },
                status=status.HTTP_400_BAD_REQUEST,
            )

        data = serializer.validated_data
        orchestrator = RouteAnalysisOrchestrator(
            routing_service=self.get_routing_service(),
            weather_service=self.get_weather_service(),
        )

        try:
            response_payload = orchestrator.analyze_trip(
                origin=data["origin"],
                destination=data["destination"],
                departure_time=data["departure_time"],
                load_weight_lbs=float(data["load_weight_lbs"]),
                checkpoint_interval_miles=int(data["checkpoint_interval_miles"]),
            )
        except (RoutingDomainError, WeatherDomainError) as exc:
            return Response(exc.to_error_payload(), status=exc.status_code)

        self._persist_trip(data, response_payload)
        return Response(response_payload, status=status.HTTP_200_OK)

    @staticmethod
    def _persist_trip(validated_data: dict[str, Any], response_payload: dict[str, Any]) -> None:
        try:
            trip_params = response_payload.get("trip_parameters", {})
            origin_info = trip_params.get("origin", {})
            dest_info = trip_params.get("destination", {})
            recommendation = response_payload.get("recommendation", {})
            rec_id = recommendation.get("recommended_route_id")
            rec_summary = ""
            for route in response_payload.get("routes", []):
                if route.get("route_id") == rec_id:
                    rec_summary = str(route.get("summary") or "")
                    break

            request_snapshot = {
                "origin": str(validated_data["origin"]),
                "destination": str(validated_data["destination"]),
                "departure_time": validated_data["departure_time"].isoformat().replace("+00:00", "Z"),
                "load_weight_lbs": float(validated_data["load_weight_lbs"]),
                "checkpoint_interval_miles": int(validated_data["checkpoint_interval_miles"]),
            }

            saved = AnalyzedTrip.objects.create(
                origin_label=str(origin_info.get("label") or validated_data["origin"])[:255],
                origin_short_name=str(origin_info.get("short_name") or validated_data["origin"])[:128],
                destination_label=str(dest_info.get("label") or validated_data["destination"])[:255],
                destination_short_name=str(dest_info.get("short_name") or validated_data["destination"])[:128],
                departure_time=validated_data["departure_time"],
                load_weight_lbs=float(validated_data["load_weight_lbs"]),
                checkpoint_interval_miles=int(validated_data["checkpoint_interval_miles"]),
                routing_provider=str(response_payload.get("provider") or "osrm")[:64],
                recommended_route_id=str(rec_id)[:64] if rec_id else None,
                recommended_route_summary=rec_summary[:255],
                all_routes_unsafe=bool(recommendation.get("all_routes_unsafe", False)),
                request_payload=request_snapshot,
                response_payload=response_payload,
            )
            response_payload["trip_id"] = str(saved.id)
        except DatabaseError:
            logger.warning("Skipping AnalyzedTrip persistence because database table is unavailable.")


class TripHistoryListView(APIView):
    """GET /api/v1/trips/ & DELETE /api/v1/trips/ — Lists or clears persisted trip analyses."""

    authentication_classes: list[Any] = []
    permission_classes: list[Any] = []

    def get(self, request: Request) -> Response:
        raw_limit = request.query_params.get("limit", "20")
        try:
            limit = max(1, min(int(raw_limit), 50))
        except ValueError:
            limit = 20

        try:
            trips = [trip.to_api_record() for trip in AnalyzedTrip.objects.all()[:limit]]
        except DatabaseError:
            return Response(
                {"code": "DATABASE_UNAVAILABLE", "detail": "Trip history database is unavailable."},
                status=status.HTTP_503_SERVICE_UNAVAILABLE,
            )

        return Response({"count": len(trips), "trips": trips}, status=status.HTTP_200_OK)

    def delete(self, _request: Request) -> Response:
        try:
            deleted_count, _ = AnalyzedTrip.objects.all().delete()
        except DatabaseError:
            return Response(
                {"code": "DATABASE_UNAVAILABLE", "detail": "Trip history database is unavailable."},
                status=status.HTTP_503_SERVICE_UNAVAILABLE,
            )
        return Response({"deleted_count": deleted_count}, status=status.HTTP_200_OK)


class TripHistoryDetailView(APIView):
    """GET/DELETE /api/v1/trips/<uuid:trip_id>/ — Retrieves or deletes a persisted trip."""

    authentication_classes: list[Any] = []
    permission_classes: list[Any] = []

    def get(self, _request: Request, trip_id: Any) -> Response:
        try:
            trip = AnalyzedTrip.objects.filter(id=trip_id).first()
        except DatabaseError:
            return Response(
                {"code": "DATABASE_UNAVAILABLE", "detail": "Trip history database is unavailable."},
                status=status.HTTP_503_SERVICE_UNAVAILABLE,
            )
        if trip is None:
            return Response(
                {"code": "TRIP_NOT_FOUND", "detail": f"Trip '{trip_id}' was not found."},
                status=status.HTTP_404_NOT_FOUND,
            )
        return Response({"trip": trip.to_api_record()}, status=status.HTTP_200_OK)

    def delete(self, _request: Request, trip_id: Any) -> Response:
        try:
            deleted_count, _ = AnalyzedTrip.objects.filter(id=trip_id).delete()
        except DatabaseError:
            return Response(
                {"code": "DATABASE_UNAVAILABLE", "detail": "Trip history database is unavailable."},
                status=status.HTTP_503_SERVICE_UNAVAILABLE,
            )
        if deleted_count == 0:
            return Response(
                {"code": "TRIP_NOT_FOUND", "detail": f"Trip '{trip_id}' was not found."},
                status=status.HTTP_404_NOT_FOUND,
            )
        return Response({"deleted": True, "id": str(trip_id)}, status=status.HTTP_200_OK)
