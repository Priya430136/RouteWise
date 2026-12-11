import {
  WeatherProviderRateLimitError,
  WeatherProviderTimeoutError,
  WeatherProviderUnavailableError,
} from '../errors.ts';
import type { HourlyWeatherPoint, LocationForecastSeries } from '../types.ts';
import {
  convertPrecipitationToInHr,
  convertTemperatureToFahrenheit,
  convertWindToMph,
} from '../units.ts';
import type { WeatherProvider } from './base.ts';

const DEFAULT_OPEN_METEO_URL = 'https://api.open-meteo.com/v1/forecast';
const MAX_COORDS_PER_BATCH = 40;

export class OpenMeteoWeatherProvider implements WeatherProvider {
  public readonly providerName = 'open-meteo';
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly batchSize: number;

  constructor(
    baseUrl = DEFAULT_OPEN_METEO_URL,
    timeoutMs = 12_000,
    batchSize = MAX_COORDS_PER_BATCH,
  ) {
    this.baseUrl = baseUrl.trim() || DEFAULT_OPEN_METEO_URL;
    this.timeoutMs = timeoutMs;
    this.batchSize = Math.max(1, Math.min(batchSize, 50));
  }

  public async fetchHourlyForecasts(
    coordinates: Array<[number, number]>,
    startDateIso: string,
    endDateIso: string,
  ): Promise<LocationForecastSeries[]> {
    if (coordinates.length === 0) return [];

    const results: LocationForecastSeries[] = [];
    for (let offset = 0; offset < coordinates.length; offset += this.batchSize) {
      const chunk = coordinates.slice(offset, offset + this.batchSize);
      const batch = await this.fetchBatch(chunk, startDateIso, endDateIso);
      results.push(...batch);
    }
    return results;
  }

  private async fetchBatch(
    coords: Array<[number, number]>,
    startDateIso: string,
    endDateIso: string,
  ): Promise<LocationForecastSeries[]> {
    const url = new URL(this.baseUrl);
    url.searchParams.set('latitude', coords.map(([lat]) => lat.toFixed(5)).join(','));
    url.searchParams.set('longitude', coords.map(([, lng]) => lng.toFixed(5)).join(','));
    url.searchParams.set('hourly', 'temperature_2m,rain,snowfall,wind_speed_10m,wind_gusts_10m,weather_code');
    url.searchParams.set('wind_speed_unit', 'mph');
    url.searchParams.set('temperature_unit', 'fahrenheit');
    url.searchParams.set('precipitation_unit', 'inch');
    url.searchParams.set('timezone', 'UTC');
    url.searchParams.set('start_date', startDateIso);
    url.searchParams.set('end_date', endDateIso);

    let response: Response;
    try {
      response = await fetch(url, { signal: AbortSignal.timeout(this.timeoutMs) });
    } catch (error: unknown) {
      if (error instanceof DOMException && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
        throw new WeatherProviderTimeoutError('Open-Meteo weather forecast request timed out.');
      }
      throw new WeatherProviderUnavailableError(
        'Unable to communicate with the Open-Meteo weather service.',
      );
    }

    if (response.status === 429) {
      throw new WeatherProviderRateLimitError(
        'Open-Meteo forecast rate limit reached. Please retry shortly.',
      );
    }
    if (!response.ok) {
      throw new WeatherProviderUnavailableError(
        `Open-Meteo returned an error (HTTP ${response.status}).`,
      );
    }

    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      throw new WeatherProviderUnavailableError('Open-Meteo returned malformed JSON.');
    }

    let rawItems: Record<string, unknown>[];
    if (Array.isArray(payload)) {
      rawItems = payload as Record<string, unknown>[];
    } else if (payload && typeof payload === 'object') {
      const obj = payload as Record<string, unknown>;
      if (obj.error) {
        throw new WeatherProviderUnavailableError(
          typeof obj.reason === 'string' ? obj.reason : 'Open-Meteo returned a forecast error.',
        );
      }
      rawItems = [obj];
    } else {
      throw new WeatherProviderUnavailableError('Unexpected response format from Open-Meteo.');
    }

    return coords.map(([reqLat, reqLng], idx) =>
      this.parseLocationPayload(rawItems[idx] ?? {}, reqLat, reqLng),
    );
  }

  private parseLocationPayload(
    payload: Record<string, unknown>,
    fallbackLat: number,
    fallbackLng: number,
  ): LocationForecastSeries {
    const hourly = payload.hourly as Record<string, unknown[]> | undefined;
    const units = (payload.hourly_units ?? {}) as Record<string, string>;

    if (!hourly || typeof hourly !== 'object') {
      return { latitude: fallbackLat, longitude: fallbackLng, hourly: [] };
    }

    const windUnit = String(units.wind_speed_10m ?? 'mp/h');
    const gustUnit = String(units.wind_gusts_10m ?? windUnit);
    const rainUnit = String(units.rain ?? 'inch');
    const snowUnit = String(units.snowfall ?? 'cm');
    const tempUnit = String(units.temperature_2m ?? '°F');

    const times = Array.isArray(hourly.time) ? hourly.time : [];
    const winds = Array.isArray(hourly.wind_speed_10m) ? hourly.wind_speed_10m : [];
    const gusts = Array.isArray(hourly.wind_gusts_10m) ? hourly.wind_gusts_10m : [];
    const rains = Array.isArray(hourly.rain) ? hourly.rain : [];
    const snows = Array.isArray(hourly.snowfall) ? hourly.snowfall : [];
    const temps = Array.isArray(hourly.temperature_2m) ? hourly.temperature_2m : [];
    const codes = Array.isArray(hourly.weather_code) ? hourly.weather_code : [];

    const points: HourlyWeatherPoint[] = [];
    for (let i = 0; i < times.length; i += 1) {
      const rawTime = times[i];
      if (typeof rawTime !== 'string' || !rawTime.trim()) continue;
      const isoUtc = rawTime.endsWith('Z')
        ? rawTime
        : rawTime.length === 16
          ? `${rawTime}:00Z`
          : `${rawTime}Z`;

      const rawCode = codes[i];
      const weatherCode = typeof rawCode === 'number' && Number.isFinite(rawCode) ? Math.round(rawCode) : null;

      points.push({
        forecast_timestamp: isoUtc,
        wind_speed_mph: convertWindToMph(winds[i], windUnit),
        wind_gusts_mph: convertWindToMph(gusts[i], gustUnit),
        rain_in_hr: convertPrecipitationToInHr(rains[i], rainUnit),
        snow_in_hr: convertPrecipitationToInHr(snows[i], snowUnit),
        temperature_f: convertTemperatureToFahrenheit(temps[i], tempUnit),
        weather_code: weatherCode,
      });
    }

    return {
      latitude: Number.isFinite(Number(payload.latitude)) ? Number(payload.latitude) : fallbackLat,
      longitude: Number.isFinite(Number(payload.longitude)) ? Number(payload.longitude) : fallbackLng,
      hourly: points,
    };
  }
}
