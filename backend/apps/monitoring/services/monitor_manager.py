"""
Server-authoritative real-time trip monitoring manager for Django/ASGI.

Independent of Django views and ASGI transport so all telemetry snapping,
live weather diffing, alert generation, and session lifecycles can be unit
tested cleanly in pure Python.
"""

from __future__ import annotations

import copy
import math
import random
import threading
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any, Callable

from apps.monitoring.exceptions import MonitoringNotFoundError, MonitoringValidationError

ALLOWED_REFRESH_INTERVALS: frozenset[int] = frozenset({60, 300, 900})
SUPPORTED_CHECKPOINT_INTERVALS: frozenset[int] = frozenset({10, 25, 50})
MAX_LOAD_WEIGHT_LBS: float = 120_000.0
MAX_ACTIVE_SESSIONS: int = 50
MAX_ALERTS_PER_SESSION: int = 40
EARTH_RADIUS_MILES: float = 3958.7613

RISK_ORDER: dict[str, int] = {
    "low": 1,
    "moderate": 2,
    "high": 3,
    "severe": 4,
    "no_travel": 5,
}

EventBroadcastCallback = Callable[[str | None, dict[str, Any]], None]
TripAnalyzerFn = Callable[[dict[str, Any]], dict[str, Any]]


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


def _to_iso_z(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


def _haversine_miles(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlambda = math.radians(lng2 - lng1)
    h = math.sin(dphi / 2) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(dlambda / 2) ** 2
    return 2.0 * EARTH_RADIUS_MILES * math.asin(min(1.0, math.sqrt(h)))


def _get_active_route(analysis: dict[str, Any], active_route_id: str) -> dict[str, Any]:
    routes = analysis.get("routes") or []
    for route in routes:
        if route.get("route_id") == active_route_id:
            return route
    rec_id = (analysis.get("recommendation") or {}).get("recommended_route_id")
    if rec_id:
        for route in routes:
            if route.get("route_id") == rec_id:
                return route
    return routes[0]


def _find_nearest_checkpoint(route: dict[str, Any], mile_marker: float) -> tuple[int, str | None]:
    checkpoints = route.get("checkpoints") or []
    if not checkpoints:
        return (0, None)
    best = checkpoints[0]
    best_delta = abs(float(best.get("mile_marker", 0.0)) - mile_marker)
    for cp in checkpoints[1:]:
        delta = abs(float(cp.get("mile_marker", 0.0)) - mile_marker)
        if delta < best_delta:
            best = cp
            best_delta = delta
    risk_obj = best.get("risk") or {}
    return (int(best.get("checkpoint_index", 0)), risk_obj.get("overall_risk"))


def interpolate_position_at_mile(route: dict[str, Any], target_mile: float) -> dict[str, float]:
    """Interpolate WGS84 coordinates along a route polyline at a target milepost."""
    coords = route.get("coordinates") or []
    total_miles = float(route.get("distance_miles") or 0.0)
    if not coords:
        checkpoints = route.get("checkpoints") or []
        first_cp = checkpoints[0] if checkpoints else {}
        return {
            "latitude": float(first_cp.get("latitude", 0.0)),
            "longitude": float(first_cp.get("longitude", 0.0)),
            "mile_marker": 0.0,
        }

    clamped = max(0.0, min(total_miles, float(target_mile)))
    if clamped <= 0.0 or len(coords) == 1:
        return {
            "longitude": float(coords[0][0]),
            "latitude": float(coords[0][1]),
            "mile_marker": 0.0,
        }

    cumulative = 0.0
    for i in range(1, len(coords)):
        lng1, lat1 = float(coords[i - 1][0]), float(coords[i - 1][1])
        lng2, lat2 = float(coords[i][0]), float(coords[i][1])
        seg_miles = _haversine_miles(lat1, lng1, lat2, lng2)
        if cumulative + seg_miles >= clamped and seg_miles > 0.0:
            ratio = (clamped - cumulative) / seg_miles
            return {
                "latitude": round(lat1 + (lat2 - lat1) * ratio, 6),
                "longitude": round(lng1 + (lng2 - lng1) * ratio, 6),
                "mile_marker": round(clamped, 2),
            }
        cumulative += seg_miles

    last_lng, last_lat = float(coords[-1][0]), float(coords[-1][1])
    return {
        "longitude": last_lng,
        "latitude": last_lat,
        "mile_marker": round(total_miles, 2),
    }


def snap_coordinates_to_route(
    route: dict[str, Any],
    latitude: float,
    longitude: float,
) -> dict[str, float]:
    """Snap a GPS coordinate to the closest vertex on the active route polyline."""
    coords = route.get("coordinates") or []
    total_miles = float(route.get("distance_miles") or 0.0)
    if not coords:
        return {"latitude": latitude, "longitude": longitude, "mile_marker": 0.0}

    cumulative = 0.0
    best_dist = float("inf")
    best_mile = 0.0

    for i, coord in enumerate(coords):
        c_lng, c_lat = float(coord[0]), float(coord[1])
        if i > 0:
            prev_lng, prev_lat = float(coords[i - 1][0]), float(coords[i - 1][1])
            cumulative += _haversine_miles(prev_lat, prev_lng, c_lat, c_lng)
        dist = _haversine_miles(latitude, longitude, c_lat, c_lng)
        if dist < best_dist:
            best_dist = dist
            best_mile = cumulative

    clamped_mile = max(0.0, min(total_miles, best_mile))
    return {
        "latitude": round(latitude, 6),
        "longitude": round(longitude, 6),
        "mile_marker": round(clamped_mile, 2),
    }


def build_telemetry_from_position(
    route: dict[str, Any],
    pos: dict[str, float],
    source: str,
    speed_mph: float | None,
    heading_deg: float | None,
    now_iso: str,
) -> dict[str, Any]:
    """Build normalized TruckTelemetry payload from a snapped or interpolated position."""
    raw_total = float(route.get("distance_miles") or 0.0)
    total_miles = max(0.01, raw_total)
    clamped_mile = max(0.0, min(raw_total, float(pos["mile_marker"])))
    progress = round((clamped_mile / total_miles) * 100.0, 1)
    remaining_miles = round(max(0.0, raw_total - clamped_mile), 2)
    duration_seconds = float(route.get("duration_seconds") or 0.0)
    remaining_seconds = max(0, round(duration_seconds * (remaining_miles / total_miles)))
    nearest_index, current_risk = _find_nearest_checkpoint(route, clamped_mile)

    return {
        "latitude": float(pos["latitude"]),
        "longitude": float(pos["longitude"]),
        "mile_marker": round(clamped_mile, 2),
        "progress_percent": progress,
        "remaining_miles": remaining_miles,
        "remaining_duration_seconds": remaining_seconds,
        "speed_mph": speed_mph,
        "heading_deg": heading_deg,
        "source": source,
        "updated_at": now_iso,
        "nearest_checkpoint_index": nearest_index,
        "current_risk": current_risk,
    }


def diff_analysis_for_alerts(
    session_id: str,
    prev_analysis: dict[str, Any],
    next_analysis: dict[str, Any],
    active_route_id: str,
    now_iso: str,
) -> list[dict[str, Any]]:
    """Compare consecutive live route analyses and emit typed operational hazard alerts."""
    alerts: list[dict[str, Any]] = []
    prev_route = _get_active_route(prev_analysis, active_route_id)
    next_route = _get_active_route(next_analysis, active_route_id)

    def make_alert(
        alert_type: str,
        severity: str,
        title: str,
        message: str,
        route_id: str | None = next_route.get("route_id"),
        mile_marker: float | None = None,
    ) -> dict[str, Any]:
        return {
            "id": f"alt-{uuid.uuid4().hex[:8]}",
            "session_id": session_id,
            "type": alert_type,
            "severity": severity,
            "title": title,
            "message": message,
            "route_id": route_id,
            "mile_marker": mile_marker,
            "created_at": now_iso,
            "acknowledged": False,
            "acknowledged_at": None,
        }

    prev_rec = prev_analysis.get("recommendation") or {}
    next_rec = next_analysis.get("recommendation") or {}

    # 1. All corridors unsafe or active corridor escalated to No Travel
    if not prev_rec.get("all_routes_unsafe") and next_rec.get("all_routes_unsafe"):
        alerts.append(
            make_alert(
                "no_travel_detected",
                "critical",
                "All corridors escalated to No Travel",
                "Live Open-Meteo update indicates No Travel conditions across every available "
                "corridor. Delay departure or hold at a safe staging area.",
                route_id=None,
            )
        )
    elif prev_route.get("is_safe_to_travel") and not next_route.get("is_safe_to_travel"):
        first_nt = next(
            (cp for cp in (next_route.get("checkpoints") or []) if (cp.get("risk") or {}).get("is_no_travel")),
            None,
        )
        alerts.append(
            make_alert(
                "no_travel_detected",
                "critical",
                f"Active route flagged No Travel ({next_route.get('summary')})",
                (first_nt.get("risk") or {}).get("reason")
                if first_nt
                else "A checkpoint along the active corridor exceeded safe wind, rain, or snow thresholds.",
                route_id=next_route.get("route_id"),
                mile_marker=first_nt.get("mile_marker") if first_nt else None,
            )
        )

    # 2. Peak risk or Severe/High mileage escalation on active route
    prev_summary = prev_route.get("risk_summary") or {}
    next_summary = next_route.get("risk_summary") or {}
    prev_peak = RISK_ORDER.get(str(prev_summary.get("highest_risk") or ""), 0)
    next_peak = RISK_ORDER.get(str(next_summary.get("highest_risk") or ""), 0)
    severe_delta = round(
        float(next_summary.get("severe_risk_miles", 0.0))
        - float(prev_summary.get("severe_risk_miles", 0.0)),
        1,
    )
    high_delta = round(
        float(next_summary.get("high_risk_miles", 0.0))
        - float(prev_summary.get("high_risk_miles", 0.0)),
        1,
    )

    if next_peak > prev_peak and 3 <= next_peak < 5:
        peak_label = "Severe" if next_summary.get("highest_risk") == "severe" else "High"
        worst_cp = next(
            (
                cp
                for cp in (next_route.get("checkpoints") or [])
                if (cp.get("risk") or {}).get("overall_risk") == next_summary.get("highest_risk")
            ),
            None,
        )
        alerts.append(
            make_alert(
                "weather_escalation",
                "critical" if peak_label == "Severe" else "warning",
                f"Corridor risk escalated to {peak_label}",
                (worst_cp.get("risk") or {}).get("reason")
                if worst_cp
                else f"Forecasted weather along {next_route.get('summary')} increased to {peak_label} risk.",
                route_id=next_route.get("route_id"),
                mile_marker=worst_cp.get("mile_marker") if worst_cp else None,
            )
        )
    elif severe_delta >= 5.0 or high_delta >= 10.0:
        alerts.append(
            make_alert(
                "weather_escalation",
                "critical" if severe_delta >= 5.0 else "warning",
                "Hazardous mileage increased on active route",
                (
                    f"Severe-risk exposure increased by +{severe_delta:.1f} mi on {next_route.get('summary')}."
                    if severe_delta >= 5.0
                    else f"High-risk exposure increased by +{high_delta:.1f} mi on {next_route.get('summary')}."
                ),
                route_id=next_route.get("route_id"),
            )
        )
    elif prev_peak >= 4 and 0 < next_peak < prev_peak:
        alerts.append(
            make_alert(
                "weather_cleared",
                "info",
                "Corridor weather conditions improved",
                f"Peak forecasted risk along {next_route.get('summary')} decreased after the latest Open-Meteo check.",
                route_id=next_route.get("route_id"),
            )
        )

    # 3. Recommended route shifted
    prev_rec_id = prev_rec.get("recommended_route_id")
    next_rec_id = next_rec.get("recommended_route_id")
    if prev_rec_id and next_rec_id and prev_rec_id != next_rec_id:
        new_winner = next(
            (r for r in (next_analysis.get("routes") or []) if r.get("route_id") == next_rec_id),
            None,
        )
        alerts.append(
            make_alert(
                "recommendation_changed",
                "warning",
                f"New safest corridor recommended: {new_winner.get('summary') if new_winner else next_rec_id}",
                str(next_rec.get("recommendation_reason") or "Safety rankings updated after live weather refresh."),
                route_id=new_winner.get("route_id") if new_winner else None,
            )
        )

    return alerts


def summarize_session(session: dict[str, Any]) -> dict[str, Any]:
    """Create compact fleet summary row from a full MonitorSession."""
    analysis = session["analysis"]
    active_route = _get_active_route(analysis, session["active_route_id"])
    trip_params = analysis.get("trip_parameters") or {}
    origin_obj = trip_params.get("origin") or {}
    dest_obj = trip_params.get("destination") or {}
    telemetry = session["telemetry"]
    risk_summary = active_route.get("risk_summary") or {}

    return {
        "session_id": session["session_id"],
        "unit_id": session["unit_id"],
        "status": session["status"],
        "origin_label": origin_obj.get("short_name") or origin_obj.get("label") or "Origin",
        "destination_label": dest_obj.get("short_name") or dest_obj.get("label") or "Destination",
        "active_route_id": active_route["route_id"],
        "active_route_summary": active_route.get("summary") or active_route["route_id"],
        "load_weight_lbs": float(trip_params.get("load_weight_lbs", 0.0)),
        "progress_percent": telemetry["progress_percent"],
        "mile_marker": telemetry["mile_marker"],
        "total_miles": float(active_route.get("distance_miles", 0.0)),
        "remaining_miles": telemetry["remaining_miles"],
        "current_risk": telemetry["current_risk"],
        "highest_corridor_risk": risk_summary.get("highest_risk"),
        "is_safe_to_travel": bool(active_route.get("is_safe_to_travel", True)),
        "unacknowledged_alerts": sum(1 for a in session["alerts"] if not a.get("acknowledged")),
        "last_weather_check_at": session["last_weather_check_at"],
        "next_weather_check_at": session["next_weather_check_at"],
        "refresh_interval_seconds": session["refresh_interval_seconds"],
        "connected_clients": session["connected_clients"],
        "updated_at": session["updated_at"],
    }


def _validate_request_dict(raw_request: Any) -> dict[str, Any]:
    if not isinstance(raw_request, dict):
        raise MonitoringValidationError(
            "A valid trip request payload is required.",
            details={"request": ["request must be an object."]},
        )

    errors: dict[str, list[str]] = {}
    origin = raw_request.get("origin")
    destination = raw_request.get("destination")
    departure_time = raw_request.get("departure_time")
    load_weight = raw_request.get("load_weight_lbs")
    interval = raw_request.get("checkpoint_interval_miles")

    if not origin:
        errors["origin"] = ["origin is required."]
    if not destination:
        errors["destination"] = ["destination is required."]
    if not isinstance(departure_time, str) or not departure_time.strip():
        errors["departure_time"] = ["departure_time ISO timestamp is required."]

    try:
        parsed_weight = float(load_weight)
        if not math.isfinite(parsed_weight) or parsed_weight < 0.0 or parsed_weight > MAX_LOAD_WEIGHT_LBS:
            errors["load_weight_lbs"] = [f"load_weight_lbs must be between 0 and {int(MAX_LOAD_WEIGHT_LBS)}."]
    except (TypeError, ValueError):
        parsed_weight = 0.0
        errors["load_weight_lbs"] = ["load_weight_lbs must be a valid number."]

    try:
        parsed_interval = int(interval)
        if parsed_interval not in SUPPORTED_CHECKPOINT_INTERVALS:
            errors["checkpoint_interval_miles"] = ["checkpoint_interval_miles must be 10, 25, or 50."]
    except (TypeError, ValueError):
        parsed_interval = 25
        errors["checkpoint_interval_miles"] = ["checkpoint_interval_miles must be 10, 25, or 50."]

    if errors:
        raise MonitoringValidationError("One or more trip request parameters are invalid.", details=errors)

    return {
        "origin": origin,
        "destination": destination,
        "departure_time": departure_time.strip(),
        "load_weight_lbs": parsed_weight,
        "checkpoint_interval_miles": parsed_interval,
    }


class TripMonitorManager:
    """Thread-safe, server-authoritative real-time trip monitoring state machine."""

    def __init__(
        self,
        analyze_trip_fn: TripAnalyzerFn,
        *,
        enable_scheduled_timers: bool = True,
    ) -> None:
        self._analyze_trip_fn = analyze_trip_fn
        self._enable_scheduled_timers = enable_scheduled_timers
        self._lock = threading.RLock()
        self._sessions: dict[str, dict[str, Any]] = {}
        self._timers: dict[str, threading.Timer] = {}
        self._event_listeners: set[EventBroadcastCallback] = set()

    def register_listener(self, listener: EventBroadcastCallback) -> None:
        with self._lock:
            self._event_listeners.add(listener)

    def unregister_listener(self, listener: EventBroadcastCallback) -> None:
        with self._lock:
            self._event_listeners.discard(listener)

    def list_session_summaries(self) -> list[dict[str, Any]]:
        with self._lock:
            ordered = sorted(
                self._sessions.values(),
                key=lambda s: s["updated_at"],
                reverse=True,
            )
            return [summarize_session(s) for s in ordered]

    def get_session(self, session_id: str) -> dict[str, Any] | None:
        with self._lock:
            session = self._sessions.get(session_id)
            return copy.deepcopy(session) if session is not None else None

    def get_active_count(self) -> int:
        with self._lock:
            return sum(1 for s in self._sessions.values() if s["status"] == "active")

    def set_connected_clients(self, session_id: str, count: int) -> None:
        with self._lock:
            session = self._sessions.get(session_id)
            if session is None:
                return
            session["connected_clients"] = max(0, int(count))
            fleet_payload = self._build_fleet_event_locked()
        self._emit(None, fleet_payload)

    def create_session(
        self,
        *,
        request_payload: dict[str, Any],
        unit_id: str | None = None,
        active_route_id: str | None = None,
        refresh_interval_seconds: int = 300,
        analysis: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        validated_req = _validate_request_dict(request_payload)

        if refresh_interval_seconds not in ALLOWED_REFRESH_INTERVALS:
            raise MonitoringValidationError(
                "Invalid refresh_interval_seconds.",
                details={"refresh_interval_seconds": ["Must be 60, 300, or 900 seconds."]},
            )

        raw_unit = (unit_id or "").strip()
        resolved_unit = raw_unit[:32] if raw_unit else f"UNIT-{random.randint(100, 999)}"

        resolved_analysis = (
            copy.deepcopy(analysis)
            if isinstance(analysis, dict) and (analysis.get("routes") or [])
            else self._analyze_trip_fn(validated_req)
        )

        routes = resolved_analysis.get("routes") or []
        if not routes:
            raise MonitoringValidationError(
                "No routes available to monitor.",
                details={"analysis": ["At least one route is required to start live monitoring."]},
            )

        default_route_id = (
            active_route_id
            or (resolved_analysis.get("recommendation") or {}).get("recommended_route_id")
            or routes[0]["route_id"]
        )
        active_route = _get_active_route(resolved_analysis, default_route_id)

        now = _utc_now()
        now_iso = _to_iso_z(now)
        next_check_iso = _to_iso_z(now + timedelta(seconds=refresh_interval_seconds))
        session_id = f"mon-{uuid.uuid4().hex[:10]}"

        origin_pos = interpolate_position_at_mile(active_route, 0.0)
        telemetry = build_telemetry_from_position(active_route, origin_pos, "origin", 0.0, None, now_iso)

        trip_params = resolved_analysis.get("trip_parameters") or {}
        origin_short = (trip_params.get("origin") or {}).get("short_name") or "Origin"
        dest_short = (trip_params.get("destination") or {}).get("short_name") or "Destination"

        initial_alerts: list[dict[str, Any]] = [
            {
                "id": f"alt-{uuid.uuid4().hex[:8]}",
                "session_id": session_id,
                "type": "session_started",
                "severity": "info" if active_route.get("is_safe_to_travel") else "critical",
                "title": f"Live monitoring active for {resolved_unit}",
                "message": (
                    f"Tracking {origin_short} → {dest_short} via {active_route.get('summary')}. "
                    f"Live Open-Meteo re-checks every {round(refresh_interval_seconds / 60)} min."
                ),
                "route_id": active_route["route_id"],
                "mile_marker": 0.0,
                "created_at": now_iso,
                "acknowledged": False,
                "acknowledged_at": None,
            }
        ]

        if not active_route.get("is_safe_to_travel"):
            first_nt = next(
                (cp for cp in (active_route.get("checkpoints") or []) if (cp.get("risk") or {}).get("is_no_travel")),
                None,
            )
            initial_alerts.insert(
                0,
                {
                    "id": f"alt-{uuid.uuid4().hex[:8]}",
                    "session_id": session_id,
                    "type": "no_travel_detected",
                    "severity": "critical",
                    "title": "Active corridor currently contains No Travel conditions",
                    "message": (
                        (first_nt.get("risk") or {}).get("reason")
                        if first_nt
                        else "Weather conditions exceed safe commercial operating limits."
                    ),
                    "route_id": active_route["route_id"],
                    "mile_marker": first_nt.get("mile_marker") if first_nt else None,
                    "created_at": now_iso,
                    "acknowledged": False,
                    "acknowledged_at": None,
                },
            )

        session: dict[str, Any] = {
            "session_id": session_id,
            "unit_id": resolved_unit,
            "status": "active",
            "created_at": now_iso,
            "updated_at": now_iso,
            "last_weather_check_at": now_iso,
            "next_weather_check_at": next_check_iso,
            "refresh_interval_seconds": refresh_interval_seconds,
            "refresh_count": 1,
            "active_route_id": active_route["route_id"],
            "request": validated_req,
            "telemetry": telemetry,
            "analysis": resolved_analysis,
            "alerts": initial_alerts,
            "connected_clients": 0,
        }

        with self._lock:
            if len(self._sessions) >= MAX_ACTIVE_SESSIONS:
                stopped_id = next(
                    (sid for sid, s in self._sessions.items() if s["status"] == "stopped"),
                    None,
                )
                evict_id = stopped_id or next(iter(self._sessions))
                self._clear_timer_locked(evict_id)
                self._sessions.pop(evict_id, None)

            self._sessions[session_id] = session
            self._schedule_next_refresh_locked(session_id)
            snapshot = copy.deepcopy(session)
            fleet_event = self._build_fleet_event_locked()

        self._emit(None, fleet_event)
        return snapshot

    def update_telemetry(
        self,
        session_id: str,
        *,
        latitude: float | None = None,
        longitude: float | None = None,
        mile_marker: float | None = None,
        speed_mph: float | None = None,
        heading_deg: float | None = None,
        source: str = "checkin",
    ) -> dict[str, Any]:
        if source not in {"gps", "checkin"}:
            raise MonitoringValidationError(
                "Invalid telemetry source.",
                details={"source": ["source must be 'gps' or 'checkin'."]},
            )

        with self._lock:
            session = self._require_session_locked(session_id)
            if session["status"] != "active":
                raise MonitoringValidationError(
                    "Cannot update telemetry on a stopped session.",
                    details={"session_id": ["Monitoring session is already stopped."]},
                )

            route = _get_active_route(session["analysis"], session["active_route_id"])
            now_iso = _to_iso_z(_utc_now())

            if latitude is not None and longitude is not None:
                if (
                    not math.isfinite(latitude)
                    or not math.isfinite(longitude)
                    or not (-90.0 <= latitude <= 90.0)
                    or not (-180.0 <= longitude <= 180.0)
                ):
                    raise MonitoringValidationError(
                        "Invalid GPS coordinates.",
                        details={"coordinates": ["Latitude must be [-90, 90] and longitude must be [-180, 180]."]},
                    )
                pos = snap_coordinates_to_route(route, float(latitude), float(longitude))
            elif mile_marker is not None:
                if not math.isfinite(mile_marker) or mile_marker < 0.0:
                    raise MonitoringValidationError(
                        "Invalid mile_marker.",
                        details={"mile_marker": ["mile_marker must be a non-negative number."]},
                    )
                pos = interpolate_position_at_mile(route, float(mile_marker))
            else:
                raise MonitoringValidationError(
                    "Provide either latitude/longitude or mile_marker.",
                    details={"telemetry": ["Missing position payload."]},
                )

            norm_speed = (
                round(min(100.0, float(speed_mph)), 1)
                if speed_mph is not None and math.isfinite(speed_mph) and speed_mph >= 0.0
                else None
            )
            norm_heading = (
                round(((float(heading_deg) % 360.0) + 360.0) % 360.0, 0)
                if heading_deg is not None and math.isfinite(heading_deg)
                else None
            )

            prev_risk = session["telemetry"].get("current_risk")
            telemetry = build_telemetry_from_position(
                route, pos, source, norm_speed, norm_heading, now_iso
            )
            session["telemetry"] = telemetry
            session["updated_at"] = now_iso

            raised_alert: dict[str, Any] | None = None
            entered_order = RISK_ORDER.get(str(telemetry.get("current_risk") or ""), 0)
            prev_order = RISK_ORDER.get(str(prev_risk or ""), 0)

            if entered_order >= 3 and entered_order > prev_order:
                checkpoints = route.get("checkpoints") or []
                idx = telemetry["nearest_checkpoint_index"]
                cp = checkpoints[idx] if 0 <= idx < len(checkpoints) else None
                cp_risk = (cp.get("risk") or {}) if cp else {}
                current_risk = telemetry["current_risk"]
                raised_alert = {
                    "id": f"alt-{uuid.uuid4().hex[:8]}",
                    "session_id": session_id,
                    "type": "no_travel_detected" if current_risk == "no_travel" else "weather_escalation",
                    "severity": "critical" if current_risk in {"no_travel", "severe"} else "warning",
                    "title": (
                        f"{session['unit_id']} entered "
                        f"{cp_risk.get('overall_risk_label') or current_risk} zone "
                        f"at Mile {telemetry['mile_marker']:.1f}"
                    ),
                    "message": cp_risk.get("reason") or "Elevated weather risk at current truck position.",
                    "route_id": route["route_id"],
                    "mile_marker": telemetry["mile_marker"],
                    "created_at": now_iso,
                    "acknowledged": False,
                    "acknowledged_at": None,
                }
                self._prepend_alerts_locked(session, [raised_alert])

            payload: dict[str, Any] = {
                "session_id": session_id,
                "telemetry": copy.deepcopy(telemetry),
                "updated_at": now_iso,
            }
            if raised_alert is not None:
                payload["alert"] = copy.deepcopy(raised_alert)

            session_event = {"event": "monitor:telemetry_updated", "payload": payload}
            fleet_event = self._build_fleet_event_locked()
            snapshot = copy.deepcopy(session)

        self._emit(session_id, session_event)
        self._emit(None, fleet_event)
        return snapshot

    def select_active_route(self, session_id: str, route_id: str) -> dict[str, Any]:
        with self._lock:
            session = self._require_session_locked(session_id)
            matching = next(
                (r for r in (session["analysis"].get("routes") or []) if r.get("route_id") == route_id),
                None,
            )
            if matching is None:
                raise MonitoringValidationError(
                    "Route ID not found in monitored session.",
                    details={"route_id": ["Unknown route_id for this session."]},
                )

            now_iso = _to_iso_z(_utc_now())
            session["active_route_id"] = matching["route_id"]
            snapped = interpolate_position_at_mile(matching, float(session["telemetry"]["mile_marker"]))
            session["telemetry"] = build_telemetry_from_position(
                matching,
                snapped,
                session["telemetry"]["source"],
                session["telemetry"]["speed_mph"],
                session["telemetry"]["heading_deg"],
                now_iso,
            )
            session["updated_at"] = now_iso
            snapshot = copy.deepcopy(session)
            session_event = {"event": "monitor:session_state", "payload": {"session": snapshot}}
            fleet_event = self._build_fleet_event_locked()

        self._emit(session_id, session_event)
        self._emit(None, fleet_event)
        return snapshot

    def refresh_session_weather(self, session_id: str) -> dict[str, Any]:
        with self._lock:
            session = self._require_session_locked(session_id)
            if session["status"] != "active":
                raise MonitoringValidationError(
                    "Monitoring session is stopped.",
                    details={"session_id": ["Cannot refresh a stopped monitoring session."]},
                )
            req_copy = copy.deepcopy(session["request"])

        # Perform network-bound analysis outside the lock
        next_analysis = self._analyze_trip_fn(req_copy)

        with self._lock:
            session = self._require_session_locked(session_id)
            if session["status"] != "active":
                raise MonitoringValidationError(
                    "Monitoring session is stopped.",
                    details={"session_id": ["Cannot refresh a stopped monitoring session."]},
                )

            prev_analysis = session["analysis"]
            now = _utc_now()
            now_iso = _to_iso_z(now)
            next_check_iso = _to_iso_z(now + timedelta(seconds=session["refresh_interval_seconds"]))

            new_alerts = diff_analysis_for_alerts(
                session_id,
                prev_analysis,
                next_analysis,
                session["active_route_id"],
                now_iso,
            )

            session["analysis"] = next_analysis
            session["last_weather_check_at"] = now_iso
            session["next_weather_check_at"] = next_check_iso
            session["refresh_count"] += 1
            session["updated_at"] = now_iso

            route = _get_active_route(next_analysis, session["active_route_id"])
            session["active_route_id"] = route["route_id"]
            snapped = interpolate_position_at_mile(route, float(session["telemetry"]["mile_marker"]))
            session["telemetry"] = build_telemetry_from_position(
                route,
                snapped,
                session["telemetry"]["source"],
                session["telemetry"]["speed_mph"],
                session["telemetry"]["heading_deg"],
                now_iso,
            )

            if new_alerts:
                self._prepend_alerts_locked(session, new_alerts)

            self._schedule_next_refresh_locked(session_id)

            snapshot = copy.deepcopy(session)
            alerts_copy = copy.deepcopy(new_alerts)
            session_event = {
                "event": "monitor:weather_refreshed",
                "payload": {
                    "session_id": session_id,
                    "last_weather_check_at": snapshot["last_weather_check_at"],
                    "next_weather_check_at": snapshot["next_weather_check_at"],
                    "refresh_count": snapshot["refresh_count"],
                    "analysis": snapshot["analysis"],
                    "telemetry": snapshot["telemetry"],
                    "new_alerts": alerts_copy,
                },
            }
            fleet_event = self._build_fleet_event_locked()

        self._emit(session_id, session_event)
        self._emit(None, fleet_event)
        return {"session": snapshot, "new_alerts": alerts_copy}

    def acknowledge_alert(self, session_id: str, alert_id: str) -> dict[str, Any]:
        session_event: dict[str, Any] | None = None
        fleet_event: dict[str, Any] | None = None
        with self._lock:
            session = self._require_session_locked(session_id)
            alert = next((a for a in session["alerts"] if a["id"] == alert_id), None)
            if alert is None:
                raise MonitoringNotFoundError("Alert not found.", code="ALERT_NOT_FOUND", status_code=404)

            if not alert["acknowledged"]:
                now_iso = _to_iso_z(_utc_now())
                alert["acknowledged"] = True
                alert["acknowledged_at"] = now_iso
                session["updated_at"] = now_iso
                session_event = {
                    "event": "monitor:alert_acknowledged",
                    "payload": {
                        "session_id": session_id,
                        "alert_id": alert_id,
                        "acknowledged_at": now_iso,
                    },
                }
                fleet_event = self._build_fleet_event_locked()
            snapshot = copy.deepcopy(session)

        if session_event is not None:
            self._emit(session_id, session_event)
        if fleet_event is not None:
            self._emit(None, fleet_event)
        return snapshot

    def stop_session(self, session_id: str) -> dict[str, Any]:
        session_event: dict[str, Any] | None = None
        fleet_event: dict[str, Any] | None = None
        with self._lock:
            session = self._require_session_locked(session_id)
            self._clear_timer_locked(session_id)
            if session["status"] != "stopped":
                now_iso = _to_iso_z(_utc_now())
                session["status"] = "stopped"
                session["next_weather_check_at"] = None
                session["updated_at"] = now_iso
                session_event = {
                    "event": "monitor:session_stopped",
                    "payload": {
                        "session_id": session_id,
                        "stopped_at": now_iso,
                    },
                }
                fleet_event = self._build_fleet_event_locked()
            snapshot = copy.deepcopy(session)

        if session_event is not None:
            self._emit(session_id, session_event)
        if fleet_event is not None:
            self._emit(None, fleet_event)
        return snapshot

    def dispose(self) -> None:
        with self._lock:
            for timer in self._timers.values():
                timer.cancel()
            self._timers.clear()
            self._sessions.clear()
            self._event_listeners.clear()

    def _require_session_locked(self, session_id: str) -> dict[str, Any]:
        session = self._sessions.get(session_id)
        if session is None:
            raise MonitoringNotFoundError(
                f'Monitoring session "{session_id}" was not found.',
                code="SESSION_NOT_FOUND",
                status_code=404,
            )
        return session

    def _prepend_alerts_locked(self, session: dict[str, Any], new_alerts: list[dict[str, Any]]) -> None:
        existing_ids = {a["id"] for a in session["alerts"]}
        unique = [a for a in new_alerts if a["id"] not in existing_ids]
        session["alerts"] = (unique + session["alerts"])[:MAX_ALERTS_PER_SESSION]

    def _build_fleet_event_locked(self) -> dict[str, Any]:
        ordered = sorted(self._sessions.values(), key=lambda s: s["updated_at"], reverse=True)
        return {
            "event": "monitor:fleet_snapshot",
            "payload": {"sessions": [summarize_session(s) for s in ordered]},
        }

    def _schedule_next_refresh_locked(self, session_id: str) -> None:
        self._clear_timer_locked(session_id)
        if not self._enable_scheduled_timers:
            return
        session = self._sessions.get(session_id)
        if session is None or session["status"] != "active":
            return

        def _run_refresh() -> None:
            try:
                self.refresh_session_weather(session_id)
            except Exception as exc:  # noqa: BLE001
                with self._lock:
                    current = self._sessions.get(session_id)
                    if current is None or current["status"] != "active":
                        return
                    self._schedule_next_refresh_locked(session_id)
                self._emit(
                    session_id,
                    {
                        "event": "monitor:error",
                        "payload": {
                            "code": "WEATHER_REFRESH_FAILED",
                            "detail": str(exc) or "Scheduled live weather refresh failed.",
                        },
                    },
                )

        timer = threading.Timer(float(session["refresh_interval_seconds"]), _run_refresh)
        timer.daemon = True
        timer.start()
        self._timers[session_id] = timer

    def _clear_timer_locked(self, session_id: str) -> None:
        existing = self._timers.pop(session_id, None)
        if existing is not None:
            existing.cancel()

    def _emit(self, session_id: str | None, event: dict[str, Any]) -> None:
        with self._lock:
            listeners = list(self._event_listeners)
        for listener in listeners:
            try:
                listener(session_id, event)
            except Exception:  # noqa: BLE001
                continue
