"""
Route geometry checkpoint sampler and ETA estimator.

ETA Approximation Documentation:
- When the routing provider returns per-segment duration annotations matching the
  polyline vertex count (`len(segment_durations) == len(coordinates) - 1`), ETA is
  interpolated cumulatively along actual segment travel durations (scaled gently to
  match total route duration so local speed limits and urban slowdowns are preserved).
- When per-segment duration annotations are absent, ETA falls back to proportional
  distance-to-duration estimation:
      elapsed_seconds = (checkpoint_miles / total_route_miles) * total_duration_seconds
  This assumes constant average speed along the corridor and is explicitly disclosed
  in the API response (`eta_estimation_method` and `eta_approximation_note`).
"""

from __future__ import annotations

import math
from datetime import datetime, timedelta, timezone
from typing import Sequence

from apps.weather.domain import EtaMethod, RouteCheckpoint
from apps.weather.exceptions import InvalidRouteGeometryError, InvalidTimestampError

EARTH_RADIUS_MILES = 3958.7613
ENDPOINT_MERGE_TOLERANCE_MILES = 0.5
FORECAST_HORIZON_HOURS = 48.0

SEGMENT_ETA_NOTE = (
    "Checkpoint ETAs are interpolated from per-segment highway travel durations along "
    "the route geometry starting at the user's departure time."
)
PROPORTIONAL_ETA_NOTE = (
    "Checkpoint ETAs are estimated proportionally from cumulative route distance and "
    "total driving duration (assuming uniform average speed between origin and destination)."
)


