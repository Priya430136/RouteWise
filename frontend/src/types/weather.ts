import type { SamplingIntervalMiles } from './api';
import type { GeneratedRouteOption, RouteGenerationResponse } from './routing';

export type WeatherStatus = 'available' | 'missing_data' | 'out_of_forecast_range';
export type EtaMethod = 'segment_duration_interpolation' | 'proportional_distance_duration';

export interface CheckpointWeatherData {
  forecast_timestamp: string;
  wind_speed_mph: number | null;
  wind_gusts_mph?: number | null;
  rain_in_hr: number | null;
  snow_in_hr: number | null;
  temperature_f: number | null;
  weather_code: number | null;
}

export interface CheckpointWeatherSample {
  checkpoint_index: number;
  mile_marker: number;
  segment_miles: number;
  latitude: number;
  longitude: number;
  coordinates: [number, number];
  elapsed_seconds: number;
  estimated_arrival_time: string;
  hours_from_departure: number;
  within_48h_horizon: boolean;
  is_origin: boolean;
  is_destination: boolean;
  weather_status: WeatherStatus;
  weather: CheckpointWeatherData | null;
  weather_notice: string | null;
}

export interface CorridorForecastHorizon {
  hours_covered: number;
  timestamps: string[];
  corridor_points: Array<{
    checkpoint_index: number;
    mile_marker: number;
    latitude: number;
    longitude: number;
    hourly: Array<{
      wind_speed_mph: number | null;
      wind_gusts_mph?: number | null;
      rain_in_hr: number | null;
      snow_in_hr: number | null;
      temperature_f: number | null;
    }>;
  }>;
}

export interface WeatherEnrichedRoute extends GeneratedRouteOption {
  eta_estimation_method: EtaMethod;
  eta_approximation_note: string;
  checkpoint_count: number;
  available_weather_count: number;
  missing_weather_count: number;
  checkpoints: CheckpointWeatherSample[];
  forecast_horizon: CorridorForecastHorizon;
}

export interface RouteWeatherResponse extends Omit<RouteGenerationResponse, 'routes'> {
  weather_provider: string;
  units: {
    wind_speed: 'mph';
    rain: 'in/hr';
    snow: 'in/hr';
    temperature: 'fahrenheit';
  };
  routes: WeatherEnrichedRoute[];
}

export interface CheckpointWeatherRequest {
  route_id?: string;
  summary?: string;
  coordinates: [number, number][];
  distance_miles?: number;
  duration_seconds: number;
  departure_time: string;
  checkpoint_interval_miles: SamplingIntervalMiles;
  segment_durations?: number[];
}
