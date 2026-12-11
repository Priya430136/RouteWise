"""
Spotter Weather Risk Thresholds & Truck Load Escalation Rules.

Boundary Transition Convention (Documented):
For overlapping or discrete integer boundaries in the Spotter assignment table,
the lower bound of the next higher severity category is used as the transition
point (half-open intervals [lower, upper)) to ensure gap-free classification for
floating-point weather readings:

1. WIND (mph):
   - < 25.0 mph         -> Low
   - 25.0 to < 35.0 mph -> Moderate   (transitions to High at 35.0 mph)
   - 35.0 to < 45.0 mph -> High       (transitions to Severe at 45.0 mph)
   - 45.0 to < 55.0 mph -> Severe     (transitions to No Travel at 55.0 mph)
   - >= 55.0 mph        -> No Travel

2. RAIN (in/hr):
   - < 0.10 in/hr        -> Low
   - 0.10 to < 0.25      -> Moderate  (transitions to High at 0.25 in/hr)
   - 0.25 to < 0.50      -> High      (transitions to Severe at 0.50 in/hr)
   - 0.50 to <= 1.00     -> Severe    (upper bound 1.00 inclusive per spec)
   - > 1.00 in/hr        -> No Travel

3. SNOW (in/hr):
   - < 0.50 in/hr        -> Low
   - 0.50 to < 1.00      -> Moderate  (transitions to High at 1.00 in/hr)
   - 1.00 to < 2.00      -> High      (transitions to Severe at 2.00 in/hr)
   - 2.00 to <= 3.00     -> Severe    (upper bound 3.00 inclusive per spec)
   - > 3.00 in/hr        -> No Travel

4. LOAD RULES (applied strictly to wind):
   - Wind >= 55.0 mph (any load)                    -> No Travel
   - Wind 45.0 to < 55.0 mph AND load > 30,000 lb   -> No Travel
   - Wind 35.0 to < 45.0 mph AND load > 40,000 lb   -> Severe
"""

from __future__ import annotations

import json
import math
from pathlib import Path
from typing import Any

from apps.risk.domain import LoadRuleTrigger, RiskLevel


def _load_shared_rules() -> dict[str, Any]:
    rules_path = Path(__file__).resolve().parents[3] / "shared" / "spotter-risk-rules.json"
    if rules_path.is_file():
        with rules_path.open("r", encoding="utf-8") as fh:
            return json.load(fh)
    return {}


_RULES: dict[str, Any] = _load_shared_rules()
_WIND = _RULES.get("wind_mph", {})
_RAIN = _RULES.get("rain_in_hr", {})
_SNOW = _RULES.get("snow_in_hr", {})
_LOAD = _RULES.get("load_escalation_lbs", {})

# Wind thresholds (mph)
WIND_MODERATE_MIN_MPH = float(_WIND.get("moderate_min", 25.0))
WIND_HIGH_MIN_MPH = float(_WIND.get("high_min", 35.0))
WIND_SEVERE_MIN_MPH = float(_WIND.get("severe_min", 45.0))
WIND_NO_TRAVEL_MIN_MPH = float(_WIND.get("no_travel_min", 55.0))

# Rain thresholds (in/hr)
RAIN_MODERATE_MIN_IN_HR = float(_RAIN.get("moderate_min", 0.10))
RAIN_HIGH_MIN_IN_HR = float(_RAIN.get("high_min", 0.25))
RAIN_SEVERE_MIN_IN_HR = float(_RAIN.get("severe_min", 0.50))
RAIN_SEVERE_MAX_IN_HR = float(_RAIN.get("severe_max", 1.00))  # > 1.00 -> No Travel

# Snow thresholds (in/hr)
SNOW_MODERATE_MIN_IN_HR = float(_SNOW.get("moderate_min", 0.50))
SNOW_HIGH_MIN_IN_HR = float(_SNOW.get("high_min", 1.00))
SNOW_SEVERE_MIN_IN_HR = float(_SNOW.get("severe_min", 2.00))
SNOW_SEVERE_MAX_IN_HR = float(_SNOW.get("severe_max", 3.00))  # > 3.00 -> No Travel

# Load escalation weight thresholds (lb)
LOAD_RULE_SEVERE_WIND_THRESHOLD_LBS = float(_LOAD.get("severe_wind_over_lbs", 30_000.0))
LOAD_RULE_HIGH_WIND_THRESHOLD_LBS = float(_LOAD.get("high_wind_over_lbs", 40_000.0))

BOUNDARY_CONVENTION_NOTE = str(
    _RULES.get(
        "boundary_convention",
        "For overlapping boundaries in the Spotter threshold table, the lower bound of the "
        "next higher category is used as the transition point (e.g., 35.0 mph transitions "
        "Moderate -> High, 0.25 in/hr rain transitions Moderate -> High, 1.0 in/hr snow "
        "transitions Moderate -> High; rain > 1.00 in/hr and snow > 3.00 in/hr are No Travel).",
    )
)


