"""Root URL configuration for RouteWise Django backend."""

from django.contrib import admin
from django.urls import include, path

urlpatterns = [
    path("admin/", admin.site.urls),
    path("api/v1/health/", include("apps.health.urls")),
    path("api/v1/", include("apps.routing.urls")),
    path("api/v1/", include("apps.weather.urls")),
    path("api/v1/", include("apps.risk.urls")),
    path("api/v1/", include("apps.monitoring.urls")),
]
