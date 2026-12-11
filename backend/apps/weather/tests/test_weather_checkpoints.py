"""Unit & API tests for Phase 3 checkpoint spacing, coordinate interpolation, ETA, units, and caching."""

from __future__ import annotations

from datetime import date, datetime, timedelta, timezone
from typing import Sequence

import pytest

from apps.weather.cache import WeatherForecastCache
from apps.weather.domain import HourlyWeatherPoint, LocationForecastSeries
from apps.weather.providers.base import WeatherProvider
from apps.weather.sampler import haversine_miles, sample_route_checkpoints
from apps.weather.services.weather_service import CheckpointWeatherService, match_forecast_for_eta
from apps.weather.units import (
    convert_precipitation_to_in_hr,
    convert_temperature_to_fahrenheit,
    convert_wind_to_mph,
)


def _eastbound_equator_route(total_miles: float, segments: int = 10) -> list[list[float]]:
    """Generate a straight eastbound polyline along latitude 0° of exact geodesic length."""
    miles_per_deg = haversine_miles(0.0, 0.0, 0.0, 1.0)
    total_deg = total_miles / miles_per_deg
    return [[(total_deg * i) / segments, 0.0] for i in range(segments + 1)]


@pytest.mark.parametrize("interval,expected_count", [(10, 11), (25, 5), (50, 3)])
def test_checkpoint_spacing_for_10_25_50_miles(interval: int, expected_count: int) -> None:
    coords = _eastbound_equator_route(100.0, segments=20)
    departure = datetime(2026, 12, 12, 8, 0, tzinfo=timezone.utc)

    checkpoints, method, _, total_miles = sample_route_checkpoints(
        coordinates=coords,
        duration_seconds=7200.0,  # 2 hours (50 mph average)
        departure_time=departure,
        interval_miles=interval,
    )

    assert method == "proportional_distance_duration"
    assert total_miles == pytest.approx(100.0, abs=0.05)
    assert len(checkpoints) == expected_count
    assert checkpoints[0].is_origin is True
    assert checkpoints[0].mile_marker == pytest.approx(0.0, abs=0.01)
    assert checkpoints[-1].is_destination is True
    assert checkpoints[-1].mile_marker == pytest.approx(100.0, abs=0.05)

    # Sum of Voronoi segment miles equals total route miles
    assert sum(cp.segment_miles for cp in checkpoints) == pytest.approx(total_miles, abs=0.05)


def test_coordinate_interpolation_and_eta_progression() -> None:
    coords = _eastbound_equator_route(100.0, segments=4)
    departure = datetime(2026, 12, 12, 8, 0, tzinfo=timezone.utc)

    checkpoints, _, _, _ = sample_route_checkpoints(
        coordinates=coords,
        duration_seconds=7200.0,  # 2 hours -> 30 minutes per 25 miles
        departure_time=departure,
        interval_miles=25,
    )

    expected_minutes = [0, 30, 60, 90, 120]
    for cp, mins in zip(checkpoints, expected_minutes):
        expected_eta = departure + timedelta(minutes=mins)
        assert abs((cp.estimated_arrival_time - expected_eta).total_seconds()) < 10.0

    # Midpoint at mile 50 should lie halfway between origin and destination longitude
    mid = checkpoints[2]
    assert mid.longitude == pytest.approx(coords[-1][0] / 2.0, abs=1e-4)
    assert mid.latitude == pytest.approx(0.0, abs=1e-6)


def test_segment_duration_eta_preserves_variable_highway_speeds() -> None:
    # Two equal 50-mile segments, first takes 1h (50 mph), second takes 2h (25 mph)
    coords = _eastbound_equator_route(100.0, segments=2)
    departure = datetime(2026, 12, 12, 8, 0, tzinfo=timezone.utc)

    checkpoints, method, _, _ = sample_route_checkpoints(
        coordinates=coords,
        duration_seconds=10800.0,  # 3 hours total
        departure_time=departure,
        interval_miles=50,
        segment_durations=[3600.0, 7200.0],
    )

    assert method == "segment_duration_interpolation"
    assert checkpoints[0].estimated_arrival_time == departure
    assert checkpoints[1].estimated_arrival_time == departure + timedelta(hours=1)
    assert checkpoints[2].estimated_arrival_time == departure + timedelta(hours=3)


