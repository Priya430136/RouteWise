import { apiPost } from './httpClient';
import type {
  LocationValidationResponse,
  RouteGenerationRequest,
  RouteGenerationResponse,
} from '../types/routing';

export async function validateLocation(
  query: string,
  limit = 5,
  signal?: AbortSignal,
): Promise<LocationValidationResponse> {
  return apiPost<LocationValidationResponse>('/locations/validate/', { query, limit }, { signal });
}

export async function generateRoutes(
  payload: RouteGenerationRequest,
  signal?: AbortSignal,
): Promise<RouteGenerationResponse> {
  return apiPost<RouteGenerationResponse, RouteGenerationRequest>('/routes/generate/', payload, {
    signal,
  });
}
