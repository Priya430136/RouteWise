"""DRF serializers for stateless checkpoint risk evaluation."""

from __future__ import annotations

import math

from rest_framework import serializers

MAX_LOAD_WEIGHT_LBS = 120_000.0


class SingleCheckpointRiskSerializer(serializers.Serializer):
    checkpoint_index = serializers.IntegerField(required=False, default=0, min_value=0)
    mile_marker = serializers.FloatField(required=False, default=0.0, min_value=0.0)
    segment_miles = serializers.FloatField(required=False, default=0.0, min_value=0.0)
    wind_speed_mph = serializers.FloatField(required=False, allow_null=True, min_value=0.0, default=None)
    rain_in_hr = serializers.FloatField(required=False, allow_null=True, min_value=0.0, default=None)
    snow_in_hr = serializers.FloatField(required=False, allow_null=True, min_value=0.0, default=None)


class RiskEvaluationRequestSerializer(serializers.Serializer):
    load_weight_lbs = serializers.FloatField(required=True, min_value=0.0, max_value=MAX_LOAD_WEIGHT_LBS)
    checkpoints = SingleCheckpointRiskSerializer(many=True, required=True, allow_empty=False)

    def validate_load_weight_lbs(self, value: float) -> float:
        if not math.isfinite(value):
            raise serializers.ValidationError("load_weight_lbs must be finite.")
        return value
