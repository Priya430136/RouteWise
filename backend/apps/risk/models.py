"""PostgreSQL persistence models for RouteWise analyzed commercial truck trips."""

from __future__ import annotations

import uuid
from typing import Any

from django.db import models


class AnalyzedTrip(models.Model):
    """Persists completed route & weather risk analyses for audit history and quick reload."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    origin_label = models.CharField(max_length=255)
    origin_short_name = models.CharField(max_length=128)
    destination_label = models.CharField(max_length=255)
    destination_short_name = models.CharField(max_length=128)
    departure_time = models.DateTimeField()
    load_weight_lbs = models.FloatField()
    checkpoint_interval_miles = models.PositiveSmallIntegerField()
    routing_provider = models.CharField(max_length=64, default="osrm")
    recommended_route_id = models.CharField(max_length=64, blank=True, null=True)
    recommended_route_summary = models.CharField(max_length=255, blank=True, default="")
    all_routes_unsafe = models.BooleanField(default=False)
    request_payload = models.JSONField()
    response_payload = models.JSONField()
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        ordering = ["-created_at"]
        indexes = [
            models.Index(fields=["-created_at"], name="risk_trip_created_idx"),
        ]

    def __str__(self) -> str:
        return f"{self.origin_short_name} -> {self.destination_short_name} ({self.created_at:%Y-%m-%d %H:%M})"

    def to_api_record(self) -> dict[str, Any]:
        return {
            "id": str(self.id),
            "saved_at": self.created_at.isoformat().replace("+00:00", "Z"),
            "request": self.request_payload,
            "response": self.response_payload,
        }
