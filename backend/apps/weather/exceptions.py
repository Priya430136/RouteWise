"""Typed domain exceptions for checkpoint sampling and weather API failures."""

from __future__ import annotations

from typing import Any


class WeatherDomainError(Exception):
    """Base error for weather forecasting and checkpoint sampling."""

    status_code: int = 500
    code: str = "WEATHER_ERROR"

    def __init__(
        self,
        message: str,
        *,
        code: str | None = None,
        status_code: int | None = None,
        details: dict[str, Any] | None = None,
    ) -> None:
        super().__init__(message)
        self.message = message
        if code is not None:
            self.code = code
        if status_code is not None:
            self.status_code = status_code
        self.details = details

    def to_error_payload(self) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "code": self.code,
            "detail": self.message,
        }
        if self.details:
            payload["errors"] = self.details
        return payload


class InvalidTimestampError(WeatherDomainError):
    status_code = 400
    code = "INVALID_TIMESTAMP"


class InvalidRouteGeometryError(WeatherDomainError):
    status_code = 400
    code = "INVALID_ROUTE_GEOMETRY"


class WeatherProviderTimeoutError(WeatherDomainError):
    status_code = 504
    code = "WEATHER_PROVIDER_TIMEOUT"


class WeatherProviderRateLimitError(WeatherDomainError):
    status_code = 503
    code = "WEATHER_PROVIDER_RATE_LIMITED"


class WeatherProviderUnavailableError(WeatherDomainError):
    status_code = 502
    code = "WEATHER_PROVIDER_ERROR"
