export class RoutingDomainError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly details?: Record<string, string[]>;

  constructor(
    message: string,
    options: { statusCode: number; code: string; details?: Record<string, string[]> },
  ) {
    super(message);
    this.name = new.target.name;
    this.statusCode = options.statusCode;
    this.code = options.code;
    this.details = options.details;
  }

  public toPayload(): Record<string, unknown> {
    const payload: Record<string, unknown> = {
      code: this.code,
      detail: this.message,
    };
    if (this.details) {
      payload.errors = this.details;
    }
    return payload;
  }
}

export class ValidationError extends RoutingDomainError {
  constructor(details: Record<string, string[]>, message = 'One or more request parameters are invalid.') {
    super(message, { statusCode: 400, code: 'VALIDATION_ERROR', details });
  }
}

export class InvalidLocationError extends RoutingDomainError {
  constructor(message: string, details?: Record<string, string[]>) {
    super(message, { statusCode: 400, code: 'INVALID_LOCATION', details });
  }
}

export class LocationNotFoundError extends RoutingDomainError {
  constructor(message: string, details?: Record<string, string[]>) {
    super(message, { statusCode: 404, code: 'LOCATION_NOT_FOUND', details });
  }
}

export class NoRouteFoundError extends RoutingDomainError {
  constructor(message: string) {
    super(message, { statusCode: 404, code: 'NO_ROUTE_FOUND' });
  }
}

export class MissingProviderTokenError extends RoutingDomainError {
  constructor(message: string) {
    super(message, { statusCode: 503, code: 'MISSING_PROVIDER_TOKEN' });
  }
}

export class ProviderTimeoutError extends RoutingDomainError {
  constructor(message: string) {
    super(message, { statusCode: 504, code: 'PROVIDER_TIMEOUT' });
  }
}

export class ProviderUnavailableError extends RoutingDomainError {
  constructor(message: string, statusCode = 502, code = 'PROVIDER_ERROR') {
    super(message, { statusCode, code });
  }
}
