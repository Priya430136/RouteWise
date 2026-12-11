"""Django AppConfig for checkpoint weather forecasting."""

from django.apps import AppConfig


class WeatherConfig(AppConfig):
    default_auto_field = "django.db.models.BigAutoField"
    name = "apps.weather"
    verbose_name = "Checkpoint Weather Forecasting"
