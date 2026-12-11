export type CheckpointIntervalMiles = 10 | 25 | 50;

export interface GeoPoint {
  latitude: number;
  longitude: number;
}

export interface ResolvedLocation {
  id: string;
  label: string;
  short_name: string;
  latitude: number;
  longitude: number;
  coordinates: [number, number]; // [lng, lat] GeoJSON order
  place_type: string;
}

export interface LocationValidationResponse {
  valid: true;
  query: string;
  provider: string;
  primary_match: ResolvedLocation;
  suggestions: ResolvedLocation[];
}

export interface RawProviderRoute {
  summary: string;
  distance_meters: number;
  duration_seconds: number;
  coordinates: [number, number][];
  segment_durations: number[];
  segment_distances: number[];
}

export interface GeoJsonLineString {
  type: 'LineString';
  coordinates: [number, number][];
}

export interface RouteOption {
  route_id: string;
  route_index: number;
  summary: string;
  distance_meters: number;
  distance_miles: number;
  duration_seconds: number;
  duration_minutes: number;
  estimated_arrival_time: string;
  geometry: GeoJsonLineString;
  coordinates: [number, number][];
  segment_durations: number[];
  segment_distances: number[];
}

export interface RouteGenerationResponse {
  provider: string;
  trip_parameters: {
    origin: ResolvedLocation;
    destination: ResolvedLocation;
    departure_time: string;
    load_weight_lbs: number;
    checkpoint_interval_miles: CheckpointIntervalMiles;
  };
  requested_alternatives: number;
  route_count: number;
  alternatives_notice: string | null;
  routes: RouteOption[];
}
