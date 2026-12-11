"""
Domain models and strict ordinal hierarchy for RouteWise weather risk evaluation.

Risk Hierarchy:
    LOW (1) < MODERATE (2) < HIGH (3) < SEVERE (4) < NO_TRAVEL (5)
"""

from __future__ import annotations

from dataclasses import dataclass
from enum import Enum
from typing import Any, Literal


class RiskLevel(str, Enum):
    """Consistent 5-tier risk hierarchy."""

    LOW = "low"
    MODERATE = "moderate"
    HIGH = "high"
    SEVERE = "severe"
    NO_TRAVEL = "no_travel"

    @property
    def score(self) -> int:
        return _RISK_SCORES[self]

    @property
    def label(self) -> str:
        return _RISK_LABELS[self]

    def __lt__(self, other: object) -> bool:
        if not isinstance(other, RiskLevel):
            return NotImplemented
        return self.score < other.score

    def __le__(self, other: object) -> bool:
        if not isinstance(other, RiskLevel):
            return NotImplemented
        return self.score <= other.score

    def __gt__(self, other: object) -> bool:
        if not isinstance(other, RiskLevel):
            return NotImplemented
        return self.score > other.score

    def __ge__(self, other: object) -> bool:
        if not isinstance(other, RiskLevel):
            return NotImplemented
        return self.score >= other.score


_RISK_SCORES: dict[RiskLevel, int] = {
    RiskLevel.LOW: 1,
    RiskLevel.MODERATE: 2,
    RiskLevel.HIGH: 3,
    RiskLevel.SEVERE: 4,
    RiskLevel.NO_TRAVEL: 5,
}

_RISK_LABELS: dict[RiskLevel, str] = {
    RiskLevel.LOW: "Low",
    RiskLevel.MODERATE: "Moderate",
    RiskLevel.HIGH: "High",
    RiskLevel.SEVERE: "Severe",
    RiskLevel.NO_TRAVEL: "No Travel",
}


@dataclass(frozen=True)
class LoadRuleTrigger:
    """Details when a truck load weight restriction applies to wind conditions."""

    rule_id: str
    escalated_from: RiskLevel
    escalated_to: RiskLevel
    description: str

    def to_dict(self) -> dict[str, Any]:
        return {
            "rule_id": self.rule_id,
            "escalated_from": self.escalated_from.value,
            "escalated_to": self.escalated_to.value,
            "description": self.description,
        }


@dataclass(frozen=True)
class CheckpointRiskInput:
    """Weather metrics and load weight needed to classify a single checkpoint."""

    wind_speed_mph: float | None
    rain_in_hr: float | None
    snow_in_hr: float | None
    load_weight_lbs: float
    checkpoint_index: int = 0
    mile_marker: float = 0.0
    segment_miles: float = 0.0


@dataclass(frozen=True)
class CheckpointRiskAssessment:
    """Complete risk breakdown, applied load rule, human reason, and No Travel flag."""

    risk_status: Literal["evaluated", "unavailable"]
    base_wind_risk: RiskLevel | None
    wind_risk: RiskLevel | None
    rain_risk: RiskLevel | None
    snow_risk: RiskLevel | None
    overall_risk: RiskLevel | None
    risk_score: int | None
    is_no_travel: bool
    load_rule_applied: LoadRuleTrigger | None
    primary_factors: tuple[str, ...]
    reason: str
    no_travel_reasons: tuple[str, ...]

    def to_dict(self) -> dict[str, Any]:
        return {
            "risk_status": self.risk_status,
            "base_wind_risk": self.base_wind_risk.value if self.base_wind_risk else None,
            "wind_risk": self.wind_risk.value if self.wind_risk else None,
            "rain_risk": self.rain_risk.value if self.rain_risk else None,
            "snow_risk": self.snow_risk.value if self.snow_risk else None,
            "overall_risk": self.overall_risk.value if self.overall_risk else None,
            "overall_risk_label": self.overall_risk.label if self.overall_risk else "Unavailable",
            "risk_score": self.risk_score,
            "is_no_travel": self.is_no_travel,
            "load_rule_applied": self.load_rule_applied.to_dict() if self.load_rule_applied else None,
            "primary_factors": list(self.primary_factors),
            "reason": self.reason,
            "no_travel_reasons": list(self.no_travel_reasons),
        }
