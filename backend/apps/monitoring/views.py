"""DRF API views for real-time trip monitoring (parity with Express /api/v1/monitoring/*)."""

from __future__ import annotations

from typing import Any

from rest_framework import status
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.monitoring.exceptions import MonitoringDomainError
from apps.monitoring.runtime import get_monitor_manager
from apps.routing.exceptions import RoutingDomainError
from apps.weather.exceptions import WeatherDomainError


def _parse_optional_float(value: Any) -> float | None:
    if value is None or value == "":
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return float("nan")


class MonitoringSessionListCreateView(APIView):
    """GET/POST /api/v1/monitoring/sessions/"""

    authentication_classes: list[Any] = []
    permission_classes: list[Any] = []

    def get(self, request: Request) -> Response:
        manager = get_monitor_manager()
        return Response(
            {
                "active_count": manager.get_active_count(),
                "sessions": manager.list_session_summaries(),
            },
            status=status.HTTP_200_OK,
        )

    def post(self, request: Request) -> Response:
        body = request.data if isinstance(request.data, dict) else {}
        manager = get_monitor_manager()
        try:
            refresh_raw = body.get("refresh_interval_seconds", 300)
            try:
                refresh_interval = int(refresh_raw)
            except (TypeError, ValueError):
                refresh_interval = -1

            session = manager.create_session(
                request_payload=body.get("request"),
                unit_id=str(body["unit_id"]) if body.get("unit_id") is not None else None,
                active_route_id=(
                    str(body["active_route_id"]) if body.get("active_route_id") is not None else None
                ),
                refresh_interval_seconds=refresh_interval,
                analysis=body.get("analysis") if isinstance(body.get("analysis"), dict) else None,
            )
        except (MonitoringDomainError, RoutingDomainError, WeatherDomainError) as exc:
            return Response(exc.to_error_payload(), status=exc.status_code)

        return Response({"session": session}, status=status.HTTP_201_CREATED)


class MonitoringSessionDetailView(APIView):
    """GET /api/v1/monitoring/sessions/<session_id>/"""

    authentication_classes: list[Any] = []
    permission_classes: list[Any] = []

    def get(self, request: Request, session_id: str) -> Response:
        session = get_monitor_manager().get_session(session_id)
        if session is None:
            return Response(
                {
                    "code": "SESSION_NOT_FOUND",
                    "detail": f'Monitoring session "{session_id}" was not found.',
                },
                status=status.HTTP_404_NOT_FOUND,
            )
        return Response({"session": session}, status=status.HTTP_200_OK)


class MonitoringTelemetryUpdateView(APIView):
    """POST /api/v1/monitoring/sessions/<session_id>/telemetry/"""

    authentication_classes: list[Any] = []
    permission_classes: list[Any] = []

    def post(self, request: Request, session_id: str) -> Response:
        body = request.data if isinstance(request.data, dict) else {}
        try:
            session = get_monitor_manager().update_telemetry(
                session_id,
                latitude=_parse_optional_float(body.get("latitude")),
                longitude=_parse_optional_float(body.get("longitude")),
                mile_marker=_parse_optional_float(body.get("mile_marker")),
                speed_mph=_parse_optional_float(body.get("speed_mph")),
                heading_deg=_parse_optional_float(body.get("heading_deg")),
                source=str(body.get("source") or "checkin"),
            )
        except MonitoringDomainError as exc:
            return Response(exc.to_error_payload(), status=exc.status_code)

        return Response({"session": session}, status=status.HTTP_200_OK)


class MonitoringWeatherRefreshView(APIView):
    """POST /api/v1/monitoring/sessions/<session_id>/refresh/"""

    authentication_classes: list[Any] = []
    permission_classes: list[Any] = []

    def post(self, request: Request, session_id: str) -> Response:
        try:
            result = get_monitor_manager().refresh_session_weather(session_id)
        except (MonitoringDomainError, RoutingDomainError, WeatherDomainError) as exc:
            return Response(exc.to_error_payload(), status=exc.status_code)

        return Response(result, status=status.HTTP_200_OK)


class MonitoringAlertAcknowledgeView(APIView):
    """POST /api/v1/monitoring/sessions/<session_id>/alerts/<alert_id>/acknowledge/"""

    authentication_classes: list[Any] = []
    permission_classes: list[Any] = []

    def post(self, request: Request, session_id: str, alert_id: str) -> Response:
        try:
            session = get_monitor_manager().acknowledge_alert(session_id, alert_id)
        except MonitoringDomainError as exc:
            return Response(exc.to_error_payload(), status=exc.status_code)

        return Response({"session": session}, status=status.HTTP_200_OK)


class MonitoringSessionStopView(APIView):
    """POST /api/v1/monitoring/sessions/<session_id>/stop/"""

    authentication_classes: list[Any] = []
    permission_classes: list[Any] = []

    def post(self, request: Request, session_id: str) -> Response:
        try:
            session = get_monitor_manager().stop_session(session_id)
        except MonitoringDomainError as exc:
            return Response(exc.to_error_payload(), status=exc.status_code)

        return Response({"session": session}, status=status.HTTP_200_OK)
