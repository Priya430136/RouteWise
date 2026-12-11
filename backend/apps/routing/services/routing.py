"""Routing business service orchestrating location resolution and alternative route extraction."""

from __future__ import annotations

import math
from datetime import datetime, timedelta, timezone
from typing import Literal

from apps.routing.domain import (
    GeoPoint,
    ResolvedLocation,
    RouteGenerationResult,
    RouteOption,
)
from apps.routing.exceptions import InvalidLocationError
from apps.routing.providers.base import RoutingProvider
from apps.routing.providers.factory import get_routing_provider
from apps.routing.services.geocoding import GeocodingService

METERS_PER_MILE = 1609.344
MIN_TRIP_SEPARATION_MILES = 0.25


def _haversine_miles(a: GeoPoint, b: GeoPoint) -> float:
    """Great-circle distance in statute miles between two WGS84 points."""
    earth_radius_miles = 3958.7613
    lat1, lon1 = math.radians(a.latitude), math.radians(a.longitude)
    lat2, lon2 = math.radians(b.latitude), math.radians(b.longitude)
    dlat = lat2 - lat1
    dlon = lon2 - lon1
    h = (
        math.sin(dlat / 2) ** 2
        + math.cos(lat1) * math.cos(lat2) * math.sin(dlon / 2) ** 2
    )
    return 2 * earth_radius_miles * math.asin(min(1.0, math.sqrt(h)))


class RoutingService:
    """
    Generates up to three real driving routes for a freight trip.
    External API calls are delegated strictly to injected providers.
    """

    def __init__(
        self,
        *,
        routing_provider: RoutingProvider | None = None,
        geocoding_service: GeocodingService | None = None,
        max_alternatives: int = 3,
    ) -> None:
        self._routing_provider = routing_provider or get_routing_provider()
        self._geocoding_service = geocoding_service or GeocodingService()
        self._max_alternatives = max_alternatives

    def generate_routes(
        self,
        *,
        origin: str | ResolvedLocation,
        destination: str | ResolvedLocation,
        departure_time: datetime,
        load_weight_lbs: float,
        checkpoint_interval_miles: Literal[10, 25, 50],
    ) -> RouteGenerationResult:
        resolved_origin = (
            origin
            if isinstance(origin, ResolvedLocation)
            else self._geocoding_service.resolve_single_location(origin, field_name="origin")
        )
        resolved_destination = (
            destination
            if isinstance(destination, ResolvedLocation)
            else self._geocoding_service.resolve_single_location(
                destination, field_name="destination"
            )
        )

        if _haversine_miles(resolved_origin.point, resolved_destination.point) < MIN_TRIP_SEPARATION_MILES:
            raise InvalidLocationError(
                "Origin and destination must be distinct locations at least 0.25 miles apart.",
                details={
                    "destination": ["Destination cannot be the same location as origin."]
                },
            )

        departure_utc = (
            departure_time.replace(tzinfo=timezone.utc)
            if departure_time.tzinfo is None
            else departure_time.astimezone(timezone.utc)
        )

        raw_routes = self._routing_provider.get_routes(
            resolved_origin.point,
            resolved_destination.point,
            max_alternatives=self._max_alternatives,
        )

        routes: list[RouteOption] = []
        for index, raw in enumerate(raw_routes[: self._max_alternatives]):
            eta = departure_utc + timedelta(seconds=raw.duration_seconds)
            routes.append(
                RouteOption(
                    route_id=f"route-{index + 1}",
                    route_index=index,
                    summary=raw.summary,
                    distance_meters=raw.distance_meters,
                    distance_miles=raw.distance_meters / METERS_PER_MILE,
                    duration_seconds=raw.duration_seconds,
                    duration_minutes=raw.duration_seconds / 60.0,
                    estimated_arrival_time=eta,
                    coordinates=raw.coordinates,
                    segment_durations=raw.segment_durations,
                    segment_distances=raw.segment_distances,
                )
            )

        alternatives_notice: str | None = None
        if len(routes) < self._max_alternatives:
            plural = "route" if len(routes) == 1 else "routes"
            alternatives_notice = (
                f"Routing provider returned {len(routes)} real driving {plural} "
                f"(fewer than the {self._max_alternatives} requested). "
                "No synthetic alternatives were fabricated."
            )

        return RouteGenerationResult(
            provider=self._routing_provider.provider_name,
            origin=resolved_origin,
            destination=resolved_destination,
            departure_time=departure_utc,
            load_weight_lbs=load_weight_lbs,
            checkpoint_interval_miles=checkpoint_interval_miles,
            requested_alternatives=self._max_alternatives,
            routes=tuple(routes),
            alternatives_notice=alternatives_notice,
        )
