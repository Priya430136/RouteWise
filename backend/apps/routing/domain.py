"""Pure domain data structures for geocoding and truck routing."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from typing import Any, Literal


@dataclass(frozen=True)
class GeoPoint:
    """WGS84 geographic coordinate pair."""

    latitude: float
    longitude: float

    @property
    def as_lng_lat(self) -> list[float]:
        """GeoJSON coordinate order: [longitude, latitude]."""
        return [self.longitude, self.latitude]


@dataclass(frozen=True)
class ResolvedLocation:
    """Normalized location returned by a geocoding provider."""

    id: str
    label: str
    short_name: str
    point: GeoPoint
    place_type: str = "place"

    def to_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "label": self.label,
            "short_name": self.short_name,
            "latitude": self.point.latitude,
            "longitude": self.point.longitude,
            "coordinates": self.point.as_lng_lat,
            "place_type": self.place_type,
        }


@dataclass(frozen=True)
class LocationValidationResult:
    """Outcome of validating a free-text location query."""

    query: str
    provider: str
    primary_match: ResolvedLocation
    suggestions: tuple[ResolvedLocation, ...]

    def to_dict(self) -> dict[str, Any]:
        return {
            "valid": True,
            "query": self.query,
            "provider": self.provider,
            "primary_match": self.primary_match.to_dict(),
            "suggestions": [item.to_dict() for item in self.suggestions],
        }


@dataclass(frozen=True)
class RawProviderRoute:
    """Raw route extracted by a routing provider before business enrichment."""

    summary: str
    distance_meters: float
    duration_seconds: float
    coordinates: tuple[tuple[float, float], ...]  # (lng, lat) GeoJSON order
    segment_durations: tuple[float, ...] = ()
    segment_distances: tuple[float, ...] = ()


@dataclass(frozen=True)
class RouteOption:
    """Normalized driving route returned by the routing service."""

    route_id: str
    route_index: int
    summary: str
    distance_meters: float
    distance_miles: float
    duration_seconds: float
    duration_minutes: float
    estimated_arrival_time: datetime
    coordinates: tuple[tuple[float, float], ...]
    segment_durations: tuple[float, ...] = ()
    segment_distances: tuple[float, ...] = ()

    @property
    def geojson_geometry(self) -> dict[str, Any]:
        return {
            "type": "LineString",
            "coordinates": [[lng, lat] for lng, lat in self.coordinates],
        }

    def to_dict(self) -> dict[str, Any]:
        coords_list = [[lng, lat] for lng, lat in self.coordinates]
        return {
            "route_id": self.route_id,
            "route_index": self.route_index,
            "summary": self.summary,
            "distance_meters": round(self.distance_meters, 2),
            "distance_miles": round(self.distance_miles, 2),
            "duration_seconds": round(self.duration_seconds, 1),
            "duration_minutes": round(self.duration_minutes, 1),
            "estimated_arrival_time": self.estimated_arrival_time.isoformat().replace("+00:00", "Z"),
            "geometry": {
                "type": "LineString",
                "coordinates": coords_list,
            },
            "coordinates": coords_list,
            "segment_durations": list(self.segment_durations),
            "segment_distances": list(self.segment_distances),
        }


@dataclass(frozen=True)
class RouteGenerationResult:
    """Complete result of generating alternative driving routes for a trip."""

    provider: str
    origin: ResolvedLocation
    destination: ResolvedLocation
    departure_time: datetime
    load_weight_lbs: float
    checkpoint_interval_miles: Literal[10, 25, 50]
    requested_alternatives: int
    routes: tuple[RouteOption, ...]
    alternatives_notice: str | None = None

    def to_dict(self) -> dict[str, Any]:
        return {
            "provider": self.provider,
            "trip_parameters": {
                "origin": self.origin.to_dict(),
                "destination": self.destination.to_dict(),
                "departure_time": self.departure_time.isoformat().replace("+00:00", "Z"),
                "load_weight_lbs": self.load_weight_lbs,
                "checkpoint_interval_miles": self.checkpoint_interval_miles,
            },
            "requested_alternatives": self.requested_alternatives,
            "route_count": len(self.routes),
            "alternatives_notice": self.alternatives_notice,
            "routes": [route.to_dict() for route in self.routes],
        }
