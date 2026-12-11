"""Pure-Python unit tests for TripMonitorManager (independent of Django HTTP/ASGI)."""

from __future__ import annotations

import unittest
from typing import Any

from apps.monitoring.exceptions import MonitoringNotFoundError, MonitoringValidationError
from apps.monitoring.services.monitor_manager import (
    TripMonitorManager,
    interpolate_position_at_mile,
    snap_coordinates_to_route,
)


def _make_sample_analysis(
    *,
    peak_risk: str = "low",
    is_safe: bool = True,
    all_unsafe: bool = False,
    recommended_id: str | None = "route-1",
    severe_miles: float = 0.0,
) -> dict[str, Any]:
    coords = [[round(-87.6 + i * 0.25, 4), 41.85] for i in range(11)]
    route_1 = {
        "route_id": "route-1",
        "summary": "I-94 East Corridor",
        "distance_miles": 100.0,
        "duration_seconds": 6000,
        "is_safe_to_travel": is_safe,
        "coordinates": coords,
        "risk_summary": {
            "highest_risk": peak_risk,
            "severe_risk_miles": severe_miles,
            "high_risk_miles": 0.0,
        },
        "checkpoints": [
            {
                "checkpoint_index": 0,
                "mile_marker": 0.0,
                "latitude": 41.85,
                "longitude": -87.6,
                "risk": {
                    "overall_risk": "low",
                    "overall_risk_label": "Low",
                    "is_no_travel": False,
                    "reason": "Low wind and dry pavement.",
                },
            },
            {
                "checkpoint_index": 1,
                "mile_marker": 50.0,
                "latitude": 41.85,
                "longitude": -86.35,
                "risk": {
                    "overall_risk": peak_risk,
                    "overall_risk_label": peak_risk.replace("_", " ").title(),
                    "is_no_travel": peak_risk == "no_travel",
                    "reason": (
                        "Wind 58 mph exceeds 55 mph No Travel limit."
                        if peak_risk == "no_travel"
                        else "Elevated corridor wind."
                    ),
                },
            },
            {
                "checkpoint_index": 2,
                "mile_marker": 100.0,
                "latitude": 41.85,
                "longitude": -85.1,
                "risk": {
                    "overall_risk": "low",
                    "overall_risk_label": "Low",
                    "is_no_travel": False,
                    "reason": "Clear destination weather.",
                },
            },
        ],
    }
    route_2 = {
        "route_id": "route-2",
        "summary": "US-20 Southern Bypass",
        "distance_miles": 115.0,
        "duration_seconds": 6900,
        "is_safe_to_travel": not all_unsafe,
        "coordinates": coords,
        "risk_summary": {
            "highest_risk": "no_travel" if all_unsafe else "low",
            "severe_risk_miles": 0.0,
            "high_risk_miles": 0.0,
        },
        "checkpoints": route_1["checkpoints"],
    }
    return {
        "trip_parameters": {
            "origin": {"short_name": "Chicago", "label": "Chicago, IL"},
            "destination": {"short_name": "Detroit", "label": "Detroit, MI"},
            "load_weight_lbs": 38000,
            "checkpoint_interval_miles": 25,
        },
        "recommendation": {
            "recommended_route_id": None if all_unsafe else recommended_id,
            "all_routes_unsafe": all_unsafe,
            "recommendation_reason": "US-20 avoids severe crosswind segments on I-94.",
        },
        "routes": [route_1, route_2],
    }


SAMPLE_REQUEST = {
    "origin": "Chicago, IL",
    "destination": "Detroit, MI",
    "departure_time": "2026-12-11T12:00:00Z",
    "load_weight_lbs": 38000,
    "checkpoint_interval_miles": 25,
}


