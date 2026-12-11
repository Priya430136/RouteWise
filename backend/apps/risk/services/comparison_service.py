"""
Standalone Route Comparison & Recommendation Engine (independent of Django views).

Deterministic lexicographic ranking priority (Spotter specification):
0. Safety gate: No `No Travel` checkpoints/miles (`has_no_travel == False` strictly preferred;
   when all routes contain No Travel conditions, fewest No Travel miles is ranked first for
   visibility while flagging `all_routes_unsafe = True` and recommending NO route).
1. Fewest Severe-risk miles (weighted by checkpoint segment distance)
2. Fewest High-risk miles (weighted by checkpoint segment distance)
3. Lowest distance-weighted average risk score
4. Shortest travel time (duration_seconds)
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Literal, Sequence

from apps.risk.domain import CheckpointRiskAssessment, RiskLevel

SafetyStatus = Literal["safe", "moderate_caution", "high_caution", "unsafe_no_travel"]


@dataclass(frozen=True)
class EvaluatedCheckpointSegment:
    """One route checkpoint segment with its represented corridor miles and evaluated risk."""

    checkpoint_index: int
    mile_marker: float
    segment_miles: float
    assessment: CheckpointRiskAssessment


@dataclass(frozen=True)
class RouteComparisonInput:
    """Pure input for comparing a single route—zero HTTP or Django view coupling."""

    route_id: str
    summary: str
    total_distance_miles: float
    duration_seconds: float
    checkpoints: tuple[EvaluatedCheckpointSegment, ...]


@dataclass(frozen=True)
class RouteDeltaVsRecommended:
    """Structured quantitative comparison between a route and the recommended/baseline route."""

    baseline_route_id: str
    is_baseline: bool
    no_travel_miles_delta: float
    severe_miles_delta: float
    high_miles_delta: float
    average_risk_delta: float | None
    duration_seconds_delta: float
    duration_minutes_delta: float
    distance_miles_delta: float
    risky_checkpoints_delta: int
    summary: str

    def to_dict(self) -> dict[str, Any]:
        return {
            "baseline_route_id": self.baseline_route_id,
            "is_baseline": self.is_baseline,
            "no_travel_miles_delta": round(self.no_travel_miles_delta, 2),
            "severe_miles_delta": round(self.severe_miles_delta, 2),
            "high_miles_delta": round(self.high_miles_delta, 2),
            "average_risk_delta": (
                round(self.average_risk_delta, 3) if self.average_risk_delta is not None else None
            ),
            "duration_seconds_delta": round(self.duration_seconds_delta, 1),
            "duration_minutes_delta": round(self.duration_minutes_delta, 1),
            "distance_miles_delta": round(self.distance_miles_delta, 2),
            "risky_checkpoints_delta": self.risky_checkpoints_delta,
            "summary": self.summary,
        }


@dataclass(frozen=True)
class RouteComparisonMetrics:
    """Complete risk-mileage, safety status, rank, and delta summary for one route."""

    route_id: str
    summary: str
    rank: int
    is_recommended: bool
    is_safe_to_travel: bool
    safety_status: SafetyStatus
    total_distance_miles: float
    duration_seconds: float
    duration_minutes: float
    low_risk_miles: float
    moderate_risk_miles: float
    high_risk_miles: float
    severe_risk_miles: float
    no_travel_miles: float
    average_risk_score: float | None
    highest_risk: RiskLevel | None
    checkpoint_count: int
    evaluated_checkpoint_count: int
    risky_checkpoint_count: int
    no_travel_checkpoint_count: int
    counts_by_risk: dict[str, int]
    miles_by_risk: dict[str, float]
    comparison_note: str
    comparison_vs_recommended: RouteDeltaVsRecommended

    def to_dict(self) -> dict[str, Any]:
        return {
            "route_id": self.route_id,
            "summary": self.summary,
            "rank": self.rank,
            "is_recommended": self.is_recommended,
            "is_safe_to_travel": self.is_safe_to_travel,
            "safety_status": self.safety_status,
            "total_distance_miles": round(self.total_distance_miles, 2),
            "duration_seconds": round(self.duration_seconds, 1),
            "duration_minutes": round(self.duration_minutes, 1),
            "low_risk_miles": round(self.low_risk_miles, 2),
            "moderate_risk_miles": round(self.moderate_risk_miles, 2),
            "high_risk_miles": round(self.high_risk_miles, 2),
            "severe_risk_miles": round(self.severe_risk_miles, 2),
            "no_travel_miles": round(self.no_travel_miles, 2),
            "average_risk_score": (
                round(self.average_risk_score, 3) if self.average_risk_score is not None else None
            ),
            "highest_risk": self.highest_risk.value if self.highest_risk else None,
            "checkpoint_count": self.checkpoint_count,
            "evaluated_checkpoint_count": self.evaluated_checkpoint_count,
            "risky_checkpoint_count": self.risky_checkpoint_count,
            "no_travel_checkpoint_count": self.no_travel_checkpoint_count,
            "counts_by_risk": self.counts_by_risk,
            "miles_by_risk": self.miles_by_risk,
            "comparison_note": self.comparison_note,
            "comparison_vs_recommended": self.comparison_vs_recommended.to_dict(),
        }


@dataclass(frozen=True)
class RouteComparisonResult:
    """Structured recommendation & comparison payload consumable directly by React."""

    recommended_route_id: str | None
    all_routes_unsafe: bool
    deciding_factor: str
    recommendation_reason: str
    safety_advisory: str | None
    priority_order: tuple[str, ...]
    routes: tuple[RouteComparisonMetrics, ...]

    def to_dict(self) -> dict[str, Any]:
        return {
            "recommended_route_id": self.recommended_route_id,
            "all_routes_unsafe": self.all_routes_unsafe,
            "deciding_factor": self.deciding_factor,
            "recommendation_reason": self.recommendation_reason,
            "safety_advisory": self.safety_advisory,
            "priority_order": list(self.priority_order),
            "routes": [r.to_dict() for r in self.routes],
        }


@dataclass(frozen=True)
class _AggregatedRoute:
    route_id: str
    summary: str
    total_distance_miles: float
    duration_seconds: float
    low_risk_miles: float
    moderate_risk_miles: float
    high_risk_miles: float
    severe_risk_miles: float
    no_travel_miles: float
    average_risk_score: float | None
    highest_risk: RiskLevel | None
    checkpoint_count: int
    evaluated_checkpoint_count: int
    risky_checkpoint_count: int
    no_travel_checkpoint_count: int
    counts_by_risk: dict[str, int]
    miles_by_risk: dict[str, float]
    safety_status: SafetyStatus

    @property
    def has_no_travel(self) -> bool:
        return self.no_travel_checkpoint_count > 0 or self.no_travel_miles > 0.0

    @property
    def sort_key(self) -> tuple[int, float, float, float, float, float]:
        # 0. Safety gate: safe routes (0) strictly precede routes containing any No Travel checkpoint (1)
        # 1. Fewest Severe miles
        # 2. Fewest High miles
        # 3. Lowest distance-weighted average risk score
        # 4. Shortest travel time
        avg = self.average_risk_score if self.average_risk_score is not None else 5.5
        return (
            1 if self.has_no_travel else 0,
            round(self.no_travel_miles, 2),
            round(self.severe_risk_miles, 2),
            round(self.high_risk_miles, 2),
            round(avg, 4),
            round(self.duration_seconds, 1),
        )


def _format_duration_diff(delta_seconds: float) -> str:
    abs_mins = round(abs(delta_seconds) / 60.0)
    if abs_mins == 0:
        return "same travel time"
    direction = "longer" if delta_seconds > 0 else "faster"
    if abs_mins >= 60:
        hours, mins = divmod(abs_mins, 60)
        return f"{hours}h {mins}m {direction}" if mins else f"{hours}h {direction}"
    return f"{abs_mins} min {direction}"


class RouteComparisonService:
    """
    Aggregates segment-weighted risk mileage for each route, ranks routes using
    Spotter's exact deterministic lexicographic priority order, and produces
    transparent explanations and per-route comparison deltas.
    """

    PRIORITY_ORDER: tuple[str, ...] = (
        "No Travel safety gate (unsafe routes never preferred over safe routes)",
        "1. Fewest Severe-risk miles",
        "2. Fewest High-risk miles",
        "3. Lowest distance-weighted average risk score",
        "4. Shortest travel time",
    )

    def compare_routes(self, route_inputs: Sequence[RouteComparisonInput]) -> RouteComparisonResult:
        if not route_inputs:
            return RouteComparisonResult(
                recommended_route_id=None,
                all_routes_unsafe=False,
                deciding_factor="none",
                recommendation_reason="No routes were available to compare.",
                safety_advisory=None,
                priority_order=self.PRIORITY_ORDER,
                routes=(),
            )

        aggregated = [self._aggregate_route(item) for item in route_inputs]
        ordered = sorted(aggregated, key=lambda r: r.sort_key)

        all_unsafe = all(r.has_no_travel for r in ordered)
        baseline = ordered[0]

        if all_unsafe:
            safety_advisory: str | None = (
                "No safe route available: all route options encounter No Travel weather "
                "conditions for this load weight and departure time. Delay departure or "
                "choose an alternate time window."
            )
            deciding_factor = "all_routes_no_travel"
            recommendation_reason = (
                f"No safe route is available. All {len(ordered)} routes contain No Travel "
                f"conditions; {baseline.summary} has the least No Travel exposure "
                f"({baseline.no_travel_miles:.1f} mi), but travel is not recommended."
            )
        elif len(ordered) == 1:
            safety_advisory = None
            deciding_factor = "single_route"
            recommendation_reason = (
                f"{baseline.summary} is the only drivable route available and is safe to "
                f"travel ({baseline.severe_risk_miles:.1f} Severe mi, "
                f"{baseline.high_risk_miles:.1f} High mi)."
            )
        else:
            safety_advisory = None
            deciding_factor, recommendation_reason = self._explain_winner(baseline, ordered[1])

        ranked_metrics: list[RouteComparisonMetrics] = []
        for idx, item in enumerate(ordered):
            rank = idx + 1
            is_recommended = (rank == 1) and (not all_unsafe)
            delta = self._build_delta(baseline, item, is_baseline=(idx == 0))

            if item.has_no_travel:
                note = (
                    f"Unsafe (No Travel): {item.no_travel_checkpoint_count} No Travel "
                    f"{'checkpoint' if item.no_travel_checkpoint_count == 1 else 'checkpoints'} "
                    f"covering {item.no_travel_miles:.1f} mi."
                )
            elif is_recommended:
                note = recommendation_reason
            else:
                note = delta.summary

            ranked_metrics.append(
                RouteComparisonMetrics(
                    route_id=item.route_id,
                    summary=item.summary,
                    rank=rank,
                    is_recommended=is_recommended,
                    is_safe_to_travel=not item.has_no_travel,
                    safety_status=item.safety_status,
                    total_distance_miles=item.total_distance_miles,
                    duration_seconds=item.duration_seconds,
                    duration_minutes=item.duration_seconds / 60.0,
                    low_risk_miles=item.low_risk_miles,
                    moderate_risk_miles=item.moderate_risk_miles,
                    high_risk_miles=item.high_risk_miles,
                    severe_risk_miles=item.severe_risk_miles,
                    no_travel_miles=item.no_travel_miles,
                    average_risk_score=item.average_risk_score,
                    highest_risk=item.highest_risk,
                    checkpoint_count=item.checkpoint_count,
                    evaluated_checkpoint_count=item.evaluated_checkpoint_count,
                    risky_checkpoint_count=item.risky_checkpoint_count,
                    no_travel_checkpoint_count=item.no_travel_checkpoint_count,
                    counts_by_risk=item.counts_by_risk,
                    miles_by_risk=item.miles_by_risk,
                    comparison_note=note,
                    comparison_vs_recommended=delta,
                )
            )

        return RouteComparisonResult(
            recommended_route_id=None if all_unsafe else baseline.route_id,
            all_routes_unsafe=all_unsafe,
            deciding_factor=deciding_factor,
            recommendation_reason=recommendation_reason,
            safety_advisory=safety_advisory,
            priority_order=self.PRIORITY_ORDER,
            routes=tuple(ranked_metrics),
        )

    @staticmethod
    def _aggregate_route(route: RouteComparisonInput) -> _AggregatedRoute:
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
        risky_count = 0
        no_travel_count = 0
        highest_risk: RiskLevel | None = None

        for seg in route.checkpoints:
            overall = seg.assessment.overall_risk
            score = seg.assessment.risk_score
            if overall is None or score is None:
                continue

            evaluated_count += 1
            seg_miles = max(0.0, seg.segment_miles)
            counts_by_risk[overall.value] += 1
            miles_by_risk[overall.value] += seg_miles
            simple_score_sum += score

            if seg_miles > 0.0:
                weighted_score_sum += score * seg_miles
                weighted_miles_sum += seg_miles

            if overall in (RiskLevel.HIGH, RiskLevel.SEVERE, RiskLevel.NO_TRAVEL):
                risky_count += 1
            if overall == RiskLevel.NO_TRAVEL or seg.assessment.is_no_travel:
                no_travel_count += 1

            if highest_risk is None or overall > highest_risk:
                highest_risk = overall

        if weighted_miles_sum > 0.0:
            avg_score: float | None = weighted_score_sum / weighted_miles_sum
        elif evaluated_count > 0:
            avg_score = simple_score_sum / evaluated_count
        else:
            avg_score = None

        if no_travel_count > 0 or miles_by_risk[RiskLevel.NO_TRAVEL.value] > 0.0:
            safety_status: SafetyStatus = "unsafe_no_travel"
        elif counts_by_risk[RiskLevel.SEVERE.value] > 0 or miles_by_risk[RiskLevel.SEVERE.value] > 0.0:
            safety_status = "high_caution"
        elif counts_by_risk[RiskLevel.HIGH.value] > 0 or miles_by_risk[RiskLevel.HIGH.value] > 0.0:
            safety_status = "moderate_caution"
        else:
            safety_status = "safe"

        rounded_miles = {k: round(v, 2) for k, v in miles_by_risk.items()}

        return _AggregatedRoute(
            route_id=route.route_id,
            summary=route.summary,
            total_distance_miles=route.total_distance_miles,
            duration_seconds=route.duration_seconds,
            low_risk_miles=rounded_miles[RiskLevel.LOW.value],
            moderate_risk_miles=rounded_miles[RiskLevel.MODERATE.value],
            high_risk_miles=rounded_miles[RiskLevel.HIGH.value],
            severe_risk_miles=rounded_miles[RiskLevel.SEVERE.value],
            no_travel_miles=rounded_miles[RiskLevel.NO_TRAVEL.value],
            average_risk_score=round(avg_score, 4) if avg_score is not None else None,
            highest_risk=highest_risk,
            checkpoint_count=len(route.checkpoints),
            evaluated_checkpoint_count=evaluated_count,
            risky_checkpoint_count=risky_count,
            no_travel_checkpoint_count=no_travel_count,
            counts_by_risk=counts_by_risk,
            miles_by_risk=rounded_miles,
            safety_status=safety_status,
        )

    @staticmethod
    def _explain_winner(
        winner: _AggregatedRoute,
        runner_up: _AggregatedRoute,
    ) -> tuple[str, str]:
        if (not winner.has_no_travel) and runner_up.has_no_travel:
            return (
                "no_travel_safety_gate",
                f"Recommended {winner.summary} because it is safe to travel while "
                f"{runner_up.summary} contains {runner_up.no_travel_miles:.1f} mi of No Travel conditions.",
            )
        if round(winner.severe_risk_miles, 2) < round(runner_up.severe_risk_miles, 2):
            saved = runner_up.severe_risk_miles - winner.severe_risk_miles
            return (
                "severe_miles",
                f"Recommended {winner.summary} for {saved:.1f} fewer Severe-risk miles "
                f"({winner.severe_risk_miles:.1f} mi vs {runner_up.severe_risk_miles:.1f} mi on {runner_up.summary}).",
            )
        if round(winner.high_risk_miles, 2) < round(runner_up.high_risk_miles, 2):
            saved = runner_up.high_risk_miles - winner.high_risk_miles
            return (
                "high_miles",
                f"Tied on Severe-risk miles ({winner.severe_risk_miles:.1f} mi); recommended "
                f"{winner.summary} for {saved:.1f} fewer High-risk miles "
                f"({winner.high_risk_miles:.1f} mi vs {runner_up.high_risk_miles:.1f} mi on {runner_up.summary}).",
            )
        w_avg = winner.average_risk_score if winner.average_risk_score is not None else 5.5
        r_avg = runner_up.average_risk_score if runner_up.average_risk_score is not None else 5.5
        if round(w_avg, 4) < round(r_avg, 4):
            return (
                "average_risk",
                f"Tied on Severe and High-risk miles; recommended {winner.summary} for lower "
                f"distance-weighted average risk ({w_avg:.2f} vs {r_avg:.2f} on {runner_up.summary}).",
            )
        saved_min = max(0.0, (runner_up.duration_seconds - winner.duration_seconds) / 60.0)
        return (
            "travel_time",
            f"Equal weather risk profile across top routes; recommended {winner.summary} "
            f"for {saved_min:.0f} min shorter travel time.",
        )

    @staticmethod
    def _build_delta(
        baseline: _AggregatedRoute,
        candidate: _AggregatedRoute,
        *,
        is_baseline: bool,
    ) -> RouteDeltaVsRecommended:
        no_travel_delta = candidate.no_travel_miles - baseline.no_travel_miles
        severe_delta = candidate.severe_risk_miles - baseline.severe_risk_miles
        high_delta = candidate.high_risk_miles - baseline.high_risk_miles
        avg_delta = (
            candidate.average_risk_score - baseline.average_risk_score
            if (candidate.average_risk_score is not None and baseline.average_risk_score is not None)
            else None
        )
        dur_delta_sec = candidate.duration_seconds - baseline.duration_seconds
        dur_delta_min = dur_delta_sec / 60.0
        dist_delta = candidate.total_distance_miles - baseline.total_distance_miles
        risky_delta = candidate.risky_checkpoint_count - baseline.risky_checkpoint_count

        if is_baseline:
            summary = (
                "Baseline least-exposed route (all routes unsafe)."
                if candidate.has_no_travel
                else "Recommended optimal route."
            )
        else:
            risk_diffs: list[str] = []
            if candidate.has_no_travel and not baseline.has_no_travel:
                risk_diffs.append(f"+{candidate.no_travel_miles:.1f} No Travel mi (unsafe)")
            elif round(no_travel_delta, 2) > 0:
                risk_diffs.append(f"+{no_travel_delta:.1f} more No Travel mi")
            if round(severe_delta, 2) > 0:
                risk_diffs.append(f"+{severe_delta:.1f} more Severe mi")
            if round(high_delta, 2) > 0:
                risk_diffs.append(f"+{high_delta:.1f} more High-risk mi")
            if not risk_diffs and avg_delta is not None and round(avg_delta, 3) > 0:
                risk_diffs.append(f"+{avg_delta:.2f} higher avg risk")

            time_str = _format_duration_diff(dur_delta_sec)
            if risk_diffs:
                if dur_delta_sec < -60:
                    summary = f"{time_str}, but carries {', '.join(risk_diffs)}."
                elif dur_delta_sec > 60:
                    summary = f"{time_str} and carries {', '.join(risk_diffs)}."
                else:
                    summary = f"Carries {', '.join(risk_diffs)}."
            else:
                summary = f"Similar weather risk, {time_str}."

        return RouteDeltaVsRecommended(
            baseline_route_id=baseline.route_id,
            is_baseline=is_baseline,
            no_travel_miles_delta=no_travel_delta,
            severe_miles_delta=severe_delta,
            high_miles_delta=high_delta,
            average_risk_delta=avg_delta,
            duration_seconds_delta=dur_delta_sec,
            duration_minutes_delta=dur_delta_min,
            distance_miles_delta=dist_delta,
            risky_checkpoints_delta=risky_delta,
            summary=summary,
        )
