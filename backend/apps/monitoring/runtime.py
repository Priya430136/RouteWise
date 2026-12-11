"""Process-scoped TripMonitorManager singleton wired to the Django analysis pipeline."""

from __future__ import annotations

from typing import Any

from apps.monitoring.exceptions import MonitoringValidationError
from apps.monitoring.services.monitor_manager import TripMonitorManager
from apps.risk.services.analyze_service import RouteAnalysisOrchestrator
from apps.routing.serializers import RouteGenerationRequestSerializer


def _run_fresh_django_analysis(raw_request: dict[str, Any]) -> dict[str, Any]:
    """Validate trip request via DRF serializer and execute uncached live Open-Meteo analysis."""
    serializer = RouteGenerationRequestSerializer(data=raw_request)
    if not serializer.is_valid():
        raise MonitoringValidationError(
            "One or more trip parameters are invalid.",
            details={str(k): [str(v) for v in vals] for k, vals in serializer.errors.items()},
        )
    data = serializer.validated_data
    orchestrator = RouteAnalysisOrchestrator(bypass_weather_cache=True)
    return orchestrator.analyze_trip(
        origin=data["origin"],
        destination=data["destination"],
        departure_time=data["departure_time"],
        load_weight_lbs=float(data["load_weight_lbs"]),
        checkpoint_interval_miles=int(data["checkpoint_interval_miles"]),
    )


_MANAGER_INSTANCE: TripMonitorManager | None = None


def get_monitor_manager() -> TripMonitorManager:
    global _MANAGER_INSTANCE
    if _MANAGER_INSTANCE is None:
        _MANAGER_INSTANCE = TripMonitorManager(analyze_trip_fn=_run_fresh_django_analysis)
    return _MANAGER_INSTANCE
