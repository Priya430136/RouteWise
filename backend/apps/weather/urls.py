"""URL routes for checkpoint weather and route+weather enrichment endpoints."""

from django.urls import path

from apps.weather.views import CheckpointWeatherView, RouteWeatherView

urlpatterns = [
    path("weather/checkpoints/", CheckpointWeatherView.as_view(), name="weather-checkpoints"),
    path("routes/weather/", RouteWeatherView.as_view(), name="routes-weather"),
]
