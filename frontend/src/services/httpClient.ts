import axios, { AxiosError, type AxiosInstance, type AxiosRequestConfig } from 'axios';
import { APP_CONFIG } from '../config/appConfig';
import type { ApiError } from '../types/api';

export function normalizeApiError(error: unknown): ApiError {
  if (axios.isAxiosError(error)) {
    const axiosError = error as AxiosError<{
      detail?: string;
      message?: string;
      code?: string;
      errors?: Record<string, unknown>;
    }>;

    const status = axiosError.response?.status ?? 0;
    const responseData = axiosError.response?.data;

    if (axiosError.code === 'ECONNABORTED') {
      return {
        status: 408,
        code: 'REQUEST_TIMEOUT',
        message: 'The request timed out. Please verify your connection and try again.',
      };
    }

    if (!axiosError.response) {
      return {
        status: 0,
        code: 'NETWORK_ERROR',
        message: 'Unable to reach the RouteWise API server.',
      };
    }

    return {
      status,
      code: responseData?.code ?? `HTTP_${status}`,
      message:
        responseData?.detail ??
        responseData?.message ??
        axiosError.message ??
        'An unexpected server error occurred.',
      details: responseData?.errors,
    };
  }

  if (error instanceof Error) {
    return {
      status: 0,
      code: 'CLIENT_ERROR',
      message: error.message,
    };
  }

  return {
    status: 0,
    code: 'UNKNOWN_ERROR',
    message: 'An unexpected error occurred.',
  };
}

export const httpClient: AxiosInstance = axios.create({
  baseURL: APP_CONFIG.apiBaseUrl,
  timeout: APP_CONFIG.requestTimeoutMs,
  headers: {
    Accept: 'application/json',
    'Content-Type': 'application/json',
  },
});

httpClient.interceptors.response.use(
  (response) => response,
  (error: unknown) => Promise.reject(normalizeApiError(error)),
);

export async function apiGet<T>(url: string, config?: AxiosRequestConfig): Promise<T> {
  const response = await httpClient.get<T>(url, config);
  return response.data;
}

export async function apiPost<TResponse, TBody = unknown>(
  url: string,
  body: TBody,
  config?: AxiosRequestConfig,
): Promise<TResponse> {
  const response = await httpClient.post<TResponse>(url, body, config);
  return response.data;
}

export async function apiDelete<T>(url: string, config?: AxiosRequestConfig): Promise<T> {
  const response = await httpClient.delete<T>(url, config);
  return response.data;
}
