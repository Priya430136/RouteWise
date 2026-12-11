export type WeatherStatus = 'available' | 'missing_data' | 'out_of_forecast_range';
export type EtaMethod = 'segment_duration_interpolation' | 'proportional_distance_duration';

export interface RouteCheckpoint {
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
}

export interface HourlyWeatherPoint {
  forecast_timestamp: string;
  wind_speed_mph: number | null;
  wind_gusts_mph?: number | null;
  rain_in_hr: number | null;
  snow_in_hr: number | null;
  temperature_f: number | null;
  weather_code: number | null;
}

export interface LocationForecastSeries {
  latitude: number;
  longitude: number;
  hourly: HourlyWeatherPoint[];
}

export interface CheckpointWeatherSample extends RouteCheckpoint {
  weather_status: WeatherStatus;
  weather: HourlyWeatherPoint | null;
  weather_notice: string | null;
}

export interface CorridorHourlyPoint {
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
}

export interface RouteWeatherProfile {
  route_id: string;
  summary: string;
  distance_miles: number;
  duration_seconds: number;
  checkpoint_interval_miles: 10 | 25 | 50;
  eta_estimation_method: EtaMethod;
  eta_approximation_note: string;
  checkpoint_count: number;
  available_weather_count: number;
  missing_weather_count: number;
  checkpoints: CheckpointWeatherSample[];
  forecast_horizon: {
    hours_covered: number;
    timestamps: string[];
    corridor_points: CorridorHourlyPoint[];
  };
}
