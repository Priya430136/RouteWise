"""URL routing for location validation and route generation endpoints."""

from django.urls import path

from apps.routing.views import LocationValidateView, RouteGenerateView

urlpatterns = [
    path("locations/validate/", LocationValidateView.as_view(), name="location-validate"),
    path("routes/generate/", RouteGenerateView.as_view(), name="route-generate"),
]
