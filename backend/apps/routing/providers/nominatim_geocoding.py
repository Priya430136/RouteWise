"""OpenStreetMap Nominatim geocoding provider (secondary keyless fallback)."""

from __future__ import annotations

import threading
import time
from typing import Any

import httpx

from apps.routing.domain import GeoPoint, ResolvedLocation
from apps.routing.exceptions import ProviderTimeoutError, ProviderUnavailableError
from apps.routing.providers.base import GeocodingProvider

NOMINATIM_SEARCH_URL = "https://nominatim.openstreetmap.org/search"
NOMINATIM_MIN_INTERVAL_SECONDS = 1.05

_nominatim_rate_lock = threading.Lock()
_last_nominatim_request_at = 0.0


def _wait_for_nominatim_slot() -> None:
    """Enforce OpenStreetMap Nominatim's 1 request/second fair-use policy."""
    global _last_nominatim_request_at
    with _nominatim_rate_lock:
        now = time.monotonic()
        wait_seconds = NOMINATIM_MIN_INTERVAL_SECONDS - (now - _last_nominatim_request_at)
        if wait_seconds > 0:
            time.sleep(wait_seconds)
        _last_nominatim_request_at = time.monotonic()


class NominatimGeocodingProvider(GeocodingProvider):
    """Real OpenStreetMap Nominatim geocoder used when Mapbox token is not configured."""

    provider_name = "nominatim"

    def __init__(
        self,
        *,
        timeout_seconds: float = 10.0,
        client: httpx.Client | None = None,
    ) -> None:
        self._timeout_seconds = timeout_seconds
        self._client = client

    def geocode(self, query: str, *, limit: int = 5) -> list[ResolvedLocation]:
        params = {
            "q": query.strip(),
            "format": "jsonv2",
            "addressdetails": "1",
            "limit": str(max(1, min(limit, 10))),
        }
        headers = {"User-Agent": "RouteWise-Weather-Truck-Routing/1.0"}

        try:
            if self._client is not None:
                response = self._client.get(
                    NOMINATIM_SEARCH_URL,
                    params=params,
                    headers=headers,
                    timeout=self._timeout_seconds,
                )
            else:
                _wait_for_nominatim_slot()
                with httpx.Client(timeout=self._timeout_seconds) as client:
                    response = client.get(NOMINATIM_SEARCH_URL, params=params, headers=headers)
        except httpx.TimeoutException as exc:
            raise ProviderTimeoutError("Geocoding provider timed out.") from exc
        except httpx.HTTPError as exc:
            raise ProviderUnavailableError("Unable to reach Nominatim geocoding service.") from exc

        if response.status_code == 429:
            raise ProviderUnavailableError(
                "Geocoding provider rate limit reached. Please retry shortly.",
                status_code=503,
                code="PROVIDER_RATE_LIMITED",
            )
        if response.status_code >= 400:
            raise ProviderUnavailableError(
                f"Geocoding provider returned HTTP {response.status_code}."
            )

        try:
            items = response.json()
        except ValueError as exc:
            raise ProviderUnavailableError("Geocoding provider returned malformed JSON.") from exc

        if not isinstance(items, list):
            return []

        results: list[ResolvedLocation] = []
        for item in items:
            parsed = self._parse_item(item)
            if parsed is not None:
                results.append(parsed)
        return results

    @staticmethod
    def _parse_item(item: Any) -> ResolvedLocation | None:
        if not isinstance(item, dict):
            return None
        try:
            lat = float(item["lat"])
            lng = float(item["lon"])
        except (KeyError, TypeError, ValueError):
            return None

        label = str(item.get("display_name") or "").strip()
        if not label:
            return None
        short_name = str(item.get("name") or label.split(",")[0]).strip()
        place_id = f"osm.{item.get('place_id', f'{lng:.5f}-{lat:.5f}')}"
        place_type = str(item.get("addresstype") or item.get("type") or "place")

        return ResolvedLocation(
            id=place_id,
            label=label,
            short_name=short_name,
            point=GeoPoint(latitude=lat, longitude=lng),
            place_type=place_type,
        )
