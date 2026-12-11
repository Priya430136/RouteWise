import { useCallback, useEffect, useRef, useState } from 'react';
import { analyzeTripRoutes } from '../services/analysisService';
import type { RouteAnalysisResponse } from '../types/analysis';
import type { ApiError } from '../types/api';
import type { RouteGenerationRequest } from '../types/routing';

export interface SavedTripRecord {
  id: string;
  savedAt: string;
  request: RouteGenerationRequest;
  response: RouteAnalysisResponse;
}

const STORAGE_KEY = 'routewise_recent_trips_v1';
const MAX_SAVED_TRIPS = 8;

export function loadSavedTrips(): SavedTripRecord[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as SavedTripRecord[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function persistSavedTrip(record: SavedTripRecord): SavedTripRecord[] {
  const existing = loadSavedTrips().filter((item) => item.id !== record.id);
  const next = [record, ...existing].slice(0, MAX_SAVED_TRIPS);
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors gracefully
  }
  return next;
}

export function deleteSavedTrip(id: string): SavedTripRecord[] {
  const next = loadSavedTrips().filter((item) => item.id !== id);
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage errors
  }
  return next;
}

export function clearSavedTrips(): void {
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

interface UseTripAnalysisResult {
  analysis: RouteAnalysisResponse | null;
  lastRequest: RouteGenerationRequest | null;
  selectedRouteId: string | null;
  selectedCheckpointIndex: number | null;
  loading: boolean;
  error: ApiError | null;
  runAnalysis: (request: RouteGenerationRequest) => Promise<void>;
  retry: () => Promise<void>;
  selectRoute: (routeId: string) => void;
  selectCheckpoint: (checkpointIndex: number | null) => void;
  loadFromSaved: (record: SavedTripRecord) => void;
  reset: () => void;
}

export function useTripAnalysis(initialRecord?: SavedTripRecord | null): UseTripAnalysisResult {
  const [analysis, setAnalysis] = useState<RouteAnalysisResponse | null>(
    initialRecord?.response ?? null,
  );
  const [lastRequest, setLastRequest] = useState<RouteGenerationRequest | null>(
    initialRecord?.request ?? null,
  );
  const [selectedRouteId, setSelectedRouteId] = useState<string | null>(() => {
    if (!initialRecord?.response) return null;
    return (
      initialRecord.response.recommendation.recommended_route_id ??
      initialRecord.response.routes[0]?.route_id ??
      null
    );
  });
  const [selectedCheckpointIndex, setSelectedCheckpointIndex] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);

  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const runAnalysis = useCallback(async (request: RouteGenerationRequest) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLastRequest(request);
    setLoading(true);
    setError(null);
    setSelectedCheckpointIndex(null);

    try {
      const result = await analyzeTripRoutes(request, controller.signal);
      if (controller.signal.aborted) return;

      setAnalysis(result);
      const defaultRouteId =
        result.recommendation.recommended_route_id ?? result.routes[0]?.route_id ?? null;
      setSelectedRouteId(defaultRouteId);

      persistSavedTrip({
        id:
          result.trip_id ??
          `${result.trip_parameters.origin.id}|${result.trip_parameters.destination.id}|${result.trip_parameters.departure_time}|${result.trip_parameters.load_weight_lbs}|${result.trip_parameters.checkpoint_interval_miles}`,
        savedAt: new Date().toISOString(),
        request,
        response: result,
      });
    } catch (err) {
      if (controller.signal.aborted) return;
      const apiErr = err as ApiError;
      if (apiErr.code === 'ERR_CANCELED') return;
      setError(apiErr);
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false);
      }
    }
  }, []);

  const retry = useCallback(async () => {
    if (!lastRequest) return;
    await runAnalysis(lastRequest);
  }, [lastRequest, runAnalysis]);

  const selectRoute = useCallback((routeId: string) => {
    setSelectedRouteId(routeId);
    setSelectedCheckpointIndex(null);
  }, []);

  const loadFromSaved = useCallback((record: SavedTripRecord) => {
    setLastRequest(record.request);
    setAnalysis(record.response);
    setError(null);
    setLoading(false);
    setSelectedCheckpointIndex(null);
    setSelectedRouteId(
      record.response.recommendation.recommended_route_id ??
        record.response.routes[0]?.route_id ??
        null,
    );
  }, []);

  const reset = useCallback(() => {
    abortRef.current?.abort();
    setAnalysis(null);
    setError(null);
    setLoading(false);
    setSelectedRouteId(null);
    setSelectedCheckpointIndex(null);
  }, []);

  return {
    analysis,
    lastRequest,
    selectedRouteId,
    selectedCheckpointIndex,
    loading,
    error,
    runAnalysis,
    retry,
    selectRoute,
    selectCheckpoint: setSelectedCheckpointIndex,
    loadFromSaved,
    reset,
  };
}
