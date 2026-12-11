"""Comprehensive Pytest tests for Phase 2 Django routing & geocoding APIs."""

from __future__ import annotations

from datetime import datetime, timezone
from unittest.mock import patch

import pytest
from rest_framework.test import APIClient

from apps.routing.domain import GeoPoint, RawProviderRoute, ResolvedLocation
from apps.routing.exceptions import (
    MissingProviderTokenError,
    ProviderTimeoutError,
    ProviderUnavailableError,
)
from apps.routing.providers.base import GeocodingProvider, RoutingProvider
from apps.routing.services.geocoding import GeocodingService
from apps.routing.services.routing import RoutingService


class StubGeocodingProvider(GeocodingProvider):
    provider_name = "mapbox"

    def __init__(self, mapping: dict[str, list[ResolvedLocation]]) -> None:
        self._mapping = mapping

    def geocode(self, query: str, *, limit: int = 5) -> list[ResolvedLocation]:
        return self._mapping.get(query.lower(), [])[:limit]


class StubRoutingProvider(RoutingProvider):
    provider_name = "mapbox"

    def __init__(self, routes: list[RawProviderRoute]) -> None:
        self._routes = routes

    def get_routes(
        self,
        origin: GeoPoint,
        destination: GeoPoint,
        *,
        max_alternatives: int = 3,
    ) -> list[RawProviderRoute]:
        return self._routes[:max_alternatives]


CHICAGO = ResolvedLocation(
    id="place.chicago",
    label="Chicago, Illinois, United States",
    short_name="Chicago",
    point=GeoPoint(latitude=41.8781, longitude=-87.6298),
)
DENVER = ResolvedLocation(
    id="place.denver",
    label="Denver, Colorado, United States",
    short_name="Denver",
    point=GeoPoint(latitude=39.7392, longitude=-104.9903),
)

SAMPLE_ROUTES = [
    RawProviderRoute(
        summary="I-80 W",
        distance_meters=1612430.0,
        duration_seconds=52410.0,
        coordinates=((-87.6298, 41.8781), (-95.9345, 41.2565), (-104.9903, 39.7392)),
        segment_durations=(25000.0, 27410.0),
        segment_distances=(760000.0, 852430.0),
    ),
    RawProviderRoute(
        summary="I-80 W / I-76 W",
        distance_meters=1648000.0,
        duration_seconds=54120.0,
        coordinates=((-87.6298, 41.8781), (-96.7026, 40.8136), (-104.9903, 39.7392)),
        segment_durations=(26000.0, 28120.0),
        segment_distances=(780000.0, 868000.0),
    ),
    RawProviderRoute(
        summary="I-70 W",
        distance_meters=1715000.0,
        duration_seconds=56900.0,
        coordinates=((-87.6298, 41.8781), (-94.5786, 39.0997), (-104.9903, 39.7392)),
        segment_durations=(29000.0, 27900.0),
        segment_distances=(850000.0, 865000.0),
    ),
]


def test_location_validate_success() -> None:
    geocoder = GeocodingService(provider=StubGeocodingProvider({"chicago, il": [CHICAGO]}))
    client = APIClient()

    with patch("apps.routing.views.LocationValidateView.get_geocoding_service", return_value=geocoder):
        response = client.post(
            "/api/v1/locations/validate/",
            {"query": "Chicago, IL", "limit": 5},
            format="json",
        )

    assert response.status_code == 200
    body = response.json()
    assert body["valid"] is True
    assert body["primary_match"]["label"] == "Chicago, Illinois, United States"
    assert body["primary_match"]["coordinates"] == [-87.6298, 41.8781]


def test_location_validate_not_found_returns_404() -> None:
    geocoder = GeocodingService(provider=StubGeocodingProvider({}))
    client = APIClient()

    with patch("apps.routing.views.LocationValidateView.get_geocoding_service", return_value=geocoder):
        response = client.post(
            "/api/v1/locations/validate/",
            {"query": "Nonexistent Place 99999"},
            format="json",
        )

    assert response.status_code == 404
    assert response.json()["code"] == "LOCATION_NOT_FOUND"


