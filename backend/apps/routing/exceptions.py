"""Typed domain exceptions mapped to consistent HTTP API error responses."""

from __future__ import annotations

from typing import Any


class RoutingDomainError(Exception):
    """Base exception for geocoding and routing failures."""

    status_code: int = 500
    code: str = "ROUTING_ERROR"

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


class MissingProviderTokenError(RoutingDomainError):
    status_code = 503
    code = "MISSING_PROVIDER_TOKEN"


class InvalidLocationError(RoutingDomainError):
    status_code = 400
    code = "INVALID_LOCATION"


class LocationNotFoundError(RoutingDomainError):
    status_code = 404
    code = "LOCATION_NOT_FOUND"


class NoRouteFoundError(RoutingDomainError):
    status_code = 404
    code = "NO_ROUTE_FOUND"


class ProviderTimeoutError(RoutingDomainError):
    status_code = 504
    code = "PROVIDER_TIMEOUT"


class ProviderUnavailableError(RoutingDomainError):
    status_code = 502
    code = "PROVIDER_ERROR"
