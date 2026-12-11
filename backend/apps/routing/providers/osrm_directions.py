"""OSRM public driving directions provider (secondary keyless fallback)."""

from __future__ import annotations

from typing import Any

import httpx

from apps.routing.domain import GeoPoint, RawProviderRoute
from apps.routing.exceptions import (
    NoRouteFoundError,
    ProviderTimeoutError,
    ProviderUnavailableError,
)
from apps.routing.providers.base import RoutingProvider

OSRM_DIRECTIONS_BASE_URL = "https://router.project-osrm.org/route/v1/driving"


class OsrmDirectionsProvider(RoutingProvider):
    """
    Real OpenStreetMap OSRM driving directions provider used when Mapbox token
    is not yet configured. Never fabricates synthetic alternative routes.
    """

    provider_name = "osrm"

    def __init__(
        self,
        *,
        base_url: str = OSRM_DIRECTIONS_BASE_URL,
        timeout_seconds: float = 15.0,
        client: httpx.Client | None = None,
    ) -> None:
        self._base_url = base_url.rstrip("/")
        self._timeout_seconds = timeout_seconds
        self._client = client

    def get_routes(
        self,
        origin: GeoPoint,
        destination: GeoPoint,
        *,
        max_alternatives: int = 3,
    ) -> list[RawProviderRoute]:
        coords = (
            f"{origin.longitude:.6f},{origin.latitude:.6f};"
            f"{destination.longitude:.6f},{destination.latitude:.6f}"
        )
        url = f"{self._base_url}/{coords}"
        params = {
            "alternatives": str(max(1, min(max_alternatives, 3))),
            "geometries": "geojson",
            "overview": "full",
            "steps": "true",
            "annotations": "duration,distance",
        }

        try:
            if self._client is not None:
                response = self._client.get(url, params=params, timeout=self._timeout_seconds)
            else:
                with httpx.Client(timeout=self._timeout_seconds) as client:
                    response = client.get(url, params=params)
        except httpx.TimeoutException as exc:
            raise ProviderTimeoutError("Routing provider timed out.") from exc
        except httpx.HTTPError as exc:
            raise ProviderUnavailableError("Unable to reach OSRM routing service.") from exc

        if response.status_code >= 400:
            raise ProviderUnavailableError(f"Routing provider returned HTTP {response.status_code}.")

        try:
            data = response.json()
        except ValueError as exc:
            raise ProviderUnavailableError("Routing provider returned malformed JSON.") from exc

        if not isinstance(data, dict):
            raise ProviderUnavailableError("Unexpected response from routing provider.")

        code = str(data.get("code") or "")
        if code in {"NoRoute", "NoSegment"}:
            raise NoRouteFoundError("No drivable route found between origin and destination.")
        if code and code != "Ok":
            raise ProviderUnavailableError(str(data.get("message") or f"OSRM error: {code}"))

        raw_routes = data.get("routes")
        if not isinstance(raw_routes, list) or not raw_routes:
            raise NoRouteFoundError("Routing provider returned no drivable routes.")

        parsed: list[RawProviderRoute] = []
        for idx, route in enumerate(raw_routes[:max_alternatives]):
            if not isinstance(route, dict):
                continue
            geom = route.get("geometry")
            if not isinstance(geom, dict) or geom.get("type") != "LineString":
                continue
            raw_coords = geom.get("coordinates")
            if not isinstance(raw_coords, list) or len(raw_coords) < 2:
                continue
            coord_tuples = tuple(
                (float(p[0]), float(p[1]))
                for p in raw_coords
                if isinstance(p, list) and len(p) >= 2
            )
            if len(coord_tuples) < 2:
                continue

            legs = route.get("legs") or []
            summaries: list[str] = []
            seg_durations: list[float] = []
            seg_distances: list[float] = []
            for leg in legs:
                if not isinstance(leg, dict):
                    continue
                s = str(leg.get("summary") or "").strip()
                if s:
                    summaries.append(s)
                ann = leg.get("annotation")
                if isinstance(ann, dict):
                    durs = ann.get("duration") or []
                    dists = ann.get("distance") or []
                    seg_durations.extend(float(v) for v in durs if isinstance(v, (int, float)))
                    seg_distances.extend(float(v) for v in dists if isinstance(v, (int, float)))

            base_summary = " / ".join(summaries) if summaries else f"Corridor Option {idx + 1}"
            if any(item.summary == base_summary for item in parsed):
                base_summary = f"{base_summary} (Alt {idx + 1})"

            parsed.append(
                RawProviderRoute(
                    summary=base_summary,
                    distance_meters=float(route["distance"]),
                    duration_seconds=float(route["duration"]),
                    coordinates=coord_tuples,
                    segment_durations=tuple(seg_durations),
                    segment_distances=tuple(seg_distances),
                )
            )

        if not parsed:
            raise NoRouteFoundError("Routing provider returned no usable GeoJSON routes.")
        return parsed
