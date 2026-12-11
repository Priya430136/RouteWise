"""
Comprehensive unit tests for Phase 5 RouteComparisonService (Pytest + unittest compatible).

Explicitly verifies all required Spotter scenarios:
1. Shorter but riskier route loses to longer, safer route
2. Longer but safer route wins with explicit trade-off deltas
3. Equal Severe miles -> tie broken by fewest High-risk miles
4. Equal High-risk miles (and Severe) -> tie broken by lowest distance-weighted average risk
5. Segment-distance weighting (segment miles, NOT raw checkpoint counts)
6. Equal risk across routes -> tie broken by shortest travel time
7. No Travel route never recommended when a safe alternative exists
8. All routes containing No Travel conditions -> no safe route advisory + recommended_route_id=None
"""

from __future__ import annotations

import unittest

from apps.risk.domain import CheckpointRiskInput
from apps.risk.services.comparison_service import (
    EvaluatedCheckpointSegment,
    RouteComparisonInput,
    RouteComparisonService,
)
from apps.risk.services.risk_service import WeatherRiskService


def _build_route(
    route_id: str,
    summary: str,
    *,
    distance_miles: float,
    duration_seconds: float,
    load_weight_lbs: float,
    segments: list[tuple[float, float, float, float]],  # (seg_miles, wind, rain, snow)
) -> RouteComparisonInput:
    risk_service = WeatherRiskService()
    evaluated: list[EvaluatedCheckpointSegment] = []
    mile = 0.0
    for idx, (seg_miles, wind, rain, snow) in enumerate(segments):
        assessment = risk_service.evaluate_checkpoint(
            CheckpointRiskInput(
                wind_speed_mph=wind,
                rain_in_hr=rain,
                snow_in_hr=snow,
                load_weight_lbs=load_weight_lbs,
                checkpoint_index=idx,
                mile_marker=mile,
                segment_miles=seg_miles,
            )
        )
        evaluated.append(
            EvaluatedCheckpointSegment(
                checkpoint_index=idx,
                mile_marker=mile,
                segment_miles=seg_miles,
                assessment=assessment,
            )
        )
        mile += seg_miles

    return RouteComparisonInput(
        route_id=route_id,
        summary=summary,
        total_distance_miles=distance_miles,
        duration_seconds=duration_seconds,
        checkpoints=tuple(evaluated),
    )