def haversine_miles(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    """Great-circle distance in statute miles between two WGS84 coordinates."""
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlambda = math.radians(lng2 - lng1)
    h = math.sin(dphi / 2) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(dlambda / 2) ** 2
    return 2.0 * EARTH_RADIUS_MILES * math.asin(min(1.0, math.sqrt(h)))


def sample_route_checkpoints(
    *,
    coordinates: Sequence[Sequence[float]],
    duration_seconds: float,
    departure_time: datetime,
    interval_miles: int,
    segment_durations: Sequence[float] | None = None,
) -> tuple[list[RouteCheckpoint], EtaMethod, str, float]:
    """
    Sample route checkpoints every `interval_miles` (10 / 25 / 50) along the actual
    GeoJSON LineString polyline ([lng, lat] pairs), including origin and destination.

    Returns:
        (checkpoints, eta_method, eta_note, total_geometry_miles)
    """
    if len(coordinates) < 2:
        raise InvalidRouteGeometryError("Route geometry must contain at least 2 coordinate pairs.")
    if interval_miles not in (10, 25, 50):
        raise InvalidRouteGeometryError("Checkpoint interval must be 10, 25, or 50 miles.")
    if not math.isfinite(duration_seconds) or duration_seconds < 0:
        raise InvalidRouteGeometryError("Route duration must be a non-negative finite number.")
    if not isinstance(departure_time, datetime):
        raise InvalidTimestampError("departure_time must be a valid datetime.")

    departure_utc = (
        departure_time.replace(tzinfo=timezone.utc)
        if departure_time.tzinfo is None
        else departure_time.astimezone(timezone.utc)
    )

    points: list[tuple[float, float]] = []
    for pair in coordinates:
        if len(pair) < 2:
            raise InvalidRouteGeometryError("Each geometry coordinate must be [longitude, latitude].")
        lng, lat = float(pair[0]), float(pair[1])
        if not (math.isfinite(lat) and math.isfinite(lng) and -90 <= lat <= 90 and -180 <= lng <= 180):
            raise InvalidRouteGeometryError("Route geometry contains out-of-range coordinates.")
        points.append((lng, lat))

    segment_count = len(points) - 1
    cumulative_miles: list[float] = [0.0]
    for i in range(segment_count):
        lng1, lat1 = points[i]
        lng2, lat2 = points[i + 1]
        cumulative_miles.append(cumulative_miles[-1] + haversine_miles(lat1, lng1, lat2, lng2))

    total_miles = cumulative_miles[-1]

    # Determine whether accurate per-segment durations are available
    use_segment_durations = (
        segment_durations is not None
        and len(segment_durations) == segment_count
        and sum(max(0.0, float(d)) for d in segment_durations) > 0.0
    )

    cumulative_seconds: list[float] = [0.0]
    if use_segment_durations and segment_durations is not None:
        raw_total = sum(max(0.0, float(d)) for d in segment_durations)
        scale = (duration_seconds / raw_total) if raw_total > 0 else 1.0
        for d in segment_durations:
            cumulative_seconds.append(cumulative_seconds[-1] + max(0.0, float(d)) * scale)
        eta_method: EtaMethod = "segment_duration_interpolation"
        eta_note = SEGMENT_ETA_NOTE
    else:
        for i in range(segment_count):
            seg_miles = cumulative_miles[i + 1] - cumulative_miles[i]
            seg_sec = (seg_miles / total_miles) * duration_seconds if total_miles > 0 else 0.0
            cumulative_seconds.append(cumulative_seconds[-1] + seg_sec)
        eta_method = "proportional_distance_duration"
        eta_note = PROPORTIONAL_ETA_NOTE

    # Build target mile markers: 0, interval, 2*interval, ..., destination
    targets: list[tuple[float, bool, bool]] = [(0.0, True, total_miles == 0.0)]

    if total_miles > 0.0:
        next_mile = float(interval_miles)
        while next_mile < total_miles - ENDPOINT_MERGE_TOLERANCE_MILES:
            targets.append((next_mile, False, False))
            next_mile += float(interval_miles)
        targets.append((total_miles, False, True))

    # Interpolate position & elapsed travel time for each target mile
    interpolated: list[tuple[float, float, float, float, bool, bool]] = []
    seg_idx = 0

    for target_mile, is_origin, is_destination in targets:
        if is_origin:
            lng, lat = points[0]
            elapsed = 0.0
        elif is_destination:
            lng, lat = points[-1]
            elapsed = duration_seconds
        else:
            while seg_idx < segment_count - 1 and cumulative_miles[seg_idx + 1] < target_mile:
                seg_idx += 1

            seg_start_mi = cumulative_miles[seg_idx]
            seg_end_mi = cumulative_miles[seg_idx + 1]
            seg_len = seg_end_mi - seg_start_mi
            fraction = ((target_mile - seg_start_mi) / seg_len) if seg_len > 0 else 0.0
            fraction = max(0.0, min(1.0, fraction))

            lng1, lat1 = points[seg_idx]
            lng2, lat2 = points[seg_idx + 1]
            lng = lng1 + fraction * (lng2 - lng1)
            lat = lat1 + fraction * (lat2 - lat1)

            sec1 = cumulative_seconds[seg_idx]
            sec2 = cumulative_seconds[seg_idx + 1]
            elapsed = sec1 + fraction * (sec2 - sec1)

        interpolated.append((target_mile, lat, lng, elapsed, is_origin, is_destination))

    # Assign each checkpoint its Voronoi corridor segment weight so sum(segment_miles) == total_miles
    checkpoints: list[RouteCheckpoint] = []
    count = len(interpolated)
    for idx, (mile_marker, lat, lng, elapsed, is_origin, is_destination) in enumerate(interpolated):
        if count == 1:
            span_miles = total_miles
        elif idx == 0:
            span_miles = (interpolated[1][0] - mile_marker) / 2.0
        elif idx == count - 1:
            span_miles = (mile_marker - interpolated[idx - 1][0]) / 2.0
        else:
            span_miles = (interpolated[idx + 1][0] - interpolated[idx - 1][0]) / 2.0

        eta = departure_utc + timedelta(seconds=elapsed)
        hours_from_departure = elapsed / 3600.0
        checkpoints.append(
            RouteCheckpoint(
                checkpoint_index=idx,
                mile_marker=mile_marker,
                segment_miles=max(0.0, span_miles),
                latitude=lat,
                longitude=lng,
                elapsed_seconds=elapsed,
                estimated_arrival_time=eta,
                hours_from_departure=hours_from_departure,
                within_48h_horizon=0.0 <= hours_from_departure <= FORECAST_HORIZON_HOURS,
                is_origin=is_origin,
                is_destination=is_destination,
            )
        )

    return checkpoints, eta_method, eta_note, total_miles
