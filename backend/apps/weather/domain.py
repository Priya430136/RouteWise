"""Pure domain structures for route checkpoints and ETA-aligned weather forecasts."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from typing import Any, Literal

WeatherStatus = Literal["available", "missing_data", "out_of_forecast_range"]
EtaMethod = Literal["segment_duration_interpolation", "proportional_distance_duration"]


@dataclass(frozen=True)
class RouteCheckpoint:
    """Geographic point sampled along a route geometry with its estimated arrival time."""

    checkpoint_index: int
    mile_marker: float
    segment_miles: float
    latitude: float
    longitude: float
    elapsed_seconds: float
    estimated_arrival_time: datetime
    hours_from_departure: float
    within_48h_horizon: bool
    is_origin: bool = False
    is_destination: bool = False

    def to_dict(self) -> dict[str, Any]:
        return {
            "checkpoint_index": self.checkpoint_index,
            "mile_marker": round(self.mile_marker, 2),
            "segment_miles": round(self.segment_miles, 2),
            "latitude": round(self.latitude, 6),
            "longitude": round(self.longitude, 6),
            "coordinates": [round(self.longitude, 6), round(self.latitude, 6)],
            "elapsed_seconds": round(self.elapsed_seconds, 1),
            "estimated_arrival_time": self.estimated_arrival_time.isoformat().replace("+00:00", "Z"),
            "hours_from_departure": round(self.hours_from_departure, 2),
            "within_48h_horizon": self.within_48h_horizon,
            "is_origin": self.is_origin,
            "is_destination": self.is_destination,
        }


@dataclass(frozen=True)
class HourlyWeatherPoint:
    """Normalized hourly weather observation in Spotter-compatible imperial units."""

    forecast_timestamp: str  # UTC ISO-8601
    wind_speed_mph: float | None
    rain_in_hr: float | None
    snow_in_hr: float | None
    temperature_f: float | None
    weather_code: int | None = None
    wind_gusts_mph: float | None = None

    def to_dict(self) -> dict[str, Any]:
        return {
            "forecast_timestamp": self.forecast_timestamp,
            "wind_speed_mph": round(self.wind_speed_mph, 2) if self.wind_speed_mph is not None else None,
            "wind_gusts_mph": round(self.wind_gusts_mph, 2) if self.wind_gusts_mph is not None else None,
            "rain_in_hr": round(self.rain_in_hr, 3) if self.rain_in_hr is not None else None,
            "snow_in_hr": round(self.snow_in_hr, 3) if self.snow_in_hr is not None else None,
            "temperature_f": round(self.temperature_f, 1) if self.temperature_f is not None else None,
            "weather_code": self.weather_code,
        }


@dataclass(frozen=True)
class LocationForecastSeries:
    """Hourly forecast time-series returned for a single coordinate."""

    latitude: float
    longitude: float
    hourly: tuple[HourlyWeatherPoint, ...]


@dataclass(frozen=True)
class CheckpointWeatherSample:
    """A sampled route checkpoint paired with its ETA-matched weather forecast."""

    checkpoint: RouteCheckpoint
    weather_status: WeatherStatus
    weather: HourlyWeatherPoint | None
    weather_notice: str | None = None

    def to_dict(self) -> dict[str, Any]:
        data = self.checkpoint.to_dict()
        data.update(
            {
                "weather_status": self.weather_status,
                "weather": self.weather.to_dict() if self.weather is not None else None,
                "weather_notice": self.weather_notice,
            }
        )
        return data


@dataclass(frozen=True)
class RouteWeatherProfile:
    """Checkpoint weather series for one route (risk classification deferred to Phase 4)."""

    route_id: str
    summary: str
    distance_miles: float
    duration_seconds: float
    checkpoint_interval_miles: int
    eta_estimation_method: EtaMethod
    eta_approximation_note: str
    checkpoint_count: int
    available_weather_count: int
    missing_weather_count: int
    checkpoints: tuple[CheckpointWeatherSample, ...]
    forecast_horizon_hours: int
    corridor_hourly_timestamps: tuple[str, ...]
    corridor_hourly_points: tuple[dict[str, Any], ...]

    def to_dict(self) -> dict[str, Any]:
        return {
            "route_id": self.route_id,
            "summary": self.summary,
            "distance_miles": round(self.distance_miles, 2),
            "duration_seconds": round(self.duration_seconds, 1),
            "checkpoint_interval_miles": self.checkpoint_interval_miles,
            "eta_estimation_method": self.eta_estimation_method,
            "eta_approximation_note": self.eta_approximation_note,
            "checkpoint_count": self.checkpoint_count,
            "available_weather_count": self.available_weather_count,
            "missing_weather_count": self.missing_weather_count,
            "checkpoints": [cp.to_dict() for cp in self.checkpoints],
            "forecast_horizon": {
                "hours_covered": self.forecast_horizon_hours,
                "timestamps": list(self.corridor_hourly_timestamps),
                "corridor_points": list(self.corridor_hourly_points),
            },
        }