class TestRouteComparisonService(unittest.TestCase):
    def setUp(self) -> None:
        self.service = RouteComparisonService()

    def test_shorter_riskier_route_loses_to_longer_safer_route(self) -> None:
        # Route A: shorter (200 mi, 3h) but 50 mi of Severe wind (40 mph + 45,000 lb -> Severe)
        short_risky = _build_route(
            "route-short",
            "I-80 Direct",
            distance_miles=200.0,
            duration_seconds=10800.0,
            load_weight_lbs=45_000.0,
            segments=[
                (150.0, 15.0, 0.0, 0.0),  # Low
                (50.0, 40.0, 0.0, 0.0),   # Severe via >40k load rule
            ],
        )
        # Route B: longer (240 mi, 3h 40m) with 0 Severe / 0 High miles
        long_safe = _build_route(
            "route-long",
            "I-70 South",
            distance_miles=240.0,
            duration_seconds=13200.0,
            load_weight_lbs=45_000.0,
            segments=[
                (200.0, 12.0, 0.0, 0.0),  # Low
                (40.0, 28.0, 0.0, 0.0),   # Moderate
            ],
        )

        result = self.service.compare_routes([short_risky, long_safe])
        self.assertFalse(result.all_routes_unsafe)
        self.assertEqual(result.recommended_route_id, "route-long")
        self.assertEqual(result.deciding_factor, "severe_miles")

        winner, loser = result.routes[0], result.routes[1]
        self.assertEqual(winner.route_id, "route-long")
        self.assertTrue(winner.is_recommended)
        self.assertEqual(winner.safety_status, "safe")
        self.assertEqual(winner.severe_risk_miles, 0.0)
        self.assertEqual(winner.risky_checkpoint_count, 0)

        self.assertEqual(loser.route_id, "route-short")
        self.assertFalse(loser.is_recommended)
        self.assertEqual(loser.safety_status, "high_caution")
        self.assertEqual(loser.severe_risk_miles, 50.0)
        self.assertEqual(loser.risky_checkpoint_count, 1)
        self.assertEqual(loser.comparison_vs_recommended.severe_miles_delta, 50.0)
        self.assertLess(loser.comparison_vs_recommended.duration_minutes_delta, 0)
        self.assertIn("faster", loser.comparison_vs_recommended.summary)
        self.assertIn("+50.0 more Severe mi", loser.comparison_vs_recommended.summary)

    def test_equal_severe_miles_breaks_tie_by_fewest_high_miles(self) -> None:
        r1 = _build_route(
            "r1",
            "I-80 W",
            distance_miles=150.0,
            duration_seconds=9000.0,
            load_weight_lbs=25_000.0,
            segments=[
                (25.0, 48.0, 0.0, 0.0),  # Severe (25 mi)
                (50.0, 38.0, 0.0, 0.0),  # High (50 mi)
                (75.0, 10.0, 0.0, 0.0),  # Low
            ],
        )
        r2 = _build_route(
            "r2",
            "I-76 W",
            distance_miles=165.0,
            duration_seconds=10200.0,
            load_weight_lbs=25_000.0,
            segments=[
                (25.0, 48.0, 0.0, 0.0),  # Severe (25 mi)
                (25.0, 38.0, 0.0, 0.0),  # High (25 mi)
                (115.0, 26.0, 0.0, 0.0), # Moderate
            ],
        )

        result = self.service.compare_routes([r1, r2])
        self.assertEqual(result.recommended_route_id, "r2")
        self.assertEqual(result.deciding_factor, "high_miles")
        self.assertEqual(result.routes[0].severe_risk_miles, 25.0)
        self.assertEqual(result.routes[0].high_risk_miles, 25.0)

    def test_equal_severe_and_high_miles_breaks_tie_by_segment_weighted_average_risk(self) -> None:
        # Both routes have 0 Severe, 25 High miles, and 2 checkpoints total —
        # but Route 1 has 75 mi Moderate vs Route 2 has 75 mi Low!
        r1 = _build_route(
            "r1",
            "Corridor North",
            distance_miles=100.0,
            duration_seconds=6000.0,
            load_weight_lbs=20_000.0,
            segments=[
                (25.0, 38.0, 0.0, 0.0),  # High (3) * 25
                (75.0, 28.0, 0.0, 0.0),  # Moderate (2) * 75 -> avg = 2.25
            ],
        )
        r2 = _build_route(
            "r2",
            "Corridor South",
            distance_miles=100.0,
            duration_seconds=6600.0,
            load_weight_lbs=20_000.0,
            segments=[
                (25.0, 38.0, 0.0, 0.0),  # High (3) * 25
                (75.0, 12.0, 0.0, 0.0),  # Low (1) * 75 -> avg = 1.50
            ],
        )

        result = self.service.compare_routes([r1, r2])
        self.assertEqual(result.recommended_route_id, "r2")
        self.assertEqual(result.deciding_factor, "average_risk")
        self.assertAlmostEqual(result.routes[0].average_risk_score or 0, 1.50, places=2)
        self.assertAlmostEqual(result.routes[1].average_risk_score or 0, 2.25, places=2)

    def test_segment_distance_weighting_not_raw_checkpoint_count(self) -> None:
        # Route A has TWO short High checkpoints (10 mi + 10 mi = 20 mi High).
        # Route B has ONE long High checkpoint (40 mi High).
        # Route A must win because 20 High miles < 40 High miles!
        route_two_short = _build_route(
            "route-a",
            "Two Short High Segments",
            distance_miles=100.0,
            duration_seconds=7200.0,
            load_weight_lbs=20_000.0,
            segments=[
                (10.0, 38.0, 0.0, 0.0),  # High (10 mi)
                (10.0, 38.0, 0.0, 0.0),  # High (10 mi) -> total 20 High mi
                (80.0, 10.0, 0.0, 0.0),  # Low (80 mi)
            ],
        )
        route_one_long = _build_route(
            "route-b",
            "One Long High Segment",
            distance_miles=100.0,
            duration_seconds=6500.0,
            load_weight_lbs=20_000.0,
            segments=[
                (40.0, 38.0, 0.0, 0.0),  # High (40 mi)
                (60.0, 10.0, 0.0, 0.0),  # Low (60 mi)
            ],
        )

        result = self.service.compare_routes([route_two_short, route_one_long])
        self.assertEqual(result.recommended_route_id, "route-a")
        self.assertEqual(result.routes[0].high_risk_miles, 20.0)
        self.assertEqual(result.routes[0].risky_checkpoint_count, 2)
        self.assertEqual(result.routes[1].high_risk_miles, 40.0)
        self.assertEqual(result.routes[1].risky_checkpoint_count, 1)

    def test_equal_risk_breaks_tie_by_shortest_travel_time(self) -> None:
        slower = _build_route(
            "slow",
            "US-30",
            distance_miles=120.0,
            duration_seconds=8400.0,
            load_weight_lbs=30_000.0,
            segments=[(120.0, 15.0, 0.0, 0.0)],
        )
        faster = _build_route(
            "fast",
            "I-80",
            distance_miles=125.0,
            duration_seconds=7200.0,
            load_weight_lbs=30_000.0,
            segments=[(125.0, 15.0, 0.0, 0.0)],
        )

        result = self.service.compare_routes([slower, faster])
        self.assertEqual(result.recommended_route_id, "fast")
        self.assertEqual(result.deciding_factor, "travel_time")

    def test_no_travel_route_never_recommended_when_safe_alternative_exists(self) -> None:
        # Route 1 has 10 mi No Travel (48 mph + 35,000 lb) and 0 Severe/High
        unsafe_fast = _build_route(
            "unsafe",
            "I-80 Windy Pass",
            distance_miles=150.0,
            duration_seconds=8000.0,
            load_weight_lbs=35_000.0,
            segments=[
                (140.0, 10.0, 0.0, 0.0),
                (10.0, 48.0, 0.0, 0.0),  # No Travel via >30k lb rule
            ],
        )
        # Route 2 has 50 mi Severe (rain 0.7 in/hr), NO No Travel
        safe_slower = _build_route(
            "safe-alt",
            "I-70 Alternate",
            distance_miles=220.0,
            duration_seconds=12600.0,
            load_weight_lbs=35_000.0,
            segments=[
                (170.0, 15.0, 0.0, 0.0),
                (50.0, 15.0, 0.7, 0.0),  # Severe rain, still traversable
            ],
        )

        result = self.service.compare_routes([unsafe_fast, safe_slower])
        self.assertFalse(result.all_routes_unsafe)
        self.assertEqual(result.recommended_route_id, "safe-alt")
        self.assertEqual(result.deciding_factor, "no_travel_safety_gate")
        self.assertTrue(result.routes[0].is_safe_to_travel)
        self.assertFalse(result.routes[1].is_safe_to_travel)
        self.assertEqual(result.routes[1].safety_status, "unsafe_no_travel")

    def test_all_routes_no_travel_flags_no_safe_route_available(self) -> None:
        r1 = _build_route(
            "r1",
            "I-80",
            distance_miles=100.0,
            duration_seconds=6000.0,
            load_weight_lbs=40_000.0,
            segments=[(50.0, 58.0, 0.0, 0.0), (50.0, 15.0, 0.0, 0.0)],
        )
        r2 = _build_route(
            "r2",
            "I-70",
            distance_miles=110.0,
            duration_seconds=6800.0,
            load_weight_lbs=40_000.0,
            segments=[(25.0, 10.0, 0.0, 3.5), (85.0, 15.0, 0.0, 0.0)],
        )

        result = self.service.compare_routes([r1, r2])
        self.assertTrue(result.all_routes_unsafe)
        self.assertIsNone(result.recommended_route_id)
        self.assertIsNotNone(result.safety_advisory)
        assert result.safety_advisory is not None
        self.assertIn("No safe route available", result.safety_advisory)
        self.assertTrue(all(not r.is_recommended for r in result.routes))
        self.assertTrue(all(r.safety_status == "unsafe_no_travel" for r in result.routes))
        self.assertEqual(result.routes[0].route_id, "r2")  # Fewer No Travel miles (25 vs 50)


if __name__ == "__main__":
    unittest.main()
