import { ValidationError } from '../routing/errors.ts';
import { MAX_LOAD_WEIGHT_LBS } from '../routing/validation.ts';
import type { CheckpointRiskInput } from './types.ts';

export interface ValidatedRiskEvaluationRequest {
  loadWeightLbs: number;
  checkpoints: CheckpointRiskInput[];
}

function parseOptionalNonNegative(
  value: unknown,
  field: string,
  errors: Record<string, string[]>,
): number | null {
  if (value === undefined || value === null || value === '') return null;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) {
    errors[field] = [`${field} must be a non-negative finite number.`];
    return null;
  }
  return parsed;
}

export function validateRiskEvaluationPayload(
  raw: Record<string, unknown>,
): ValidatedRiskEvaluationRequest {
  const errors: Record<string, string[]> = {};

  let loadWeightLbs = -1;
  if (raw.load_weight_lbs === undefined || raw.load_weight_lbs === null || raw.load_weight_lbs === '') {
    errors.load_weight_lbs = ['load_weight_lbs is required.'];
  } else {
    const parsed = Number(raw.load_weight_lbs);
    if (!Number.isFinite(parsed) || parsed < 0 || parsed > MAX_LOAD_WEIGHT_LBS) {
      errors.load_weight_lbs = [`load_weight_lbs must be between 0 and ${MAX_LOAD_WEIGHT_LBS} lb.`];
    } else {
      loadWeightLbs = parsed;
    }
  }

  const checkpoints: CheckpointRiskInput[] = [];
  if (!Array.isArray(raw.checkpoints) || raw.checkpoints.length === 0) {
    errors.checkpoints = ['checkpoints must be a non-empty array.'];
  } else {
    raw.checkpoints.forEach((item, idx) => {
      if (!item || typeof item !== 'object') {
        errors[`checkpoints[${idx}]`] = ['Each checkpoint must be an object.'];
        return;
      }
      const cp = item as Record<string, unknown>;
      const wind = parseOptionalNonNegative(cp.wind_speed_mph, `checkpoints[${idx}].wind_speed_mph`, errors);
      const rain = parseOptionalNonNegative(cp.rain_in_hr, `checkpoints[${idx}].rain_in_hr`, errors);
      const snow = parseOptionalNonNegative(cp.snow_in_hr, `checkpoints[${idx}].snow_in_hr`, errors);
      const mileMarker = parseOptionalNonNegative(cp.mile_marker, `checkpoints[${idx}].mile_marker`, errors) ?? 0;
      const segmentMiles = parseOptionalNonNegative(cp.segment_miles, `checkpoints[${idx}].segment_miles`, errors) ?? 0;

      checkpoints.push({
        checkpoint_index:
          typeof cp.checkpoint_index === 'number' && Number.isInteger(cp.checkpoint_index) && cp.checkpoint_index >= 0
            ? cp.checkpoint_index
            : idx,
        mile_marker: mileMarker,
        segment_miles: segmentMiles,
        wind_speed_mph: wind,
        rain_in_hr: rain,
        snow_in_hr: snow,
        load_weight_lbs: Math.max(0, loadWeightLbs),
      });
    });
  }

  if (Object.keys(errors).length > 0 || loadWeightLbs < 0) {
    throw new ValidationError(errors, 'One or more risk evaluation parameters are invalid.');
  }

  return { loadWeightLbs, checkpoints };
}