class TripMonitorManagerTests(unittest.TestCase):
    def test_create_session_telemetry_checkin_and_gps_snapping(self) -> None:
        manager = TripMonitorManager(
            analyze_trip_fn=lambda _: _make_sample_analysis(),
            enable_scheduled_timers=False,
        )
        events: list[tuple[str | None, dict[str, Any]]] = []
        manager.register_listener(lambda sid, evt: events.append((sid, evt)))

        session = manager.create_session(
            request_payload=SAMPLE_REQUEST,
            unit_id="UNIT-701",
            refresh_interval_seconds=300,
        )
        self.assertEqual(session["unit_id"], "UNIT-701")
        self.assertEqual(session["status"], "active")
        self.assertEqual(session["telemetry"]["mile_marker"], 0.0)
        self.assertEqual(manager.get_active_count(), 1)

        # Dispatcher milepost check-in
        updated = manager.update_telemetry(
            session["session_id"],
            mile_marker=45.0,
            speed_mph=62.0,
            source="checkin",
        )
        self.assertEqual(updated["telemetry"]["mile_marker"], 45.0)
        self.assertAlmostEqual(updated["telemetry"]["progress_percent"], 45.0, places=1)
        self.assertEqual(updated["telemetry"]["remaining_miles"], 55.0)
        self.assertEqual(updated["telemetry"]["speed_mph"], 62.0)

        # GPS coordinate snapping
        route = updated["analysis"]["routes"][0]
        snapped = snap_coordinates_to_route(route, 41.85, -86.35)
        self.assertGreater(snapped["mile_marker"], 40.0)
        interp = interpolate_position_at_mile(route, 50.0)
        self.assertAlmostEqual(interp["mile_marker"], 50.0, places=1)

        # Telemetry event was broadcast to session subscribers
        self.assertTrue(
            any(
                sid == session["session_id"] and evt["event"] == "monitor:telemetry_updated"
                for sid, evt in events
            )
        )
        manager.dispose()

    def test_live_weather_refresh_escalates_no_travel_and_acknowledges_idempotently(self) -> None:
        state = {"analysis": _make_sample_analysis(peak_risk="low", is_safe=True, all_unsafe=False)}
        manager = TripMonitorManager(
            analyze_trip_fn=lambda _: state["analysis"],
            enable_scheduled_timers=False,
        )
        session = manager.create_session(
            request_payload=SAMPLE_REQUEST,
            unit_id="UNIT-802",
            refresh_interval_seconds=60,
        )

        # Escalate upstream forecast to No Travel across all corridors
        state["analysis"] = _make_sample_analysis(
            peak_risk="no_travel",
            is_safe=False,
            all_unsafe=True,
            recommended_id=None,
        )
        refresh_result = manager.refresh_session_weather(session["session_id"])
        self.assertEqual(refresh_result["session"]["refresh_count"], 2)
        no_travel_alerts = [
            a for a in refresh_result["new_alerts"] if a["type"] == "no_travel_detected"
        ]
        self.assertEqual(len(no_travel_alerts), 1)
        self.assertEqual(no_travel_alerts[0]["severity"], "critical")

        # Idempotent alert acknowledgement
        alert_id = no_travel_alerts[0]["id"]
        acked_once = manager.acknowledge_alert(session["session_id"], alert_id)
        acked_twice = manager.acknowledge_alert(session["session_id"], alert_id)
        alert_obj = next(a for a in acked_twice["alerts"] if a["id"] == alert_id)
        self.assertTrue(alert_obj["acknowledged"])
        self.assertEqual(
            alert_obj["acknowledged_at"],
            next(a for a in acked_once["alerts"] if a["id"] == alert_id)["acknowledged_at"],
        )
        manager.dispose()

    def test_recommendation_shift_and_entering_high_risk_zone_alerts(self) -> None:
        state = {
            "analysis": _make_sample_analysis(
                peak_risk="high", is_safe=True, all_unsafe=False, recommended_id="route-1"
            )
        }
        manager = TripMonitorManager(
            analyze_trip_fn=lambda _: state["analysis"],
            enable_scheduled_timers=False,
        )
        session = manager.create_session(request_payload=SAMPLE_REQUEST, unit_id="UNIT-903")

        # Truck enters mile 50 High-risk zone from mile 0 Low zone -> raises warning alert
        moved = manager.update_telemetry(session["session_id"], mile_marker=50.0, source="checkin")
        self.assertEqual(moved["telemetry"]["current_risk"], "high")
        self.assertTrue(any(a["type"] == "weather_escalation" for a in moved["alerts"]))

        # Live refresh shifts recommended route from route-1 to route-2
        state["analysis"] = _make_sample_analysis(
            peak_risk="severe",
            is_safe=True,
            all_unsafe=False,
            recommended_id="route-2",
            severe_miles=25.0,
        )
        refreshed = manager.refresh_session_weather(session["session_id"])
        alert_types = {a["type"] for a in refreshed["new_alerts"]}
        self.assertIn("recommendation_changed", alert_types)
        self.assertIn("weather_escalation", alert_types)
        manager.dispose()

    def test_stop_session_rejects_further_updates_and_validates_inputs(self) -> None:
        manager = TripMonitorManager(
            analyze_trip_fn=lambda _: _make_sample_analysis(),
            enable_scheduled_timers=False,
        )
        with self.assertRaises(MonitoringValidationError):
            manager.create_session(request_payload=SAMPLE_REQUEST, refresh_interval_seconds=123)

        session = manager.create_session(request_payload=SAMPLE_REQUEST, unit_id="UNIT-904")
        stopped = manager.stop_session(session["session_id"])
        self.assertEqual(stopped["status"], "stopped")
        self.assertEqual(manager.get_active_count(), 0)

        with self.assertRaises(MonitoringValidationError):
            manager.update_telemetry(session["session_id"], mile_marker=20.0, source="checkin")

        with self.assertRaises(MonitoringNotFoundError):
            manager.acknowledge_alert(session["session_id"], "missing-alert")

        manager.dispose()


if __name__ == "__main__":
    unittest.main()
