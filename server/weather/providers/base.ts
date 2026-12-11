import type { LocationForecastSeries } from '../types.ts';

export interface WeatherProvider {
  readonly providerName: string;
  fetchHourlyForecasts(
    coordinates: Array<[number, number]>, // [latitude, longitude]
    startDateIso: string,
    endDateIso: string,
  ): Promise<LocationForecastSeries[]>;
}
