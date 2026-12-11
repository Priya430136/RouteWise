"""Reusable weather risk calculation service."""

from __future__ import annotations

from typing import Any, Sequence

from apps.risk.domain import (
    CheckpointRiskAssessment,
    CheckpointRiskInput,
    LoadRuleTrigger,
    RiskLevel,
)
from apps.risk.rules import (
    BOUNDARY_CONVENTION_NOTE,
    apply_load_weight_rules,
    classify_rain_risk,
    classify_snow_risk,
)


class WeatherRiskService:
    """
    Pure, stateless, reusable risk calculation service evaluating every checkpoint
    against Spotter wind, rain, snow, and truck load-weight rules.
    """

    boundary_convention: str = BOUNDARY_CONVENTION_NOTE

    def evaluate_checkpoint(self, data: CheckpointRiskInput) -> CheckpointRiskAssessment:
        """
        Evaluate a single checkpoint:
        1. Wind risk + load restrictions
        2. Rain risk
        3. Snow risk
        4. Overall checkpoint risk = max(wind_risk, rain_risk, snow_risk)
        5. Human-readable reason + explicit No Travel flagging
        """
        base_wind_risk: RiskLevel | None = None
        wind_risk: RiskLevel | None = None
        load_trigger: LoadRuleTrigger | None = None
        rain_risk: RiskLevel | None = None
        snow_risk: RiskLevel | None = None

        if data.wind_speed_mph is not None:
            base_wind_risk, wind_risk, load_trigger = apply_load_weight_rules(
                data.wind_speed_mph,
                data.load_weight_lbs,
            )

        if data.rain_in_hr is not None:
            rain_risk = classify_rain_risk(data.rain_in_hr)

        if data.snow_in_hr is not None:
            snow_risk = classify_snow_risk(data.snow_in_hr)

        evaluated_factors: list[tuple[str, RiskLevel]] = []
        if wind_risk is not None:
            evaluated_factors.append(("wind", wind_risk))
        if rain_risk is not None:
            evaluated_factors.append(("rain", rain_risk))
        if snow_risk is not None:
            evaluated_factors.append(("snow", snow_risk))

        if not evaluated_factors:
            return CheckpointRiskAssessment(
                risk_status="unavailable",
                base_wind_risk=None,
                wind_risk=None,
                rain_risk=None,
                snow_risk=None,
                overall_risk=None,
                risk_score=None,
                is_no_travel=False,
                load_rule_applied=None,
                primary_factors=(),
                reason="Weather forecast readings are unavailable for this checkpoint ETA.",
                no_travel_reasons=(),
            )

        overall_risk = max(level for _, level in evaluated_factors)
        primary_factors = tuple(name for name, level in evaluated_factors if level == overall_risk)
        is_no_travel = overall_risk == RiskLevel.NO_TRAVEL

        no_travel_reasons: list[str] = []
        if wind_risk == RiskLevel.NO_TRAVEL and data.wind_speed_mph is not None:
            if load_trigger is not None:
                no_travel_reasons.append(load_trigger.description)
            else:
                no_travel_reasons.append(f"Wind {data.wind_speed_mph:.1f} mph reaches No Travel threshold.")
        if rain_risk == RiskLevel.NO_TRAVEL and data.rain_in_hr is not None:
            no_travel_reasons.append(
                f"Rainfall {data.rain_in_hr:.2f} in/hr exceeds 1.00 in/hr No Travel limit."
            )
        if snow_risk == RiskLevel.NO_TRAVEL and data.snow_in_hr is not None:
            no_travel_reasons.append(
                f"Snowfall {data.snow_in_hr:.2f} in/hr exceeds 3.00 in/hr No Travel limit."
            )

        reason = self._build_reason(
            data=data,
            wind_risk=wind_risk,
            rain_risk=rain_risk,
            snow_risk=snow_risk,
            overall_risk=overall_risk,
            load_trigger=load_trigger,
            primary_factors=primary_factors,
        )

        return CheckpointRiskAssessment(
            risk_status="evaluated",
            base_wind_risk=base_wind_risk,
            wind_risk=wind_risk,
            rain_risk=rain_risk,
            snow_risk=snow_risk,
            overall_risk=overall_risk,
            risk_score=overall_risk.score,
            is_no_travel=is_no_travel,
            load_rule_applied=load_trigger,
            primary_factors=primary_factors,
            reason=reason,
            no_travel_reasons=tuple(no_travel_reasons),
        )

    def evaluate_checkpoints(
        self,
        checkpoints: Sequence[CheckpointRiskInput],
    ) -> dict[str, Any]:
        """Evaluate an ordered sequence of route checkpoints and compute risk mileage tallies."""
        assessments = [self.evaluate_checkpoint(cp) for cp in checkpoints]

        miles_by_risk: dict[str, float] = {
            RiskLevel.LOW.value: 0.0,
            RiskLevel.MODERATE.value: 0.0,
            RiskLevel.HIGH.value: 0.0,
            RiskLevel.SEVERE.value: 0.0,
            RiskLevel.NO_TRAVEL.value: 0.0,
        }
        counts_by_risk: dict[str, int] = {k: 0 for k in miles_by_risk}

        weighted_score_sum = 0.0
        weighted_miles_sum = 0.0
        simple_score_sum = 0.0
        evaluated_count = 0
        highest_risk: RiskLevel | None = None

        for cp, assessment in zip(checkpoints, assessments):
            if assessment.overall_risk is None or assessment.risk_score is None:
                continue
            evaluated_count += 1
            level_key = assessment.overall_risk.value
            counts_by_risk[level_key] += 1
            miles_by_risk[level_key] += max(0.0, cp.segment_miles)
            simple_score_sum += assessment.risk_score
            if cp.segment_miles > 0:
                weighted_score_sum += assessment.risk_score * cp.segment_miles
                weighted_miles_sum += cp.segment_miles
            if highest_risk is None or assessment.overall_risk > highest_risk:
                highest_risk = assessment.overall_risk

        average_risk_score: float | None
        if weighted_miles_sum > 0:
            average_risk_score = round(weighted_score_sum / weighted_miles_sum, 3)
        elif evaluated_count > 0:
            average_risk_score = round(simple_score_sum / evaluated_count, 3)
        else:
            average_risk_score = None

        return {
            "boundary_convention": self.boundary_convention,
            "checkpoint_count": len(assessments),
            "evaluated_count": evaluated_count,
            "has_no_travel": counts_by_risk[RiskLevel.NO_TRAVEL.value] > 0,
            "highest_risk": highest_risk.value if highest_risk else None,
            "average_risk_score": average_risk_score,
            "counts_by_risk": counts_by_risk,
            "miles_by_risk": {k: round(v, 2) for k, v in miles_by_risk.items()},
            "checkpoints": [
                {
                    "checkpoint_index": cp.checkpoint_index,
                    "mile_marker": round(cp.mile_marker, 2),
                    "segment_miles": round(cp.segment_miles, 2),
                    **assessment.to_dict(),
                }
                for cp, assessment in zip(checkpoints, assessments)
            ],
        }

    @staticmethod
    def _build_reason(
        *,
        data: CheckpointRiskInput,
        wind_risk: RiskLevel | None,
        rain_risk: RiskLevel | None,
        snow_risk: RiskLevel | None,
        overall_risk: RiskLevel,
        load_trigger: LoadRuleTrigger | None,
        primary_factors: tuple[str, ...],
    ) -> str:
        if overall_risk == RiskLevel.LOW:
            parts: list[str] = []
            if data.wind_speed_mph is not None:
                parts.append(f"Wind {data.wind_speed_mph:.1f} mph")
            if data.rain_in_hr is not None:
                parts.append(f"Rain {data.rain_in_hr:.2f} in/hr")
            if data.snow_in_hr is not None:
                parts.append(f"Snow {data.snow_in_hr:.2f} in/hr")
            return f"All conditions within Low risk thresholds ({', '.join(parts)})."

        explanations: list[str] = []
        if "wind" in primary_factors and data.wind_speed_mph is not None and wind_risk is not None:
            if load_trigger is not None:
                explanations.append(load_trigger.description)
            else:
                explanations.append(
                    f"Wind {data.wind_speed_mph:.1f} mph classified as {wind_risk.label}."
                )
        if "rain" in primary_factors and data.rain_in_hr is not None and rain_risk is not None:
            explanations.append(
                f"Rain {data.rain_in_hr:.2f} in/hr classified as {rain_risk.label}."
            )
        if "snow" in primary_factors and data.snow_in_hr is not None and snow_risk is not None:
            explanations.append(
                f"Snow {data.snow_in_hr:.2f} in/hr classified as {snow_risk.label}."
            )

        return " ".join(explanations)
