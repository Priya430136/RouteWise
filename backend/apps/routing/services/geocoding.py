"""Geocoding business service decoupled from external provider transport."""

from __future__ import annotations

import hashlib

from apps.routing.domain import LocationValidationResult, ResolvedLocation
from apps.routing.exceptions import InvalidLocationError, LocationNotFoundError
from apps.routing.providers.base import GeocodingProvider
from apps.routing.providers.factory import get_geocoding_provider

DEFAULT_GEOCODE_CACHE_TTL_SECONDS = 3600  # 1 hour


def _build_geocode_cache_key(provider_name: str, limit: int, query: str) -> str:
    digest = hashlib.sha256(query.strip().lower().encode("utf-8")).hexdigest()[:24]
    return f"routewise:geocode:v1:{provider_name}:{limit}:{digest}"


class GeocodingService:
    """Validates and resolves free-text location queries through a GeocodingProvider."""

    def __init__(
        self,
        provider: GeocodingProvider | None = None,
        *,
        cache_ttl_seconds: int = DEFAULT_GEOCODE_CACHE_TTL_SECONDS,
    ) -> None:
        self._provider = provider or get_geocoding_provider()
        self._cache_ttl_seconds = max(0, int(cache_ttl_seconds))

    def _cache_get(self, key: str) -> list[ResolvedLocation] | None:
        if self._cache_ttl_seconds <= 0:
            return None
        try:
            from django.core.cache import cache

            cached = cache.get(key)
            return cached if isinstance(cached, list) else None
        except Exception:
            return None

    def _cache_set(self, key: str, matches: list[ResolvedLocation]) -> None:
        if self._cache_ttl_seconds <= 0:
            return
        try:
            from django.core.cache import cache

            cache.set(key, matches, timeout=self._cache_ttl_seconds)
        except Exception:
            pass

    def validate_location(self, query: str, *, limit: int = 5) -> LocationValidationResult:
        cleaned_query = query.strip()
        if len(cleaned_query) < 2:
            raise InvalidLocationError(
                "Location query must contain at least 2 non-whitespace characters."
            )

        clamped_limit = max(1, min(limit, 10))
        cache_key = _build_geocode_cache_key(
            self._provider.provider_name, clamped_limit, cleaned_query
        )
        matches = self._cache_get(cache_key)
        if matches is None:
            matches = self._provider.geocode(cleaned_query, limit=clamped_limit)
            if matches:
                self._cache_set(cache_key, matches)

        if not matches:
            raise LocationNotFoundError(
                f"No matching location was found for '{cleaned_query}'. Please provide a valid city, state, or address."
            )

        return LocationValidationResult(
            query=cleaned_query,
            provider=self._provider.provider_name,
            primary_match=matches[0],
            suggestions=tuple(matches),
        )

    def resolve_single_location(self, query: str, *, field_name: str) -> ResolvedLocation:
        try:
            validation = self.validate_location(query, limit=1)
        except LocationNotFoundError as exc:
            raise LocationNotFoundError(
                f"Could not resolve {field_name} location '{query.strip()}'.",
                details={field_name: ["Location could not be found."]},
            ) from exc
        return validation.primary_match
