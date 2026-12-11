import { ValidationError } from '../routing/errors.ts';
import type { CheckpointIntervalMiles } from '../routing/types.ts';
import { SUPPORTED_CHECKPOINT_INTERVALS } from '../routing/validation.ts';

export interface ValidatedCheckpointWeatherRequest {
  routeId: string;
  summary: string;
  coordinates: [number, number][];
  distanceMiles: number;
  durationSeconds: number;
  departureTime: Date;
  checkpointIntervalMiles: CheckpointIntervalMiles;
  segmentDurations?: number[];
}

export function validateCheckpointWeatherPayload(
  raw: Record<string, unknown>,
): ValidatedCheckpointWeatherRequest {
  const errors: Record<string, string[]> = {};

  const routeId =
    typeof raw.route_id === 'string' && raw.route_id.trim() ? raw.route_id.trim() : 'route-1';
  const summary =
    typeof raw.summary === 'string' && raw.summary.trim() ? raw.summary.trim() : 'Selected Route';

  const coordinates: [number, number][] = [];
  if (!Array.isArray(raw.coordinates) || raw.coordinates.length < 2) {
    errors.coordinates = ['coordinates must be an array of at least 2 [longitude, latitude] pairs.'];
  } else {
    for (const item of raw.coordinates) {
      if (!Array.isArray(item) || item.length < 2) {
        errors.coordinates = ['Each coordinate must be a [longitude, latitude] pair.'];
        break;
      }
      const lng = Number(item[0]);
      const lat = Number(item[1]);
      if (!Number.isFinite(lng) || !Number.isFinite(lat) || lng < -180 || lng > 180 || lat < -90 || lat > 90) {
        errors.coordinates = ['Coordinates must be finite longitude (-180..180) and latitude (-90..90).'];
        break;
      }
      coordinates.push([lng, lat]);
    }
  }

  let distanceMiles = 0;
  if (raw.distance_miles !== undefined && raw.distance_miles !== '') {
    const parsedDist = Number(raw.distance_miles);
    if (!Number.isFinite(parsedDist) || parsedDist < 0) {
      errors.distance_miles = ['distance_miles must be a non-negative number.'];
    } else {
      distanceMiles = parsedDist;
    }
  }

  let durationSeconds = -1;
  if (raw.duration_seconds === undefined || raw.duration_seconds === null || raw.duration_seconds === '') {
    errors.duration_seconds = ['duration_seconds is required.'];
  } else {
    const parsedDur = Number(raw.duration_seconds);
    if (!Number.isFinite(parsedDur) || parsedDur < 0) {
      errors.duration_seconds = ['duration_seconds must be a non-negative finite number.'];
    } else {
      durationSeconds = parsedDur;
    }
  }

  let departureTime: Date | null = null;
  if (typeof raw.departure_time !== 'string' || !raw.departure_time.trim()) {
    errors.departure_time = ['departure_time must be a valid ISO-8601 date and time string.'];
  } else {
    const parsed = new Date(raw.departure_time);
    if (Number.isNaN(parsed.getTime())) {
      errors.departure_time = ['departure_time must be a valid ISO-8601 date and time string.'];
    } else {
      departureTime = parsed;
    }
  }

  const parsedInterval = Number(raw.checkpoint_interval_miles);
  let checkpointIntervalMiles: CheckpointIntervalMiles | null = null;
  if (
    raw.checkpoint_interval_miles === undefined ||
    !Number.isInteger(parsedInterval) ||
    !(SUPPORTED_CHECKPOINT_INTERVALS as readonly number[]).includes(parsedInterval)
  ) {
    errors.checkpoint_interval_miles = ['Checkpoint interval must be one of: 10, 25, or 50 miles.'];
  } else {
    checkpointIntervalMiles = parsedInterval as CheckpointIntervalMiles;
  }

  let segmentDurations: number[] | undefined;
  if (raw.segment_durations !== undefined) {
    if (!Array.isArray(raw.segment_durations)) {
      errors.segment_durations = ['segment_durations must be an array of non-negative numbers.'];
    } else {
      const parsedSegs: number[] = [];
      for (const d of raw.segment_durations) {
        const num = Number(d);
        if (!Number.isFinite(num) || num < 0) {
          errors.segment_durations = ['segment_durations must contain only non-negative finite numbers.'];
          break;
        }
        parsedSegs.push(num);
      }
      segmentDurations = parsedSegs;
    }
  }

  if (Object.keys(errors).length > 0 || !departureTime || !checkpointIntervalMiles || durationSeconds < 0) {
    throw new ValidationError(errors);
  }

  return {
    routeId,
    summary,
    coordinates,
    distanceMiles,
    durationSeconds,
    departureTime,
    checkpointIntervalMiles,
    segmentDurations,
  };
}
