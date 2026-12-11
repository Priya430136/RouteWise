"""Open-Meteo Forecast API provider with multi-coordinate batching and unit normalization."""

from __future__ import annotations

from datetime import date
from typing import Any, Sequence

import httpx

from apps.weather.domain import HourlyWeatherPoint, LocationForecastSeries
from apps.weather.exceptions import (
    WeatherProviderRateLimitError,
    WeatherProviderTimeoutError,
    WeatherProviderUnavailableError,
)
from apps.weather.providers.base import WeatherProvider
from apps.weather.units import (
    convert_precipitation_to_in_hr,
    convert_temperature_to_fahrenheit,
    convert_wind_to_mph,
)

DEFAULT_OPEN_METEO_URL = "https://api.open-meteo.com/v1/forecast"
MAX_COORDS_PER_BATCH = 40


class OpenMeteoWeatherProvider(WeatherProvider):
    """
    Calls Open-Meteo's batched multi-coordinate hourly forecast endpoint and normalizes
    every value into mph, in/hr, and °F by inspecting `hourly_units`.
    """

    provider_name = "open-meteo"

    def __init__(
        self,
        *,
        base_url: str = DEFAULT_OPEN_METEO_URL,
        timeout_seconds: float = 12.0,
        batch_size: int = MAX_COORDS_PER_BATCH,
        client: httpx.Client | None = None,
    ) -> None:
        self._base_url = base_url.strip() or DEFAULT_OPEN_METEO_URL
        self._timeout_seconds = timeout_seconds
        self._batch_size = max(1, min(batch_size, 50))
        self._client = client

    def fetch_hourly_forecasts(
        self,
        coordinates: Sequence[tuple[float, float]],
        *,
        start_date: date,
        end_date: date,
    ) -> list[LocationForecastSeries]:
        if not coordinates:
            return []

        results: list[LocationForecastSeries] = []
        for offset in range(0, len(coordinates), self._batch_size):
            chunk = coordinates[offset : offset + self._batch_size]
            chunk_results = self._fetch_batch(chunk, start_date=start_date, end_date=end_date)
            results.extend(chunk_results)
        return results

    def _fetch_batch(
        self,
        coords: Sequence[tuple[float, float]],
        *,
        start_date: date,
        end_date: date,
    ) -> list[LocationForecastSeries]:
        params = {
            "latitude": ",".join(f"{lat:.5f}" for lat, _ in coords),
            "longitude": ",".join(f"{lng:.5f}" for _, lng in coords),
            "hourly": "temperature_2m,rain,snowfall,wind_speed_10m,wind_gusts_10m,weather_code",
            "wind_speed_unit": "mph",
            "temperature_unit": "fahrenheit",
            "precipitation_unit": "inch",
            "timezone": "UTC",
            "start_date": start_date.isoformat(),
            "end_date": end_date.isoformat(),
        }

        try:
            if self._client is not None:
                response = self._client.get(self._base_url, params=params, timeout=self._timeout_seconds)
            else:
                with httpx.Client(timeout=self._timeout_seconds) as client:
                    response = client.get(self._base_url, params=params)
        except httpx.TimeoutException as exc:
            raise WeatherProviderTimeoutError(
                "Open-Meteo weather forecast request timed out."
            ) from exc
        except httpx.HTTPError as exc:
            raise WeatherProviderUnavailableError(
                "Unable to communicate with the Open-Meteo weather service."
            ) from exc

        if response.status_code == 429:
            raise WeatherProviderRateLimitError(
                "Open-Meteo forecast rate limit reached. Please retry shortly."
            )
        if response.status_code >= 400:
            raise WeatherProviderUnavailableError(
                f"Open-Meteo returned an error (HTTP {response.status_code})."
            )

        try:
            payload = response.json()
        except ValueError as exc:
            raise WeatherProviderUnavailableError(
                "Open-Meteo returned malformed JSON."
            ) from exc

        # Open-Meteo returns a dict for 1 coordinate and a list of dicts for >1 coordinates
        raw_items: list[Any]
        if isinstance(payload, list):
            raw_items = payload
        elif isinstance(payload, dict):
            if payload.get("error"):
                raise WeatherProviderUnavailableError(
                    str(payload.get("reason") or "Open-Meteo returned a forecast error.")
                )
            raw_items = [payload]
        else:
            raise WeatherProviderUnavailableError("Unexpected response format from Open-Meteo.")

        series_list: list[LocationForecastSeries] = []
        for idx, (req_lat, req_lng) in enumerate(coords):
            item = raw_items[idx] if idx < len(raw_items) and isinstance(raw_items[idx], dict) else {}
            series_list.append(self._parse_location_payload(item, req_lat, req_lng))
        return series_list

    @staticmethod
    def _parse_location_payload(
        payload: dict[str, Any],
        fallback_lat: float,
        fallback_lng: float,
    ) -> LocationForecastSeries:
        hourly = payload.get("hourly")
        units = payload.get("hourly_units")
        if not isinstance(hourly, dict):
            return LocationForecastSeries(latitude=fallback_lat, longitude=fallback_lng, hourly=())

        units_dict = units if isinstance(units, dict) else {}
        wind_unit = str(units_dict.get("wind_speed_10m", "mp/h"))
        gust_unit = str(units_dict.get("wind_gusts_10m", wind_unit))
        rain_unit = str(units_dict.get("rain", "inch"))
        snow_unit = str(units_dict.get("snowfall", "cm"))
        temp_unit = str(units_dict.get("temperature_2m", "°F"))

        times = hourly.get("time") or []
        winds = hourly.get("wind_speed_10m") or []
        gusts = hourly.get("wind_gusts_10m") or []
        rains = hourly.get("rain") or []
        snows = hourly.get("snowfall") or []
        temps = hourly.get("temperature_2m") or []
        codes = hourly.get("weather_code") or []

        points: list[HourlyWeatherPoint] = []
        for i, raw_time in enumerate(times):
            if not isinstance(raw_time, str) or not raw_time.strip():
                continue
            iso_utc = raw_time if raw_time.endswith("Z") else f"{raw_time}:00Z" if len(raw_time) == 16 else f"{raw_time}Z"
            raw_wind = winds[i] if i < len(winds) else None
            raw_gust = gusts[i] if i < len(gusts) else None
            raw_rain = rains[i] if i < len(rains) else None
            raw_snow = snows[i] if i < len(snows) else None
            raw_temp = temps[i] if i < len(temps) else None
            raw_code = codes[i] if i < len(codes) else None

            code_int = int(raw_code) if isinstance(raw_code, (int, float)) else None
            points.append(
                HourlyWeatherPoint(
                    forecast_timestamp=iso_utc,
                    wind_speed_mph=convert_wind_to_mph(raw_wind, wind_unit),
                    wind_gusts_mph=convert_wind_to_mph(raw_gust, gust_unit),
                    rain_in_hr=convert_precipitation_to_in_hr(raw_rain, rain_unit),
                    snow_in_hr=convert_precipitation_to_in_hr(raw_snow, snow_unit),
                    temperature_f=convert_temperature_to_fahrenheit(raw_temp, temp_unit),
                    weather_code=code_int,
                )
            )

        lat = float(payload.get("latitude", fallback_lat))
        lng = float(payload.get("longitude", fallback_lng))
        return LocationForecastSeries(latitude=lat, longitude=lng, hourly=tuple(points))
