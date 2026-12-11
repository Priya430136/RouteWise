"""Explicit unit conversion helpers guaranteeing mph, in/hr, and °F outputs."""

from __future__ import annotations

import math

KMH_TO_MPH = 0.6213711922
MS_TO_MPH = 2.2369362921
KNOTS_TO_MPH = 1.150779448
MM_PER_INCH = 25.4
CM_PER_INCH = 2.54


def _valid_float(value: float | int | None) -> float | None:
    if value is None:
        return None
    numeric = float(value)
    if not math.isfinite(numeric):
        return None
    return numeric


def convert_wind_to_mph(value: float | int | None, unit: str) -> float | None:
    """Convert wind speed into statute miles per hour (mph)."""
    numeric = _valid_float(value)
    if numeric is None:
        return None
    normalized = unit.strip().lower()
    if normalized in {"mp/h", "mph", "mi/h"}:
        return max(0.0, numeric)
    if normalized in {"km/h", "kmh", "kph"}:
        return max(0.0, numeric * KMH_TO_MPH)
    if normalized in {"m/s", "ms"}:
        return max(0.0, numeric * MS_TO_MPH)
    if normalized in {"kn", "kt", "kts", "knots"}:
        return max(0.0, numeric * KNOTS_TO_MPH)
    return max(0.0, numeric)


def convert_precipitation_to_in_hr(value: float | int | None, unit: str) -> float | None:
    """
    Convert hourly rainfall or snowfall depth into inches per hour (in/hr).
    Explicitly handles Open-Meteo returning snowfall in cm even when
    precipitation_unit=inch is requested.
    """
    numeric = _valid_float(value)
    if numeric is None:
        return None
    normalized = unit.strip().lower()
    if "inch" in normalized or normalized in {"in", "in/h", "in/hr"}:
        return max(0.0, numeric)
    if "cm" in normalized:
        return max(0.0, numeric / CM_PER_INCH)
    if "mm" in normalized:
        return max(0.0, numeric / MM_PER_INCH)
    return max(0.0, numeric)


def convert_temperature_to_fahrenheit(value: float | int | None, unit: str) -> float | None:
    """Convert temperature into degrees Fahrenheit (°F)."""
    numeric = _valid_float(value)
    if numeric is None:
        return None
    normalized = unit.strip().lower()
    if "f" in normalized:
        return numeric
    if "c" in normalized:
        return (numeric * 9.0 / 5.0) + 32.0
    return numeric
