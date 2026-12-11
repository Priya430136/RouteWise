import { apiGet } from './httpClient';
import type { HealthCheckResponse } from '../types/api';

export async function fetchApiHealth(signal?: AbortSignal): Promise<HealthCheckResponse> {
  return apiGet<HealthCheckResponse>('/health/', { signal });
}