def _validate_non_negative(value: float, name: str) -> float:
    if not math.isfinite(value) or value < 0.0:
        raise ValueError(f"{name} must be a finite non-negative number.")
    return value


def classify_base_wind_risk(wind_speed_mph: float) -> RiskLevel:
    """Classify wind speed (mph) prior to load-weight restrictions."""
    wind = _validate_non_negative(wind_speed_mph, "wind_speed_mph")
    if wind >= WIND_NO_TRAVEL_MIN_MPH:
        return RiskLevel.NO_TRAVEL
    if wind >= WIND_SEVERE_MIN_MPH:
        return RiskLevel.SEVERE
    if wind >= WIND_HIGH_MIN_MPH:
        return RiskLevel.HIGH
    if wind >= WIND_MODERATE_MIN_MPH:
        return RiskLevel.MODERATE
    return RiskLevel.LOW


def apply_load_weight_rules(
    wind_speed_mph: float,
    load_weight_lbs: float,
) -> tuple[RiskLevel, RiskLevel, LoadRuleTrigger | None]:
    """
    Evaluate base wind risk and apply Spotter truck load-weight rules.

    Returns:
        (base_wind_risk, effective_wind_risk, load_rule_trigger)
    """
    wind = _validate_non_negative(wind_speed_mph, "wind_speed_mph")
    load = _validate_non_negative(load_weight_lbs, "load_weight_lbs")

    base_risk = classify_base_wind_risk(wind)

    if wind >= WIND_NO_TRAVEL_MIN_MPH:
        return (
            base_risk,
            RiskLevel.NO_TRAVEL,
            LoadRuleTrigger(
                rule_id="wind_55_plus_any_load",
                escalated_from=base_risk,
                escalated_to=RiskLevel.NO_TRAVEL,
                description=(
                    f"Wind {wind:.1f} mph (>= 55 mph) triggers mandatory No Travel "
                    "restriction for any load weight."
                ),
            ),
        )

    if (
        WIND_SEVERE_MIN_MPH <= wind < WIND_NO_TRAVEL_MIN_MPH
        and load > LOAD_RULE_SEVERE_WIND_THRESHOLD_LBS
    ):
        return (
            base_risk,
            RiskLevel.NO_TRAVEL,
            LoadRuleTrigger(
                rule_id="wind_45_to_54_load_over_30000",
                escalated_from=base_risk,
                escalated_to=RiskLevel.NO_TRAVEL,
                description=(
                    f"Wind {wind:.1f} mph (45–54 mph) with {load:,.0f} lb load (> 30,000 lb) "
                    "escalates from Severe to No Travel."
                ),
            ),
        )

    if (
        WIND_HIGH_MIN_MPH <= wind < WIND_SEVERE_MIN_MPH
        and load > LOAD_RULE_HIGH_WIND_THRESHOLD_LBS
    ):
        return (
            base_risk,
            RiskLevel.SEVERE,
            LoadRuleTrigger(
                rule_id="wind_35_to_44_load_over_40000",
                escalated_from=base_risk,
                escalated_to=RiskLevel.SEVERE,
                description=(
                    f"Wind {wind:.1f} mph (35–44 mph) with {load:,.0f} lb load (> 40,000 lb) "
                    "escalates from High to Severe."
                ),
            ),
        )

    return base_risk, base_risk, None


def classify_rain_risk(rain_in_hr: float) -> RiskLevel:
    """Classify rainfall intensity in inches per hour."""
    rain = _validate_non_negative(rain_in_hr, "rain_in_hr")
    if rain > RAIN_SEVERE_MAX_IN_HR:
        return RiskLevel.NO_TRAVEL
    if rain >= RAIN_SEVERE_MIN_IN_HR:
        return RiskLevel.SEVERE
    if rain >= RAIN_HIGH_MIN_IN_HR:
        return RiskLevel.HIGH
    if rain >= RAIN_MODERATE_MIN_IN_HR:
        return RiskLevel.MODERATE
    return RiskLevel.LOW


def classify_snow_risk(snow_in_hr: float) -> RiskLevel:
    """Classify snowfall intensity in inches per hour."""
    snow = _validate_non_negative(snow_in_hr, "snow_in_hr")
    if snow > SNOW_SEVERE_MAX_IN_HR:
        return RiskLevel.NO_TRAVEL
    if snow >= SNOW_SEVERE_MIN_IN_HR:
        return RiskLevel.SEVERE
    if snow >= SNOW_HIGH_MIN_IN_HR:
        return RiskLevel.HIGH
    if snow >= SNOW_MODERATE_MIN_IN_HR:
        return RiskLevel.MODERATE
    return RiskLevel.LOW