def test_unit_conversions_match_spotter_imperial_thresholds() -> None:
    assert convert_wind_to_mph(100.0, "km/h") == pytest.approx(62.137, abs=0.01)
    assert convert_wind_to_mph(10.0, "m/s") == pytest.approx(22.369, abs=0.01)
    assert convert_wind_to_mph(35.0, "mp/h") == pytest.approx(35.0, abs=0.001)

    assert convert_precipitation_to_in_hr(25.4, "mm") == pytest.approx(1.0, abs=0.001)
    assert convert_precipitation_to_in_hr(5.08, "cm") == pytest.approx(2.0, abs=0.001)
    assert convert_precipitation_to_in_hr(0.75, "inch") == pytest.approx(0.75, abs=0.001)

    assert convert_temperature_to_fahrenheit(0.0, "°C") == pytest.approx(32.0, abs=0.01)
    assert convert_temperature_to_fahrenheit(68.0, "°F") == pytest.approx(68.0, abs=0.01)


def test_weather_matches_checkpoint_eta_not_departure_time() -> None:
    departure = datetime(2026, 12, 12, 8, 0, tzinfo=timezone.utc)
    hourly = tuple(
        HourlyWeatherPoint(
            forecast_timestamp=(departure + timedelta(hours=h)).isoformat().replace("+00:00", "Z"),
            wind_speed_mph=10.0 + h * 5.0,  # Distinct wind per hour: 10, 15, 20, 25...
            rain_in_hr=0.0,
            snow_in_hr=0.0,
            temperature_f=40.0 + h,
        )
        for h in range(49)
    )
    series = LocationForecastSeries(latitude=0.0, longitude=0.0, hourly=hourly)

    # Checkpoint arriving 3 hours after departure must receive hour-3 forecast (25 mph), NOT hour-0 (10 mph)
    matched, status_str, _ = match_forecast_for_eta(series, departure + timedelta(hours=3))
    assert status_str == "available"
    assert matched is not None
    assert matched.wind_speed_mph == pytest.approx(25.0)
    assert matched.forecast_timestamp == "2026-12-12T11:00:00Z"


def test_weather_service_caches_repeated_coordinates() -> None:
    class CountingWeatherProvider(WeatherProvider):
        provider_name = "open-meteo"

        def __init__(self) -> None:
            self.calls = 0

        def fetch_hourly_forecasts(
            self,
            coordinates: Sequence[tuple[float, float]],
            *,
            start_date: date,
            end_date: date,
        ) -> list[LocationForecastSeries]:
            self.calls += 1
            base = datetime(2026, 12, 12, 8, 0, tzinfo=timezone.utc)
            hourly = tuple(
                HourlyWeatherPoint(
                    forecast_timestamp=(base + timedelta(hours=h)).isoformat().replace("+00:00", "Z"),
                    wind_speed_mph=18.0 + h,
                    rain_in_hr=0.05,
                    snow_in_hr=0.0,
                    temperature_f=45.0,
                )
                for h in range(49)
            )
            return [LocationForecastSeries(latitude=lat, longitude=lng, hourly=hourly) for lat, lng in coordinates]

    class InMemoryCache(WeatherForecastCache):
        def __init__(self) -> None:
            super().__init__(ttl_seconds=900)
            self._store: dict[str, LocationForecastSeries] = {}

        def get(self, latitude: float, longitude: float, start_date_iso: str, end_date_iso: str):
            return self._store.get(f"{latitude:.2f}:{longitude:.2f}:{start_date_iso}:{end_date_iso}")

        def set(self, latitude: float, longitude: float, start_date_iso: str, end_date_iso: str, series):
            self._store[f"{latitude:.2f}:{longitude:.2f}:{start_date_iso}:{end_date_iso}"] = series

    provider = CountingWeatherProvider()
    service = CheckpointWeatherService(weather_provider=provider, forecast_cache=InMemoryCache())
    coords = _eastbound_equator_route(50.0, segments=4)
    departure = datetime(2026, 12, 12, 8, 0, tzinfo=timezone.utc)

    first = service.build_route_weather_profile(
        route_id="route-1",
        summary="I-80 W",
        coordinates=coords,
        distance_miles=50.0,
        duration_seconds=3600.0,
        departure_time=departure,
        checkpoint_interval_miles=25,
    )
    second = service.build_route_weather_profile(
        route_id="route-1",
        summary="I-80 W",
        coordinates=coords,
        distance_miles=50.0,
        duration_seconds=3600.0,
        departure_time=departure,
        checkpoint_interval_miles=25,
    )

    assert provider.calls == 1
    assert first.checkpoint_count == 3
    assert second.checkpoint_count == 3
    assert len(first.corridor_hourly_timestamps) == 49  # 0..48h inclusive
