"""Mapbox Directions v5 provider implementation (HTTP integration only)."""

from __future__ import annotations

from typing import Any

import httpx

from apps.routing.domain import GeoPoint, RawProviderRoute
from apps.routing.exceptions import (
    MissingProviderTokenError,
    NoRouteFoundError,
    ProviderTimeoutError,
    ProviderUnavailableError,
)
from apps.routing.providers.base import RoutingProvider

MAPBOX_DIRECTIONS_BASE_URL = "https://api.mapbox.com/directions/v5/mapbox/driving"


class MapboxDirectionsProvider(RoutingProvider):
    """
    Fetches up to three real alternative driving routes in GeoJSON format.
    Never fabricates synthetic routes when Mapbox returns fewer than three.
    """

    provider_name = "mapbox"

    def __init__(
        self,
        access_token: str,
        *,
        timeout_seconds: float = 15.0,
        client: httpx.Client | None = None,
    ) -> None:
        self._access_token = access_token.strip()
        self._timeout_seconds = timeout_seconds
        self._client = client

    def get_routes(
        self,
        origin: GeoPoint,
        destination: GeoPoint,
        *,
        max_alternatives: int = 3,
    ) -> list[RawProviderRoute]:
        if not self._access_token:
            raise MissingProviderTokenError(
                "Mapbox access token is not configured on the server. Set MAPBOX_ACCESS_TOKEN in the backend environment."
            )

        coords_segment = (
            f"{origin.longitude:.6f},{origin.latitude:.6f};"
            f"{destination.longitude:.6f},{destination.latitude:.6f}"
        )
        url = f"{MAPBOX_DIRECTIONS_BASE_URL}/{coords_segment}"
        params = {
            "access_token": self._access_token,
            "alternatives": "true",
            "geometries": "geojson",
            "overview": "full",
            "steps": "true",
            "annotations": "duration,distance",
        }

        payload = self._perform_request(url, params)
        mapbox_code = str(payload.get("code") or "")

        if mapbox_code in {"NoRoute", "NoSegment"}:
            raise NoRouteFoundError(
                "No drivable highway route was found between the specified origin and destination."
            )
        if mapbox_code and mapbox_code != "Ok":
            message = str(payload.get("message") or f"Routing provider returned code '{mapbox_code}'.")
            raise ProviderUnavailableError(message)

        raw_routes = payload.get("routes")
        if not isinstance(raw_routes, list) or len(raw_routes) == 0:
            raise NoRouteFoundError(
                "Routing provider returned no drivable routes for this trip."
            )

        parsed_routes: list[RawProviderRoute] = []
        for idx, route in enumerate(raw_routes[:max_alternatives]):
            parsed = self._parse_route(route, idx)
            if parsed is not None:
                parsed_routes.append(parsed)

        if not parsed_routes:
            raise NoRouteFoundError(
                "Routing provider returned routes without usable GeoJSON geometry."
            )
        return parsed_routes

    def _perform_request(self, url: str, params: dict[str, str]) -> dict[str, Any]:
        try:
            if self._client is not None:
                response = self._client.get(url, params=params, timeout=self._timeout_seconds)
            else:
                with httpx.Client(timeout=self._timeout_seconds) as client:
                    response = client.get(url, params=params)
        except httpx.TimeoutException as exc:
            raise ProviderTimeoutError(
                "Routing provider timed out while calculating alternative routes."
            ) from exc
        except httpx.HTTPError as exc:
            raise ProviderUnavailableError(
                "Unable to communicate with the routing provider."
            ) from exc

        if response.status_code in (401, 403):
            raise MissingProviderTokenError(
                "Mapbox rejected the configured access token. Verify MAPBOX_ACCESS_TOKEN."
            )
        if response.status_code == 422:
            raise NoRouteFoundError(
                "Unable to compute a drivable route between these coordinates."
            )
        if response.status_code == 429:
            raise ProviderUnavailableError(
                "Routing provider rate limit reached. Please retry shortly.",
                status_code=503,
                code="PROVIDER_RATE_LIMITED",
            )
        if response.status_code >= 400:
            raise ProviderUnavailableError(
                f"Routing provider returned an error (HTTP {response.status_code})."
            )

        try:
            data = response.json()
        except ValueError as exc:
            raise ProviderUnavailableError("Routing provider returned malformed JSON.") from exc

        if not isinstance(data, dict):
            raise ProviderUnavailableError("Routing provider returned an unexpected response.")
        return data

    @staticmethod
    def _parse_route(route: Any, index: int) -> RawProviderRoute | None:
        if not isinstance(route, dict):
            return None

        geometry = route.get("geometry")
        if not isinstance(geometry, dict) or geometry.get("type") != "LineString":
            return None
        raw_coords = geometry.get("coordinates")
        if not isinstance(raw_coords, list) or len(raw_coords) < 2:
            return None

        coordinates: list[tuple[float, float]] = []
        for pair in raw_coords:
            if not isinstance(pair, list) or len(pair) < 2:
                continue
            try:
                coordinates.append((float(pair[0]), float(pair[1])))
            except (TypeError, ValueError):
                continue

        if len(coordinates) < 2:
            return None

        try:
            distance_meters = float(route["distance"])
            duration_seconds = float(route["duration"])
        except (KeyError, TypeError, ValueError):
            return None

        legs = route.get("legs")
        summaries: list[str] = []
        segment_durations: list[float] = []
        segment_distances: list[float] = []

        if isinstance(legs, list):
            for leg in legs:
                if not isinstance(leg, dict):
                    continue
                leg_summary = str(leg.get("summary") or "").strip()
                if leg_summary:
                    summaries.append(leg_summary)
                annotation = leg.get("annotation")
                if isinstance(annotation, dict):
                    durations = annotation.get("duration")
                    distances = annotation.get("distance")
                    if isinstance(durations, list):
                        segment_durations.extend(float(v) for v in durations if isinstance(v, (int, float)))
                    if isinstance(distances, list):
                        segment_distances.extend(float(v) for v in distances if isinstance(v, (int, float)))

        summary = " / ".join(summaries) if summaries else f"Route Option {index + 1}"

        return RawProviderRoute(
            summary=summary,
            distance_meters=distance_meters,
            duration_seconds=duration_seconds,
            coordinates=tuple(coordinates),
            segment_durations=tuple(segment_durations),
            segment_distances=tuple(segment_distances),
        )
