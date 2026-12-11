import { describe, expect, it } from 'vitest';
import {
  APP_CONFIG,
  LOAD_ESCALATION_RULES,
  RECOMMENDATION_PRIORITIES,
  WEATHER_THRESHOLD_RULES,
} from '../config/appConfig';
import { normalizeApiError } from '../services/httpClient';
import { formatMiles, formatWeightLbs } from '../utils/formatters';

describe('RouteWise central configuration', () => {
  it('defines the required sampling intervals and 48h forecast horizon', () => {
    expect(APP_CONFIG.routing.supportedIntervalsMiles).toEqual([10, 25, 50]);
    expect(APP_CONFIG.routing.maxAlternatives).toBe(3);
    expect(APP_CONFIG.routing.heatmapForecastHours).toBe(48);
  });

  it('encodes all three Spotter weather categories and load escalation rules', () => {
    expect(WEATHER_THRESHOLD_RULES.map((r) => r.condition)).toEqual(['Wind', 'Rain', 'Snow']);
    expect(LOAD_ESCALATION_RULES).toHaveLength(3);
    expect(RECOMMENDATION_PRIORITIES).toHaveLength(4);
  });
});

describe('API error normalization and formatters', () => {
  it('normalizes plain Error instances into structured ApiError objects', () => {
    const normalized = normalizeApiError(new Error('Service temporarily unavailable'));
    expect(normalized).toEqual({
      status: 0,
      code: 'CLIENT_ERROR',
      message: 'Service temporarily unavailable',
    });
  });

  it('formats freight weight and route distances consistently', () => {
    expect(formatWeightLbs(42500)).toBe('42,500 lb');
    expect(formatMiles(124.46)).toBe('124.5 mi');
  });
});
