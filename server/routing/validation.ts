import { ValidationError } from './errors.ts';
import type { CheckpointIntervalMiles, ResolvedLocation } from './types.ts';

export const SUPPORTED_CHECKPOINT_INTERVALS: readonly CheckpointIntervalMiles[] = [10, 25, 50];
export const MAX_LOAD_WEIGHT_LBS = 120_000;

export interface ValidatedLocationQuery {
  query: string;
  limit: number;
}

export type LocationInput = string | ResolvedLocation;

export interface ValidatedRouteRequest {
  origin: LocationInput;
  destination: LocationInput;
  departureTime: Date;
  loadWeightLbs: number;
  checkpointIntervalMiles: CheckpointIntervalMiles;
}

function parseLocationInput(raw: unknown, fieldName: string, errors: Record<string, string[]>): LocationInput | null {
  if (raw === undefined || raw === null) {
    errors[fieldName] = [`${fieldName} is required.`];
    return null;
  }

  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (trimmed.length < 2) {
      errors[fieldName] = ['Location must contain at least 2 characters.'];
      return null;
    }
    if (trimmed.length > 200) {
      errors[fieldName] = ['Location must be 200 characters or fewer.'];
      return null;
    }
    return trimmed;
  }

  if (typeof raw === 'object' && !Array.isArray(raw)) {
    const obj = raw as Record<string, unknown>;
    const rawLat = obj.latitude ?? obj.lat;
    const rawLng = obj.longitude ?? obj.lng;
    const lat = typeof rawLat === 'number' ? rawLat : Number(rawLat);
    const lng = typeof rawLng === 'number' ? rawLng : Number(rawLng);

    if (rawLat === undefined || rawLng === undefined || !Number.isFinite(lat) || !Number.isFinite(lng)) {
      errors[fieldName] = ["Coordinate objects must include numeric 'latitude' and 'longitude'."];
      return null;
    }
    if (lat < -90 || lat > 90) {
      errors[fieldName] = ['Latitude must be between -90 and 90 degrees.'];
      return null;
    }
    if (lng < -180 || lng > 180) {
      errors[fieldName] = ['Longitude must be between -180 and 180 degrees.'];
      return null;
    }

    const label = typeof obj.label === 'string' && obj.label.trim() ? obj.label.trim() : `${lat.toFixed(4)}, ${lng.toFixed(4)}`;
    return {
      id: typeof obj.id === 'string' && obj.id ? obj.id : `coord-${lng.toFixed(5)}-${lat.toFixed(5)}`,
      label,
      short_name: typeof obj.short_name === 'string' && obj.short_name.trim() ? obj.short_name.trim() : label,
      latitude: lat,
      longitude: lng,
      coordinates: [lng, lat],
      place_type: typeof obj.place_type === 'string' && obj.place_type ? obj.place_type : 'coordinate',
    };
  }

  errors[fieldName] = ['Location must be a text address/city or a coordinate object.'];
  return null;
}

export function validateLocationQueryPayload(raw: Record<string, unknown>): ValidatedLocationQuery {
  const errors: Record<string, string[]> = {};
  const queryValue = raw.query ?? raw.q;

  let query = '';
  if (typeof queryValue !== 'string' || queryValue.trim().length < 2) {
    errors.query = ['Location query must contain at least 2 non-whitespace characters.'];
  } else if (queryValue.trim().length > 200) {
    errors.query = ['Location query must be 200 characters or fewer.'];
  } else {
    query = queryValue.trim();
  }

  let limit = 5;
  if (raw.limit !== undefined && raw.limit !== '') {
    const parsedLimit = Number(raw.limit);
    if (!Number.isInteger(parsedLimit) || parsedLimit < 1 || parsedLimit > 10) {
      errors.limit = ['Limit must be an integer between 1 and 10.'];
    } else {
      limit = parsedLimit;
    }
  }

  if (Object.keys(errors).length > 0) {
    throw new ValidationError(errors);
  }

  return { query, limit };
}

export function validateRouteGenerationPayload(raw: Record<string, unknown>): ValidatedRouteRequest {
  const errors: Record<string, string[]> = {};

  const origin = parseLocationInput(raw.origin, 'origin', errors);
  const destination = parseLocationInput(raw.destination, 'destination', errors);

  if (
    typeof origin === 'string' &&
    typeof destination === 'string' &&
    origin.toLowerCase() === destination.toLowerCase()
  ) {
    errors.destination = ['Origin and destination must be different locations.'];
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

  let loadWeightLbs: number | null = null;
  if (raw.load_weight_lbs === undefined || raw.load_weight_lbs === null || raw.load_weight_lbs === '') {
    errors.load_weight_lbs = ['load_weight_lbs is required.'];
  } else {
    const parsedWeight = typeof raw.load_weight_lbs === 'number' ? raw.load_weight_lbs : Number(raw.load_weight_lbs);
    if (!Number.isFinite(parsedWeight)) {
      errors.load_weight_lbs = ['load_weight_lbs must be a valid number.'];
    } else if (parsedWeight < 0 || parsedWeight > MAX_LOAD_WEIGHT_LBS) {
      errors.load_weight_lbs = [`load_weight_lbs must be between 0 and ${MAX_LOAD_WEIGHT_LBS} lb.`];
    } else {
      loadWeightLbs = parsedWeight;
    }
  }

  let checkpointIntervalMiles: CheckpointIntervalMiles | null = null;
  const parsedInterval = Number(raw.checkpoint_interval_miles);
  if (
    raw.checkpoint_interval_miles === undefined ||
    !Number.isInteger(parsedInterval) ||
    !(SUPPORTED_CHECKPOINT_INTERVALS as readonly number[]).includes(parsedInterval)
  ) {
    errors.checkpoint_interval_miles = ['Checkpoint interval must be one of: 10, 25, or 50 miles.'];
  } else {
    checkpointIntervalMiles = parsedInterval as CheckpointIntervalMiles;
  }

  if (Object.keys(errors).length > 0 || !origin || !destination || !departureTime || loadWeightLbs === null || !checkpointIntervalMiles) {
    throw new ValidationError(errors);
  }

  return {
    origin,
    destination,
    departureTime,
    loadWeightLbs,
    checkpointIntervalMiles,
  };
}
