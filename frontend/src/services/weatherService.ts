import { apiPost } from './httpClient';
import type { RouteGenerationRequest } from '../types/routing';
import type { CheckpointWeatherRequest, RouteWeatherResponse } from '../types/weather';

export async function fetchRoutesWithWeather(
  payload: RouteGenerationRequest,
  signal?: AbortSignal,
): Promise<RouteWeatherResponse> {
  return apiPost<RouteWeatherResponse, RouteGenerationRequest>('/routes/weather/', payload, {
    signal,
  });
}

export async function fetchCheckpointsWeather(
  payload: CheckpointWeatherRequest,
  signal?: AbortSignal,
): Promise<Record<string, unknown>> {
  return apiPost<Record<string, unknown>, CheckpointWeatherRequest>(
    '/weather/checkpoints/',
    payload,
    { signal },
  );
}
