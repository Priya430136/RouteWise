"""Provider factory selecting Mapbox (primary) with optional OSRM/Nominatim live fallback."""

from __future__ import annotations

import os
from typing import Any

from django.conf import settings

from apps.routing.providers.base import GeocodingProvider, RoutingProvider
from apps.routing.providers.mapbox_directions import MapboxDirectionsProvider
from apps.routing.providers.mapbox_geocoding import MapboxGeocodingProvider
from apps.routing.providers.nominatim_geocoding import NominatimGeocodingProvider
from apps.routing.providers.osrm_directions import OsrmDirectionsProvider


def _get_routewise_config() -> dict[str, Any]:
    return getattr(settings, "ROUTEWISE_CONFIG", {})


def _should_use_osrm_fallback(token: str) -> bool:
    forced = os.getenv("ROUTING_PROVIDER", "").strip().lower()
    if forced == "mapbox":
        return False
    if forced == "osrm":
        return True
    allow_fallback = os.getenv("ALLOW_OSRM_FALLBACK", "true").strip().lower() in {
        "1",
        "true",
        "yes",
    }
    return (not token.strip()) and allow_fallback


def get_geocoding_provider() -> GeocodingProvider:
    config = _get_routewise_config()
    token = str(config.get("MAPBOX_ACCESS_TOKEN", ""))
    timeout = float(config.get("GEOCODING_TIMEOUT_SECONDS", 10.0))
    if _should_use_osrm_fallback(token):
        return NominatimGeocodingProvider(timeout_seconds=timeout)
    return MapboxGeocodingProvider(access_token=token, timeout_seconds=timeout)


def get_routing_provider() -> RoutingProvider:
    config = _get_routewise_config()
    token = str(config.get("MAPBOX_ACCESS_TOKEN", ""))
    timeout = float(config.get("ROUTING_TIMEOUT_SECONDS", 15.0))
    if _should_use_osrm_fallback(token):
        return OsrmDirectionsProvider(timeout_seconds=timeout)
    return MapboxDirectionsProvider(access_token=token, timeout_seconds=timeout)
