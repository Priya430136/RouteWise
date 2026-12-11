"""Django REST Framework input serializers with strict trip parameter validation."""

from __future__ import annotations

import math
from typing import Any

from rest_framework import serializers

from apps.routing.domain import GeoPoint, ResolvedLocation

SUPPORTED_CHECKPOINT_INTERVALS: tuple[int, ...] = (10, 25, 50)
MAX_LOAD_WEIGHT_LBS: float = 120_000.0


class LocationInputField(serializers.Field):
    """
    Accepts either a free-text location string (e.g. 'Chicago, IL') or a
    pre-geocoded coordinate object ({ latitude, longitude, label?, id? }).
    """

    def to_internal_value(self, data: Any) -> str | ResolvedLocation:
        if isinstance(data, str):
            cleaned = data.strip()
            if len(cleaned) < 2:
                raise serializers.ValidationError(
                    "Location must contain at least 2 characters."
                )
            if len(cleaned) > 200:
                raise serializers.ValidationError(
                    "Location must be 200 characters or fewer."
                )
            return cleaned

        if isinstance(data, dict):
            raw_lat = data.get("latitude", data.get("lat"))
            raw_lng = data.get("longitude", data.get("lng"))
            if raw_lat is None or raw_lng is None:
                raise serializers.ValidationError(
                    "Coordinate objects must include both 'latitude' and 'longitude'."
                )
            try:
                lat = float(raw_lat)
                lng = float(raw_lng)
            except (TypeError, ValueError) as exc:
                raise serializers.ValidationError(
                    "Latitude and longitude must be valid numbers."
                ) from exc

            if not (math.isfinite(lat) and -90.0 <= lat <= 90.0):
                raise serializers.ValidationError(
                    "Latitude must be between -90 and 90 degrees."
                )
            if not (math.isfinite(lng) and -180.0 <= lng <= 180.0):
                raise serializers.ValidationError(
                    "Longitude must be between -180 and 180 degrees."
                )

            label = str(data.get("label") or f"{lat:.4f}, {lng:.4f}").strip()
            short_name = str(data.get("short_name") or label).strip()
            loc_id = str(data.get("id") or f"coord-{lng:.5f}-{lat:.5f}")
            place_type = str(data.get("place_type") or "coordinate")

            return ResolvedLocation(
                id=loc_id,
                label=label,
                short_name=short_name,
                point=GeoPoint(latitude=lat, longitude=lng),
                place_type=place_type,
            )

        raise serializers.ValidationError(
            "Location must be a text address/city or a coordinate object."
        )

    def to_representation(self, value: str | ResolvedLocation) -> Any:
        if isinstance(value, ResolvedLocation):
            return value.to_dict()
        return value


class LocationValidationRequestSerializer(serializers.Serializer):
    """Validates requests to /api/v1/locations/validate/."""

    query = serializers.CharField(
        required=True,
        allow_blank=False,
        trim_whitespace=True,
        min_length=2,
        max_length=200,
    )
    limit = serializers.IntegerField(
        required=False,
        default=5,
        min_value=1,
        max_value=10,
    )


class RouteGenerationRequestSerializer(serializers.Serializer):
    """Validates trip parameters for /api/v1/routes/generate/."""

    origin = LocationInputField(required=True)
    destination = LocationInputField(required=True)
    departure_time = serializers.DateTimeField(required=True)
    load_weight_lbs = serializers.FloatField(
        required=True,
        min_value=0.0,
        max_value=MAX_LOAD_WEIGHT_LBS,
    )
    checkpoint_interval_miles = serializers.IntegerField(required=True)

    def validate_load_weight_lbs(self, value: float) -> float:
        if not math.isfinite(value):
            raise serializers.ValidationError("Load weight must be a finite number.")
        return value

    def validate_checkpoint_interval_miles(self, value: int) -> int:
        if value not in SUPPORTED_CHECKPOINT_INTERVALS:
            raise serializers.ValidationError(
                "Checkpoint interval must be one of: 10, 25, or 50 miles."
            )
        return value

    def validate(self, attrs: dict[str, Any]) -> dict[str, Any]:
        origin = attrs.get("origin")
        destination = attrs.get("destination")
        if (
            isinstance(origin, str)
            and isinstance(destination, str)
            and origin.strip().lower() == destination.strip().lower()
        ):
            raise serializers.ValidationError(
                {"destination": ["Origin and destination must be different locations."]}
            )
        return attrs
