import { InvalidRouteGeometryError, InvalidTimestampError } from './errors.ts';
import type { EtaMethod, RouteCheckpoint } from './types.ts';

const EARTH_RADIUS_MILES = 3958.7613;
const ENDPOINT_MERGE_TOLERANCE_MILES = 0.5;
export const FORECAST_HORIZON_HOURS = 48;

const SEGMENT_ETA_NOTE =
  "Checkpoint ETAs are interpolated from per-segment highway travel durations along the route geometry starting at the user's departure time.";
const PROPORTIONAL_ETA_NOTE =
  'Checkpoint ETAs are estimated proportionally from cumulative route distance and total driving duration (assuming uniform average speed between origin and destination).';

export function haversineMiles(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const phi1 = toRad(lat1);
  const phi2 = toRad(lat2);
  const dPhi = toRad(lat2 - lat1);
  const dLambda = toRad(lng2 - lng1);
  const h =
    Math.sin(dPhi / 2) ** 2 + Math.cos(phi1) * Math.cos(phi2) * Math.sin(dLambda / 2) ** 2;
  return 2 * EARTH_RADIUS_MILES * Math.asin(Math.min(1, Math.sqrt(h)));
}

export interface SampleCheckpointsResult {
  checkpoints: RouteCheckpoint[];
  etaMethod: EtaMethod;
  etaNote: string;
  totalGeometryMiles: number;
}

/**
 * Samples checkpoints every 10 / 25 / 50 miles along a GeoJSON LineString ([lng, lat]),
 * always including origin (mile 0) and destination, with ETA at every checkpoint.
 */
