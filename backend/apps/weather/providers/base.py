"""Abstract WeatherProvider interface decoupling Open-Meteo from business logic."""

from __future__ import annotations

from abc import ABC, abstractmethod
from datetime import date
from typing import Sequence

from apps.weather.domain import LocationForecastSeries


class WeatherProvider(ABC):
    """Contract for retrieving hourly weather forecasts for one or more coordinates."""

    provider_name: str

    @abstractmethod
    def fetch_hourly_forecasts(
        self,
        coordinates: Sequence[tuple[float, float]],  # (latitude, longitude) pairs
        *,
        start_date: date,
        end_date: date,
    ) -> list[LocationForecastSeries]:
        """Return an ordered list of LocationForecastSeries matching `coordinates`."""
