import { RoutingDomainError } from '../routing/errors.ts';

export class InvalidTimestampError extends RoutingDomainError {
  constructor(message: string) {
    super(message, { statusCode: 400, code: 'INVALID_TIMESTAMP' });
  }
}

export class InvalidRouteGeometryError extends RoutingDomainError {
  constructor(message: string) {
    super(message, { statusCode: 400, code: 'INVALID_ROUTE_GEOMETRY' });
  }
}

export class WeatherProviderTimeoutError extends RoutingDomainError {
  constructor(message: string) {
    super(message, { statusCode: 504, code: 'WEATHER_PROVIDER_TIMEOUT' });
  }
}

export class WeatherProviderRateLimitError extends RoutingDomainError {
  constructor(message: string) {
    super(message, { statusCode: 503, code: 'WEATHER_PROVIDER_RATE_LIMITED' });
  }
}

export class WeatherProviderUnavailableError extends RoutingDomainError {
  constructor(message: string) {
    super(message, { statusCode: 502, code: 'WEATHER_PROVIDER_ERROR' });
  }
}
