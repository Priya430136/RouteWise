import { apiDelete, apiGet, apiPost } from './httpClient';
import type { RouteAnalysisResponse } from '../types/analysis';
import type { RouteGenerationRequest } from '../types/routing';

export interface PersistedTripApiRecord {
  id: string;
  saved_at: string;
  request: RouteGenerationRequest;
  response: RouteAnalysisResponse;
}

export interface PersistedTripsListResponse {
  count: number;
  trips: PersistedTripApiRecord[];
}

export async function analyzeTripRoutes(
  payload: RouteGenerationRequest,
  signal?: AbortSignal,
): Promise<RouteAnalysisResponse> {
  return apiPost<RouteAnalysisResponse, RouteGenerationRequest>('/routes/analyze/', payload, {
    signal,
  });
}

export async function listPersistedTrips(
  limit = 20,
  signal?: AbortSignal,
): Promise<PersistedTripsListResponse> {
  return apiGet<PersistedTripsListResponse>('/trips/', {
    params: { limit },
    signal,
  });
}

export async function deletePersistedTrip(tripId: string): Promise<{ deleted: boolean; id: string }> {
  return apiDelete<{ deleted: boolean; id: string }>(`/trips/${encodeURIComponent(tripId)}/`);
}

export async function clearPersistedTrips(): Promise<{ deleted_count: number }> {
  return apiDelete<{ deleted_count: number }>('/trips/');
}
