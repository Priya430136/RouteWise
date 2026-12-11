"""Health check API views for verifying backend and dependency availability."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from django.conf import settings
from django.db import DatabaseError, connection
from rest_framework import status
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView


def _check_database() -> str:
    """Verify database connectivity without leaking connection internals."""
    try:
        connection.ensure_connection()
        return "connected"
    except DatabaseError:
        return "unavailable"


class HealthCheckView(APIView):
    """Returns service health metadata and dependency readiness."""

    authentication_classes: list[Any] = []
    permission_classes: list[Any] = []

    def get(self, request: Request) -> Response:
        rw_config: dict[str, Any] = getattr(settings, "ROUTEWISE_CONFIG", {})
        db_status = _check_database()

        payload: dict[str, Any] = {
            "status": "ok",
            "service": rw_config.get("SERVICE_NAME", "routewise-api"),
            "version": rw_config.get("API_VERSION", "1.0.0"),
            "environment": getattr(settings, "ENVIRONMENT", "development"),
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "checks": {
                "database": db_status,
                "mapbox_configured": bool(rw_config.get("MAPBOX_ACCESS_TOKEN")),
                "active_routing_provider": rw_config.get("ROUTING_PROVIDER", "osrm"),
                "open_meteo_configured": bool(rw_config.get("OPEN_METEO_BASE_URL")),
            },
        }
        return Response(payload, status=status.HTTP_200_OK)
