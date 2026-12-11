import { useCallback, useEffect, useState } from 'react';
import { fetchApiHealth } from '../services/healthService';
import type { ApiError, HealthCheckResponse } from '../types/api';

interface UseHealthCheckState {
  data: HealthCheckResponse | null;
  isLoading: boolean;
  error: ApiError | null;
  refresh: () => void;
}

export function useHealthCheck(): UseHealthCheckState {
  const [data, setData] = useState<HealthCheckResponse | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [error, setError] = useState<ApiError | null>(null);
  const [nonce, setNonce] = useState<number>(0);

  const refresh = useCallback(() => {
    setNonce((prev) => prev + 1);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    let isActive = true;

    setIsLoading(true);
    setError(null);

    fetchApiHealth(controller.signal)
      .then((result) => {
        if (!isActive) return;
        setData(result);
      })
      .catch((err: unknown) => {
        if (!isActive || controller.signal.aborted) return;
        setError(err as ApiError);
      })
      .finally(() => {
        if (!isActive) return;
        setIsLoading(false);
      });

    return () => {
      isActive = false;
      controller.abort();
    };
  }, [nonce]);

  return { data, isLoading, error, refresh };
}
