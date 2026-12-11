"""Django REST Framework views for location validation and route generation."""

from __future__ import annotations

from typing import Any

from rest_framework import status
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.routing.exceptions import RoutingDomainError
from apps.routing.serializers import (
    LocationValidationRequestSerializer,
    RouteGenerationRequestSerializer,
)
from apps.routing.services.geocoding import GeocodingService
from apps.routing.services.routing import RoutingService


def _validation_error_response(errors: dict[str, Any]) -> Response:
    return Response(
        {
            "code": "VALIDATION_ERROR",
            "detail": "One or more request parameters are invalid.",
            "errors": errors,
        },
        status=status.HTTP_400_BAD_REQUEST,
    )


class LocationValidateView(APIView):
    """
    Validates and geocodes a free-text location query.
    Supports both POST (JSON body) and GET (?query=...&limit=5).
    """

    authentication_classes: list[Any] = []
    permission_classes: list[Any] = []

    def get_geocoding_service(self) -> GeocodingService:
        return GeocodingService()

    def get(self, request: Request) -> Response:
        raw_data = {
            "query": request.query_params.get("query", request.query_params.get("q", "")),
            "limit": request.query_params.get("limit", 5),
        }
        return self._handle_validation(raw_data)

    def post(self, request: Request) -> Response:
        return self._handle_validation(request.data)

    def _handle_validation(self, data: Any) -> Response:
        serializer = LocationValidationRequestSerializer(data=data)
        if not serializer.is_valid():
            return _validation_error_response(serializer.errors)

        validated = serializer.validated_data
        try:
            service = self.get_geocoding_service()
            result = service.validate_location(
                validated["query"],
                limit=validated["limit"],
            )
        except RoutingDomainError as exc:
            return Response(exc.to_error_payload(), status=exc.status_code)

        return Response(result.to_dict(), status=status.HTTP_200_OK)


class RouteGenerateView(APIView):
    """
    Generates up to three real alternative driving routes in GeoJSON format.
    Weather sampling and risk calculations are intentionally deferred to later phases.
    """

    authentication_classes: list[Any] = []
    permission_classes: list[Any] = []

    def get_routing_service(self) -> RoutingService:
        return RoutingService()

    def post(self, request: Request) -> Response:
        serializer = RouteGenerationRequestSerializer(data=request.data)
        if not serializer.is_valid():
            return _validation_error_response(serializer.errors)

        validated = serializer.validated_data
        try:
            service = self.get_routing_service()
            result = service.generate_routes(
                origin=validated["origin"],
                destination=validated["destination"],
                departure_time=validated["departure_time"],
                load_weight_lbs=validated["load_weight_lbs"],
                checkpoint_interval_miles=validated["checkpoint_interval_miles"],
            )
        except RoutingDomainError as exc:
            return Response(exc.to_error_payload(), status=exc.status_code)

        return Response(result.to_dict(), status=status.HTTP_200_OK)
