"""Abstract provider interfaces keeping external APIs decoupled from business logic."""

from __future__ import annotations

from abc import ABC, abstractmethod

from apps.routing.domain import GeoPoint, RawProviderRoute, ResolvedLocation


class GeocodingProvider(ABC):
    """Contract for resolving free-text location queries to coordinates."""

    provider_name: str

    @abstractmethod
    def geocode(self, query: str, *, limit: int = 5) -> list[ResolvedLocation]:
        """Return matching locations ordered by relevance."""


class RoutingProvider(ABC):
    """Contract for generating driving routes between two coordinates."""

    provider_name: str

    @abstractmethod
    def get_routes(
        self,
        origin: GeoPoint,
        destination: GeoPoint,
        *,
        max_alternatives: int = 3,
    ) -> list[RawProviderRoute]:
        """Return up to `max_alternatives` real driving routes from the provider."""
