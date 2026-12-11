"""URL routes for risk evaluation and end-to-end weather-aware route analysis."""

from django.urls import path

from apps.risk.views import (
    RiskEvaluateView,
    RouteAnalyzeView,
    TripHistoryDetailView,
    TripHistoryListView,
)

urlpatterns = [
    path("risk/evaluate/", RiskEvaluateView.as_view(), name="risk-evaluate"),
    path("routes/analyze/", RouteAnalyzeView.as_view(), name="routes-analyze"),
    path("trips/", TripHistoryListView.as_view(), name="trips-list"),
    path("trips/<uuid:trip_id>/", TripHistoryDetailView.as_view(), name="trips-detail"),
]
