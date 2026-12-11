"""Mapbox Geocoding v5 provider implementation (HTTP integration only)."""

from __future__ import annotations

from typing import Any
from urllib.parse import quote

import httpx

from apps.routing.domain import GeoPoint, ResolvedLocation
from apps.routing.exceptions import (
    MissingProviderTokenError,
    ProviderTimeoutError,
    ProviderUnavailableError,
)
from apps.routing.providers.base import GeocodingProvider

MAPBOX_GEOCODING_BASE_URL = "https://api.mapbox.com/geocoding/v5/mapbox.places"


class MapboxGeocodingProvider(GeocodingProvider):
    """Calls Mapbox Places Geocoding API and normalizes candidate locations."""

    provider_name = "mapbox"

    def __init__(
        self,
        access_token: str,
        *,
        timeout_seconds: float = 10.0,
        client: httpx.Client | None = None,
    ) -> None:
        self._access_token = access_token.strip()
        self._timeout_seconds = timeout_seconds
        self._client = client

    def geocode(self, query: str, *, limit: int = 5) -> list[ResolvedLocation]:
        if not self._access_token:
            raise MissingProviderTokenError(
                "Mapbox access token is not configured on the server. Set MAPBOX_ACCESS_TOKEN in the backend environment."
            )

        encoded_query = quote(query.strip(), safe="")
        url = f"{MAPBOX_GEOCODING_BASE_URL}/{encoded_query}.json"
        params = {
            "access_token": self._access_token,
            "limit": str(max(1, min(limit, 10))),
            "types": "address,place,postcode,locality,region,poi",
            "autocomplete": "true",
        }

        payload = self._perform_request(url, params)
        features = payload.get("features")
        if not isinstance(features, list):
            return []

        results: list[ResolvedLocation] = []
        for feature in features:
            parsed = self._parse_feature(feature)
            if parsed is not None:
                results.append(parsed)
        return results

    def _perform_request(self, url: str, params: dict[str, str]) -> dict[str, Any]:
        try:
            if self._client is not None:
                response = self._client.get(url, params=params, timeout=self._timeout_seconds)
            else:
                with httpx.Client(timeout=self._timeout_seconds) as client:
                    response = client.get(url, params=params)
        except httpx.TimeoutException as exc:
            raise ProviderTimeoutError(
                "Geocoding provider timed out while validating the location."
            ) from exc
        except httpx.HTTPError as exc:
            raise ProviderUnavailableError(
                "Unable to communicate with the geocoding provider."
            ) from exc

        if response.status_code in (401, 403):
            raise MissingProviderTokenError(
                "Mapbox rejected the configured access token. Verify MAPBOX_ACCESS_TOKEN."
            )
        if response.status_code == 429:
            raise ProviderUnavailableError(
                "Geocoding provider rate limit reached. Please retry shortly.",
                status_code=503,
                code="PROVIDER_RATE_LIMITED",
            )
        if response.status_code >= 400:
            raise ProviderUnavailableError(
                f"Geocoding provider returned an error (HTTP {response.status_code})."
            )

        try:
            data = response.json()
        except ValueError as exc:
            raise ProviderUnavailableError(
                "Geocoding provider returned malformed JSON."
            ) from exc

        if not isinstance(data, dict):
            raise ProviderUnavailableError("Geocoding provider returned an unexpected response.")
        return data

    @staticmethod
    def _parse_feature(feature: Any) -> ResolvedLocation | None:
        if not isinstance(feature, dict):
            return None
        center = feature.get("center")
        if not isinstance(center, list) or len(center) < 2:
            return None
        try:
            lng = float(center[0])
            lat = float(center[1])
        except (TypeError, ValueError):
            return None

        place_name = str(feature.get("place_name") or feature.get("text") or "").strip()
        short_name = str(feature.get("text") or place_name).strip()
        place_types = feature.get("place_type")
        place_type = str(place_types[0]) if isinstance(place_types, list) and place_types else "place"
        feature_id = str(feature.get("id") or f"mapbox-{lng:.5f}-{lat:.5f}")

        if not place_name:
            return None

        return ResolvedLocation(
            id=feature_id,
            label=place_name,
            short_name=short_name,
            point=GeoPoint(latitude=lat, longitude=lng),
            place_type=place_type,
        )
