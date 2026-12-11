"""Checkpoint weather service combining geometry sampling, caching, ETA matching, and 48h horizon."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any, Sequence

from django.conf import settings

from apps.weather.cache import WeatherForecastCache, build_weather_cache_key
from apps.weather.domain import (
    CheckpointWeatherSample,
    HourlyWeatherPoint,
    LocationForecastSeries,
    RouteCheckpoint,
    RouteWeatherProfile,
)
from apps.weather.providers.base import WeatherProvider
from apps.weather.providers.open_meteo import DEFAULT_OPEN_METEO_URL, OpenMeteoWeatherProvider
from apps.weather.sampler import FORECAST_HORIZON_HOURS, sample_route_checkpoints

MAX_TIMESTAMP_MATCH_SECONDS = 3600.0  # Match nearest hourly forecast within +/- 1 hour


def _parse_utc_iso(timestamp_str: str) -> datetime | None:
    cleaned = timestamp_str.strip()
    if not cleaned:
        return None
    if cleaned.endswith("Z"):
        cleaned = f"{cleaned[:-1]}+00:00"
    try:
        dt = datetime.fromisoformat(cleaned)
    except ValueError:
        return None
    return dt.replace(tzinfo=timezone.utc) if dt.tzinfo is None else dt.astimezone(timezone.utc)


def match_forecast_for_eta(
    series: LocationForecastSeries,
    eta_utc: datetime,
) -> tuple[HourlyWeatherPoint | None, str, str | None]:
    """
    Associate a checkpoint's estimated arrival time (ETA) with the closest hourly
    Open-Meteo forecast point. Never silently fabricates 0 values when data is missing.
    """
    if not series.hourly:
        return (
            None,
            "missing_data",
            "Forecast provider returned no hourly observations for this checkpoint.",
        )

    best_point: HourlyWeatherPoint | None = None
    best_diff = float("inf")

    for point in series.hourly:
        parsed = _parse_utc_iso(point.forecast_timestamp)
        if parsed is None:
            continue
        diff = abs((parsed - eta_utc).total_seconds())
        if diff < best_diff:
            best_diff = diff
            best_point = point

    if best_point is None or best_diff > MAX_TIMESTAMP_MATCH_SECONDS:
        return (
            None,
            "out_of_forecast_range",
            "Checkpoint ETA falls outside the available hourly forecast window.",
        )

    if (
        best_point.wind_speed_mph is None
        and best_point.rain_in_hr is None
        and best_point.snow_in_hr is None
        and best_point.temperature_f is None
    ):
        return (
            None,
            "missing_data",
            "Forecast slot exists for checkpoint ETA, but weather readings were null.",
        )

    return best_point, "available", None


def extract_48h_slice(
    series: LocationForecastSeries,
    departure_utc: datetime,
    horizon_hours: int = 48,
) -> list[HourlyWeatherPoint]:
    """Extract hourly slices from departure hour through departure + 48 hours."""
    floor_departure = departure_utc.replace(minute=0, second=0, microsecond=0)
    end_limit = floor_departure + timedelta(hours=horizon_hours)
    sliced: list[HourlyWeatherPoint] = []
    for point in series.hourly:
        ts = _parse_utc_iso(point.forecast_timestamp)
        if ts is None:
            continue
        if floor_departure <= ts <= end_limit:
            sliced.append(point)
    return sliced[: horizon_hours + 1]


class CheckpointWeatherService:
    """
    Orchestrates route checkpoint sampling, spatio-temporal forecast caching,
    batched Open-Meteo retrieval, ETA matching, and 0-48h corridor forecast extraction.
    """

    def __init__(
        self,
        *,
        weather_provider: WeatherProvider | None = None,
        forecast_cache: WeatherForecastCache | None = None,
    ) -> None:
        rw_config: dict[str, Any] = getattr(settings, "ROUTEWISE_CONFIG", {})
        self._provider = weather_provider or OpenMeteoWeatherProvider(
            base_url=str(rw_config.get("OPEN_METEO_BASE_URL", DEFAULT_OPEN_METEO_URL)),
        )
        self._cache = forecast_cache or WeatherForecastCache()

    def build_route_weather_profile(
        self,
        *,
        route_id: str,
        summary: str,
        coordinates: Sequence[Sequence[float]],
        distance_miles: float,
        duration_seconds: float,
        departure_time: datetime,
        checkpoint_interval_miles: int,
        segment_durations: Sequence[float] | None = None,
    ) -> RouteWeatherProfile:
        departure_utc = (
            departure_time.replace(tzinfo=timezone.utc)
            if departure_time.tzinfo is None
            else departure_time.astimezone(timezone.utc)
        )

        checkpoints, eta_method, eta_note, geom_miles = sample_route_checkpoints(
            coordinates=coordinates,
            duration_seconds=duration_seconds,
            departure_time=departure_utc,
            interval_miles=checkpoint_interval_miles,
            segment_durations=segment_durations,
        )

        # Ensure date range covers both the 0-48h horizon and the final checkpoint ETA
        horizon_end = departure_utc + timedelta(hours=int(FORECAST_HORIZON_HOURS) + 2)
        max_eta = max((cp.estimated_arrival_time for cp in checkpoints), default=departure_utc)
        forecast_end = max(horizon_end, max_eta + timedelta(hours=2))

        start_date = departure_utc.date()
        end_date = forecast_end.date()
        start_date_iso = start_date.isoformat()
        end_date_iso = end_date.isoformat()

        series_by_index = self._fetch_series_with_cache(
            checkpoints=checkpoints,
            start_date=start_date,
            end_date=end_date,
            start_date_iso=start_date_iso,
            end_date_iso=end_date_iso,
        )

        samples: list[CheckpointWeatherSample] = []
        available_count = 0
        missing_count = 0
        corridor_timestamps: tuple[str, ...] = ()
        corridor_points: list[dict[str, Any]] = []

        for idx, cp in enumerate(checkpoints):
            series = series_by_index[idx]
            matched, w_status, w_notice = match_forecast_for_eta(series, cp.estimated_arrival_time)
            if w_status == "available":
                available_count += 1
            else:
                missing_count += 1

            samples.append(
                CheckpointWeatherSample(
                    checkpoint=cp,
                    weather_status=w_status,  # type: ignore[arg-type]
                    weather=matched,
                    weather_notice=w_notice,
                )
            )

            hourly_48 = extract_48h_slice(series, departure_utc, horizon_hours=48)
            if not corridor_timestamps and hourly_48:
                corridor_timestamps = tuple(p.forecast_timestamp for p in hourly_48)

            corridor_points.append(
                {
                    "checkpoint_index": cp.checkpoint_index,
                    "mile_marker": round(cp.mile_marker, 2),
                    "latitude": round(cp.latitude, 6),
                    "longitude": round(cp.longitude, 6),
                    "hourly": [
                        {
                            "wind_speed_mph": round(p.wind_speed_mph, 2) if p.wind_speed_mph is not None else None,
                            "wind_gusts_mph": round(p.wind_gusts_mph, 2) if p.wind_gusts_mph is not None else None,
                            "rain_in_hr": round(p.rain_in_hr, 3) if p.rain_in_hr is not None else None,
                            "snow_in_hr": round(p.snow_in_hr, 3) if p.snow_in_hr is not None else None,
                            "temperature_f": round(p.temperature_f, 1) if p.temperature_f is not None else None,
                        }
                        for p in hourly_48
                    ],
                }
            )

        effective_distance = distance_miles if distance_miles > 0 else geom_miles
        return RouteWeatherProfile(
            route_id=route_id,
            summary=summary,
            distance_miles=effective_distance,
            duration_seconds=duration_seconds,
            checkpoint_interval_miles=checkpoint_interval_miles,
            eta_estimation_method=eta_method,
            eta_approximation_note=eta_note,
            checkpoint_count=len(samples),
            available_weather_count=available_count,
            missing_weather_count=missing_count,
            checkpoints=tuple(samples),
            forecast_horizon_hours=48,
            corridor_hourly_timestamps=corridor_timestamps,
            corridor_hourly_points=tuple(corridor_points),
        )

    def _fetch_series_with_cache(
        self,
        *,
        checkpoints: Sequence[RouteCheckpoint],
        start_date: Any,
        end_date: Any,
        start_date_iso: str,
        end_date_iso: str,
    ) -> list[LocationForecastSeries]:
        resolved: list[LocationForecastSeries | None] = [None] * len(checkpoints)
        missing_by_key: dict[str, tuple[tuple[float, float], list[int]]] = {}

        for idx, cp in enumerate(checkpoints):
            cached = self._cache.get(cp.latitude, cp.longitude, start_date_iso, end_date_iso)
            if cached is not None:
                resolved[idx] = cached
                continue

            key = build_weather_cache_key(cp.latitude, cp.longitude, start_date_iso, end_date_iso)
            if key not in missing_by_key:
                missing_by_key[key] = ((cp.latitude, cp.longitude), [idx])
            else:
                missing_by_key[key][1].append(idx)

        if missing_by_key:
            unique_coords = [entry[0] for entry in missing_by_key.values()]
            fetched_list = self._provider.fetch_hourly_forecasts(
                unique_coords,
                start_date=start_date,
                end_date=end_date,
            )
            for (coord, indices), series in zip(missing_by_key.values(), fetched_list):
                self._cache.set(coord[0], coord[1], start_date_iso, end_date_iso, series)
                for idx in indices:
                    resolved[idx] = series

        return [
            item
            if item is not None
            else LocationForecastSeries(latitude=checkpoints[i].latitude, longitude=checkpoints[i].longitude, hourly=())
            for i, item in enumerate(resolved)
        ]
