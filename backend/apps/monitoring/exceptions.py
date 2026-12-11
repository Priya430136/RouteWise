"""Typed domain exceptions for real-time trip monitoring."""

from __future__ import annotations

from typing import Any


class MonitoringDomainError(Exception):
    """Base exception for live trip monitoring errors."""

    status_code: int = 400
    code: str = "MONITORING_ERROR"

    def __init__(
        self,
        message: str,
        *,
        code: str | None = None,
        status_code: int | None = None,
        details: dict[str, list[str]] | None = None,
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


class MonitoringValidationError(MonitoringDomainError):
    status_code = 400
    code = "VALIDATION_ERROR"


class MonitoringNotFoundError(MonitoringDomainError):
    status_code = 404
    code = "SESSION_NOT_FOUND"
