"""
Comprehensive unit tests for the Spotter weather risk calculation engine.

Covers:
- Every wind, rain, and snow threshold category
- Exact boundary transition values
- Truck load weight escalation rules (including exact 30,000 lb and 40,000 lb boundaries)
- Multiple simultaneous weather conditions & primary factor ties
- All No Travel scenarios (wind >= 55, wind 45-54 + >30k lb, rain > 1.00, snow > 3.00)
- Missing weather data handling
- Consistent ordinal hierarchy: Low < Moderate < High < Severe < No Travel

Compatible with both `pytest` and `python3 -m unittest`.
"""

from __future__ import annotations

import unittest

from apps.risk.domain import CheckpointRiskInput, RiskLevel
from apps.risk.rules import (
    apply_load_weight_rules,
    classify_base_wind_risk,
    classify_rain_risk,
    classify_snow_risk,
)
from apps.risk.services.risk_service import WeatherRiskService


class TestRiskHierarchy(unittest.TestCase):
    def test_strict_ordinal_hierarchy(self) -> None:
        ordered = [
            RiskLevel.LOW,
            RiskLevel.MODERATE,
            RiskLevel.HIGH,
            RiskLevel.SEVERE,
            RiskLevel.NO_TRAVEL,
        ]
        for i in range(len(ordered) - 1):
            self.assertLess(ordered[i], ordered[i + 1])
            self.assertGreater(ordered[i + 1], ordered[i])
            self.assertEqual(ordered[i].score, i + 1)
        self.assertEqual(RiskLevel.NO_TRAVEL.score, 5)


class TestWindThresholdsAndBoundaries(unittest.TestCase):
    def test_wind_categories_and_exact_boundaries(self) -> None:
        cases = [
            (0.0, RiskLevel.LOW),
            (24.99, RiskLevel.LOW),
            (25.0, RiskLevel.MODERATE),
            (34.0, RiskLevel.MODERATE),
            (34.99, RiskLevel.MODERATE),
            (35.0, RiskLevel.HIGH),
            (44.0, RiskLevel.HIGH),
            (44.99, RiskLevel.HIGH),
            (45.0, RiskLevel.SEVERE),
            (54.0, RiskLevel.SEVERE),
            (54.99, RiskLevel.SEVERE),
            (55.0, RiskLevel.NO_TRAVEL),
            (72.5, RiskLevel.NO_TRAVEL),
        ]
        for mph, expected in cases:
            with self.subTest(wind_mph=mph):
                self.assertEqual(classify_base_wind_risk(mph), expected)


class TestRainThresholdsAndBoundaries(unittest.TestCase):
    def test_rain_categories_and_exact_boundaries(self) -> None:
        cases = [
            (0.0, RiskLevel.LOW),
            (0.099, RiskLevel.LOW),
            (0.10, RiskLevel.MODERATE),
            (0.249, RiskLevel.MODERATE),
            (0.25, RiskLevel.HIGH),
            (0.499, RiskLevel.HIGH),
            (0.50, RiskLevel.SEVERE),
            (1.00, RiskLevel.SEVERE),
            (1.001, RiskLevel.NO_TRAVEL),
            (2.50, RiskLevel.NO_TRAVEL),
        ]
        for rain, expected in cases:
            with self.subTest(rain_in_hr=rain):
                self.assertEqual(classify_rain_risk(rain), expected)


class TestSnowThresholdsAndBoundaries(unittest.TestCase):
    def test_snow_categories_and_exact_boundaries(self) -> None:
        cases = [
            (0.0, RiskLevel.LOW),
            (0.499, RiskLevel.LOW),
            (0.50, RiskLevel.MODERATE),
            (0.999, RiskLevel.MODERATE),
            (1.00, RiskLevel.HIGH),
            (1.999, RiskLevel.HIGH),
            (2.00, RiskLevel.SEVERE),
            (3.00, RiskLevel.SEVERE),
            (3.001, RiskLevel.NO_TRAVEL),
            (5.00, RiskLevel.NO_TRAVEL),
        ]
        for snow, expected in cases:
            with self.subTest(snow_in_hr=snow):
                self.assertEqual(classify_snow_risk(snow), expected)


