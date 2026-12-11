"""Django Admin registration for persisted RouteWise trip analyses."""

from django.contrib import admin

from apps.risk.models import AnalyzedTrip


@admin.register(AnalyzedTrip)
class AnalyzedTripAdmin(admin.ModelAdmin):
    list_display = (
        "origin_short_name",
        "destination_short_name",
        "departure_time",
        "load_weight_lbs",
        "recommended_route_summary",
        "all_routes_unsafe",
        "created_at",
    )
    list_filter = ("all_routes_unsafe", "routing_provider", "checkpoint_interval_miles")
    search_fields = ("origin_label", "destination_label", "recommended_route_summary")
    readonly_fields = ("id", "created_at")
