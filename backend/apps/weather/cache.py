"""Spatio-temporal weather cache preventing redundant Open-Meteo API calls."""

from __future__ import annotations

from django.core.cache import cache

from apps.weather.domain import LocationForecastSeries

DEFAULT_WEATHER_CACHE_TTL_SECONDS = 900  # 15 minutes
COORDINATE_PRECISION_DECIMALS = 2  # ~1.1 km grid (finer than Open-Meteo model grid)


def build_weather_cache_key(
    latitude: float,
    longitude: float,
    start_date_iso: str,
    end_date_iso: str,
) -> str:
    lat_bucket = f"{round(latitude, COORDINATE_PRECISION_DECIMALS):.2f}"
    lng_bucket = f"{round(longitude, COORDINATE_PRECISION_DECIMALS):.2f}"
    return f"routewise:weather:v1:{lat_bucket}:{lng_bucket}:{start_date_iso}:{end_date_iso}"


class WeatherForecastCache:
    """Thin typed wrapper over Django cache for coordinate-based hourly weather series."""

    def __init__(self, ttl_seconds: int = DEFAULT_WEATHER_CACHE_TTL_SECONDS) -> None:
        self._ttl_seconds = ttl_seconds

    def get(
        self,
        latitude: float,
        longitude: float,
        start_date_iso: str,
        end_date_iso: str,
    ) -> LocationForecastSeries | None:
        if self._ttl_seconds <= 0:
            return None
        key = build_weather_cache_key(latitude, longitude, start_date_iso, end_date_iso)
        value = cache.get(key)
        return value if isinstance(value, LocationForecastSeries) else None

    def set(
        self,
        latitude: float,
        longitude: float,
        start_date_iso: str,
        end_date_iso: str,
        series: LocationForecastSeries,
    ) -> None:
        if self._ttl_seconds <= 0:
            return
        key = build_weather_cache_key(latitude, longitude, start_date_iso, end_date_iso)
        cache.set(key, series, timeout=self._ttl_seconds)