export function sampleRouteCheckpoints(params: {
  coordinates: [number, number][];
  durationSeconds: number;
  departureTime: Date;
  intervalMiles: 10 | 25 | 50;
  segmentDurations?: number[];
}): SampleCheckpointsResult {
  const { coordinates, durationSeconds, departureTime, intervalMiles, segmentDurations } = params;

  if (!Array.isArray(coordinates) || coordinates.length < 2) {
    throw new InvalidRouteGeometryError('Route geometry must contain at least 2 coordinate pairs.');
  }
  if (![10, 25, 50].includes(intervalMiles)) {
    throw new InvalidRouteGeometryError('Checkpoint interval must be 10, 25, or 50 miles.');
  }
  if (!Number.isFinite(durationSeconds) || durationSeconds < 0) {
    throw new InvalidRouteGeometryError('Route duration must be a non-negative finite number.');
  }
  if (!(departureTime instanceof Date) || Number.isNaN(departureTime.getTime())) {
    throw new InvalidTimestampError('departure_time must be a valid ISO-8601 timestamp.');
  }

  for (const pair of coordinates) {
    const [lng, lat] = pair;
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      throw new InvalidRouteGeometryError('Route geometry contains out-of-range coordinates.');
    }
  }

  const segmentCount = coordinates.length - 1;
  const cumulativeMiles: number[] = [0];
  for (let i = 0; i < segmentCount; i += 1) {
    const [lng1, lat1] = coordinates[i];
    const [lng2, lat2] = coordinates[i + 1];
    cumulativeMiles.push(cumulativeMiles[i] + haversineMiles(lat1, lng1, lat2, lng2));
  }
  const totalMiles = cumulativeMiles[segmentCount];

  const validSegmentDurations =
    Array.isArray(segmentDurations) &&
    segmentDurations.length === segmentCount &&
    segmentDurations.reduce((acc, d) => acc + Math.max(0, d), 0) > 0;

  const cumulativeSeconds: number[] = [0];
  let etaMethod: EtaMethod;
  let etaNote: string;

  if (validSegmentDurations && segmentDurations) {
    const rawTotal = segmentDurations.reduce((acc, d) => acc + Math.max(0, d), 0);
    const scale = rawTotal > 0 ? durationSeconds / rawTotal : 1;
    for (let i = 0; i < segmentCount; i += 1) {
      cumulativeSeconds.push(cumulativeSeconds[i] + Math.max(0, segmentDurations[i]) * scale);
    }
    etaMethod = 'segment_duration_interpolation';
    etaNote = SEGMENT_ETA_NOTE;
  } else {
    for (let i = 0; i < segmentCount; i += 1) {
      const segMiles = cumulativeMiles[i + 1] - cumulativeMiles[i];
      const segSec = totalMiles > 0 ? (segMiles / totalMiles) * durationSeconds : 0;
      cumulativeSeconds.push(cumulativeSeconds[i] + segSec);
    }
    etaMethod = 'proportional_distance_duration';
    etaNote = PROPORTIONAL_ETA_NOTE;
  }

  const targets: Array<{ mile: number; isOrigin: boolean; isDestination: boolean }> = [
    { mile: 0, isOrigin: true, isDestination: totalMiles === 0 },
  ];

  if (totalMiles > 0) {
    let nextMile: number = intervalMiles;
    while (nextMile < totalMiles - ENDPOINT_MERGE_TOLERANCE_MILES) {
      targets.push({ mile: nextMile, isOrigin: false, isDestination: false });
      nextMile += intervalMiles;
    }
    targets.push({ mile: totalMiles, isOrigin: false, isDestination: true });
  }

  const interpolated: Array<{
    mile: number;
    lat: number;
    lng: number;
    elapsed: number;
    isOrigin: boolean;
    isDestination: boolean;
  }> = [];

  let segIdx = 0;
  for (const target of targets) {
    let lng: number;
    let lat: number;
    let elapsed: number;

    if (target.isOrigin) {
      [lng, lat] = coordinates[0];
      elapsed = 0;
    } else if (target.isDestination) {
      [lng, lat] = coordinates[coordinates.length - 1];
      elapsed = durationSeconds;
    } else {
      while (segIdx < segmentCount - 1 && cumulativeMiles[segIdx + 1] < target.mile) {
        segIdx += 1;
      }
      const segStart = cumulativeMiles[segIdx];
      const segEnd = cumulativeMiles[segIdx + 1];
      const segLen = segEnd - segStart;
      const fraction = segLen > 0 ? Math.max(0, Math.min(1, (target.mile - segStart) / segLen)) : 0;

      const [lng1, lat1] = coordinates[segIdx];
      const [lng2, lat2] = coordinates[segIdx + 1];
      lng = lng1 + fraction * (lng2 - lng1);
      lat = lat1 + fraction * (lat2 - lat1);

      const sec1 = cumulativeSeconds[segIdx];
      const sec2 = cumulativeSeconds[segIdx + 1];
      elapsed = sec1 + fraction * (sec2 - sec1);
    }

    interpolated.push({
      mile: target.mile,
      lat,
      lng,
      elapsed,
      isOrigin: target.isOrigin,
      isDestination: target.isDestination,
    });
  }

  const checkpoints: RouteCheckpoint[] = interpolated.map((pt, idx) => {
    let spanMiles: number;
    if (interpolated.length === 1) {
      spanMiles = totalMiles;
    } else if (idx === 0) {
      spanMiles = (interpolated[1].mile - pt.mile) / 2;
    } else if (idx === interpolated.length - 1) {
      spanMiles = (pt.mile - interpolated[idx - 1].mile) / 2;
    } else {
      spanMiles = (interpolated[idx + 1].mile - interpolated[idx - 1].mile) / 2;
    }

    const eta = new Date(departureTime.getTime() + pt.elapsed * 1000);
    const hoursFromDeparture = pt.elapsed / 3600;
    const round6 = (v: number) => Math.round(v * 1_000_000) / 1_000_000;

    return {
      checkpoint_index: idx,
      mile_marker: Math.round(pt.mile * 100) / 100,
      segment_miles: Math.round(Math.max(0, spanMiles) * 100) / 100,
      latitude: round6(pt.lat),
      longitude: round6(pt.lng),
      coordinates: [round6(pt.lng), round6(pt.lat)],
      elapsed_seconds: Math.round(pt.elapsed * 10) / 10,
      estimated_arrival_time: eta.toISOString(),
      hours_from_departure: Math.round(hoursFromDeparture * 100) / 100,
      within_48h_horizon: hoursFromDeparture >= 0 && hoursFromDeparture <= FORECAST_HORIZON_HOURS,
      is_origin: pt.isOrigin,
      is_destination: pt.isDestination,
    };
  });

  return {
    checkpoints,
    etaMethod,
    etaNote,
    totalGeometryMiles: totalMiles,
  };
}
