"""Django REST Framework serializers for checkpoint weather endpoints."""

from __future__ import annotations

import math
from typing import Any

from rest_framework import serializers

SUPPORTED_CHECKPOINT_INTERVALS = (10, 25, 50)


class CheckpointWeatherRequestSerializer(serializers.Serializer):
    """Validates direct checkpoint weather sampling requests for a route geometry."""

    route_id = serializers.CharField(required=False, default="route-1", max_length=64)
    summary = serializers.CharField(required=False, default="Selected Route", max_length=200)
    coordinates = serializers.ListField(
        child=serializers.ListField(
            child=serializers.FloatField(),
            min_length=2,
            max_length=3,
        ),
        min_length=2,
        required=True,
    )
    distance_miles = serializers.FloatField(required=False, default=0.0, min_value=0.0)
    duration_seconds = serializers.FloatField(required=True, min_value=0.0)
    departure_time = serializers.DateTimeField(required=True)
    checkpoint_interval_miles = serializers.IntegerField(required=True)
    segment_durations = serializers.ListField(
        child=serializers.FloatField(min_value=0.0),
        required=False,
        allow_empty=True,
    )

    def validate_checkpoint_interval_miles(self, value: int) -> int:
        if value not in SUPPORTED_CHECKPOINT_INTERVALS:
            raise serializers.ValidationError(
                "Checkpoint interval must be one of: 10, 25, or 50 miles."
            )
        return value

    def validate_coordinates(self, coords: list[list[float]]) -> list[list[float]]:
        for pair in coords:
            lng, lat = pair[0], pair[1]
            if not (math.isfinite(lng) and math.isfinite(lat) and -180 <= lng <= 180 and -90 <= lat <= 90):
                raise serializers.ValidationError(
                    "Each coordinate must be a finite [longitude, latitude] pair."
                )
        return coords

    def validate(self, attrs: dict[str, Any]) -> dict[str, Any]:
        if not math.isfinite(attrs["duration_seconds"]):
            raise serializers.ValidationError({"duration_seconds": ["Duration must be finite."]})
        return attrs
