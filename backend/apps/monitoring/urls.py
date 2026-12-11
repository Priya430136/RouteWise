"""URL routing for real-time trip monitoring endpoints."""

from django.urls import path

from apps.monitoring.views import (
    MonitoringAlertAcknowledgeView,
    MonitoringSessionDetailView,
    MonitoringSessionListCreateView,
    MonitoringSessionStopView,
    MonitoringTelemetryUpdateView,
    MonitoringWeatherRefreshView,
)

urlpatterns = [
    path(
        "monitoring/sessions/",
        MonitoringSessionListCreateView.as_view(),
        name="monitoring-sessions",
    ),
    path(
        "monitoring/sessions/<str:session_id>/",
        MonitoringSessionDetailView.as_view(),
        name="monitoring-session-detail",
    ),
    path(
        "monitoring/sessions/<str:session_id>/telemetry/",
        MonitoringTelemetryUpdateView.as_view(),
        name="monitoring-session-telemetry",
    ),
    path(
        "monitoring/sessions/<str:session_id>/refresh/",
        MonitoringWeatherRefreshView.as_view(),
        name="monitoring-session-refresh",
    ),
    path(
        "monitoring/sessions/<str:session_id>/alerts/<str:alert_id>/acknowledge/",
        MonitoringAlertAcknowledgeView.as_view(),
        name="monitoring-alert-acknowledge",
    ),
    path(
        "monitoring/sessions/<str:session_id>/stop/",
        MonitoringSessionStopView.as_view(),
        name="monitoring-session-stop",
    ),
]