def test_route_generate_returns_three_geojson_routes() -> None:
    geocoder = GeocodingService(
        provider=StubGeocodingProvider({"chicago, il": [CHICAGO], "denver, co": [DENVER]})
    )
    routing_service = RoutingService(
        routing_provider=StubRoutingProvider(SAMPLE_ROUTES),
        geocoding_service=geocoder,
    )
    client = APIClient()

    with patch("apps.routing.views.RouteGenerateView.get_routing_service", return_value=routing_service):
        response = client.post(
            "/api/v1/routes/generate/",
            {
                "origin": "Chicago, IL",
                "destination": "Denver, CO",
                "departure_time": "2026-12-12T08:00:00Z",
                "load_weight_lbs": 42000,
                "checkpoint_interval_miles": 25,
            },
            format="json",
        )

    assert response.status_code == 200
    body = response.json()
    assert body["route_count"] == 3
    assert body["alternatives_notice"] is None
    assert len(body["routes"]) == 3
    first = body["routes"][0]
    assert first["summary"] == "I-80 W"
    assert first["geometry"]["type"] == "LineString"
    assert len(first["coordinates"]) == 3
    assert first["distance_miles"] > 1000
    assert first["estimated_arrival_time"].endswith("Z")


def test_route_generate_does_not_fabricate_when_fewer_than_three_returned() -> None:
    geocoder = GeocodingService(
        provider=StubGeocodingProvider({"chicago, il": [CHICAGO], "denver, co": [DENVER]})
    )
    routing_service = RoutingService(
        routing_provider=StubRoutingProvider(SAMPLE_ROUTES[:1]),
        geocoding_service=geocoder,
    )

    result = routing_service.generate_routes(
        origin="Chicago, IL",
        destination="Denver, CO",
        departure_time=datetime(2026, 12, 12, 8, 0, tzinfo=timezone.utc),
        load_weight_lbs=35000,
        checkpoint_interval_miles=25,
    )

    assert len(result.routes) == 1
    assert result.alternatives_notice is not None
    assert "No synthetic alternatives were fabricated" in result.alternatives_notice


@pytest.mark.parametrize(
    "payload,expected_field",
    [
        (
            {
                "origin": "Chicago, IL",
                "destination": "Denver, CO",
                "departure_time": "2026-12-12T08:00:00Z",
                "load_weight_lbs": -500,
                "checkpoint_interval_miles": 25,
            },
            "load_weight_lbs",
        ),
        (
            {
                "origin": "Chicago, IL",
                "destination": "Denver, CO",
                "departure_time": "2026-12-12T08:00:00Z",
                "load_weight_lbs": 40000,
                "checkpoint_interval_miles": 15,
            },
            "checkpoint_interval_miles",
        ),
        (
            {
                "origin": "Chicago, IL",
                "destination": "Chicago, IL",
                "departure_time": "2026-12-12T08:00:00Z",
                "load_weight_lbs": 40000,
                "checkpoint_interval_miles": 25,
            },
            "destination",
        ),
        (
            {
                "origin": "Chicago, IL",
                "destination": "Denver, CO",
                "departure_time": "not-a-timestamp",
                "load_weight_lbs": 40000,
                "checkpoint_interval_miles": 25,
            },
            "departure_time",
        ),
    ],
)
def test_route_generate_input_validation(payload: dict, expected_field: str) -> None:
    client = APIClient()
    response = client.post("/api/v1/routes/generate/", payload, format="json")
    assert response.status_code == 400
    body = response.json()
    assert body["code"] == "VALIDATION_ERROR"
    assert expected_field in body["errors"]


@pytest.mark.parametrize(
    "exc,expected_status,expected_code",
    [
        (MissingProviderTokenError("Missing token"), 503, "MISSING_PROVIDER_TOKEN"),
        (ProviderTimeoutError("Timed out"), 504, "PROVIDER_TIMEOUT"),
        (ProviderUnavailableError("Upstream 500"), 502, "PROVIDER_ERROR"),
    ],
)
def test_provider_errors_map_to_expected_http_statuses(
    exc: Exception, expected_status: int, expected_code: str
) -> None:
    class FailingProvider(GeocodingProvider):
        provider_name = "mapbox"

        def geocode(self, query: str, *, limit: int = 5) -> list[ResolvedLocation]:
            raise exc

    client = APIClient()
    geocoder = GeocodingService(provider=FailingProvider())
    with patch("apps.routing.views.LocationValidateView.get_geocoding_service", return_value=geocoder):
        response = client.post("/api/v1/locations/validate/", {"query": "Chicago, IL"}, format="json")

    assert response.status_code == expected_status
    assert response.json()["code"] == expected_code