class TestLoadWeightEscalationRules(unittest.TestCase):
    def test_wind_55_plus_is_no_travel_for_any_load(self) -> None:
        for load in (0.0, 10_000.0, 30_000.0, 45_000.0, 80_000.0):
            base, effective, trigger = apply_load_weight_rules(55.0, load)
            self.assertEqual(base, RiskLevel.NO_TRAVEL)
            self.assertEqual(effective, RiskLevel.NO_TRAVEL)
            self.assertIsNotNone(trigger)
            assert trigger is not None
            self.assertEqual(trigger.rule_id, "wind_55_plus_any_load")

    def test_wind_45_to_54_with_load_over_30000_escalates_to_no_travel(self) -> None:
        # Exactly 30,000 lb does NOT trigger (> 30,000 lb)
        base_eq, eff_eq, trig_eq = apply_load_weight_rules(45.0, 30_000.0)
        self.assertEqual(base_eq, RiskLevel.SEVERE)
        self.assertEqual(eff_eq, RiskLevel.SEVERE)
        self.assertIsNone(trig_eq)

        # 30,001 lb DOES trigger No Travel across 45.0..54.99 mph
        for mph in (45.0, 50.0, 54.99):
            base, eff, trigger = apply_load_weight_rules(mph, 30_001.0)
            self.assertEqual(base, RiskLevel.SEVERE)
            self.assertEqual(eff, RiskLevel.NO_TRAVEL)
            self.assertIsNotNone(trigger)
            assert trigger is not None
            self.assertEqual(trigger.rule_id, "wind_45_to_54_load_over_30000")

    def test_wind_35_to_44_with_load_over_40000_escalates_to_severe(self) -> None:
        # Exactly 40,000 lb does NOT trigger (> 40,000 lb)
        base_eq, eff_eq, trig_eq = apply_load_weight_rules(35.0, 40_000.0)
        self.assertEqual(base_eq, RiskLevel.HIGH)
        self.assertEqual(eff_eq, RiskLevel.HIGH)
        self.assertIsNone(trig_eq)

        # 40,001 lb DOES trigger Severe across 35.0..44.99 mph
        for mph in (35.0, 40.0, 44.99):
            base, eff, trigger = apply_load_weight_rules(mph, 40_001.0)
            self.assertEqual(base, RiskLevel.HIGH)
            self.assertEqual(eff, RiskLevel.SEVERE)
            self.assertIsNotNone(trigger)
            assert trigger is not None
            self.assertEqual(trigger.rule_id, "wind_35_to_44_load_over_40000")

    def test_heavy_load_does_not_escalate_moderate_wind_below_35(self) -> None:
        base, eff, trigger = apply_load_weight_rules(34.99, 80_000.0)
        self.assertEqual(base, RiskLevel.MODERATE)
        self.assertEqual(eff, RiskLevel.MODERATE)
        self.assertIsNone(trigger)


class TestWeatherRiskService(unittest.TestCase):
    def setUp(self) -> None:
        self.service = WeatherRiskService()

    def test_multiple_simultaneous_conditions_take_highest_risk_and_record_ties(self) -> None:
        # Wind 40 mph + 45,000 lb -> Severe; Rain 0.15 -> Moderate; Snow 2.5 -> Severe
        result = self.service.evaluate_checkpoint(
            CheckpointRiskInput(
                wind_speed_mph=40.0,
                rain_in_hr=0.15,
                snow_in_hr=2.5,
                load_weight_lbs=45_000.0,
            )
        )
        self.assertEqual(result.base_wind_risk, RiskLevel.HIGH)
        self.assertEqual(result.wind_risk, RiskLevel.SEVERE)
        self.assertEqual(result.rain_risk, RiskLevel.MODERATE)
        self.assertEqual(result.snow_risk, RiskLevel.SEVERE)
        self.assertEqual(result.overall_risk, RiskLevel.SEVERE)
        self.assertFalse(result.is_no_travel)
        self.assertEqual(set(result.primary_factors), {"wind", "snow"})
        self.assertIn("45,000 lb", result.reason)
        self.assertIn("Snow 2.50 in/hr", result.reason)

    def test_no_travel_flagged_for_wind_rain_and_snow_simultaneously(self) -> None:
        result = self.service.evaluate_checkpoint(
            CheckpointRiskInput(
                wind_speed_mph=48.0,
                rain_in_hr=1.25,
                snow_in_hr=3.50,
                load_weight_lbs=35_000.0,
            )
        )
        self.assertEqual(result.overall_risk, RiskLevel.NO_TRAVEL)
        self.assertTrue(result.is_no_travel)
        self.assertEqual(result.risk_score, 5)
        self.assertEqual(len(result.no_travel_reasons), 3)

    def test_missing_weather_data_is_not_fabricated_as_low(self) -> None:
        result = self.service.evaluate_checkpoint(
            CheckpointRiskInput(
                wind_speed_mph=None,
                rain_in_hr=None,
                snow_in_hr=None,
                load_weight_lbs=35_000.0,
            )
        )
        self.assertEqual(result.risk_status, "unavailable")
        self.assertIsNone(result.overall_risk)
        self.assertFalse(result.is_no_travel)

    def test_route_checkpoints_mileage_and_average_score(self) -> None:
        summary = self.service.evaluate_checkpoints(
            [
                CheckpointRiskInput(10.0, 0.0, 0.0, 42_000.0, 0, 0.0, 25.0),     # Low (1)
                CheckpointRiskInput(38.0, 0.0, 0.0, 42_000.0, 1, 25.0, 25.0),    # Severe via load rule (4)
                CheckpointRiskInput(48.0, 0.0, 0.0, 42_000.0, 2, 50.0, 25.0),    # No Travel via load rule (5)
            ]
        )
        self.assertTrue(summary["has_no_travel"])
        self.assertEqual(summary["highest_risk"], "no_travel")
        self.assertEqual(summary["miles_by_risk"]["low"], 25.0)
        self.assertEqual(summary["miles_by_risk"]["severe"], 25.0)
        self.assertEqual(summary["miles_by_risk"]["no_travel"], 25.0)
        self.assertAlmostEqual(summary["average_risk_score"], (1 + 4 + 5) / 3.0, places=2)


if __name__ == "__main__":
    unittest.main()
