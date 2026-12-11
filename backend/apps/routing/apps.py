"""Django AppConfig for weather-aware truck routing."""

from django.apps import AppConfig


class RoutingConfig(AppConfig):
    default_auto_field = "django.db.models.BigAutoField"
    name = "apps.routing"
    verbose_name = "Weather-Aware Routing"
