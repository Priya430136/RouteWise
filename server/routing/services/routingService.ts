import { InvalidLocationError } from '../errors.ts';
import type { RoutingProvider } from '../providers/base.ts';
import type {
  CheckpointIntervalMiles,
  GeoPoint,
  ResolvedLocation,
  RouteGenerationResponse,
  RouteOption,
} from '../types.ts';
import type { LocationInput } from '../validation.ts';
import type { GeocodingService } from './geocodingService.ts';

const METERS_PER_MILE = 1609.344;
const MIN_TRIP_SEPARATION_MILES = 0.25;

function haversineMiles(a: GeoPoint, b: GeoPoint): number {
  const earthRadiusMiles = 3958.7613;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const lat1 = toRad(a.latitude);
  const lat2 = toRad(b.latitude);
  const dLat = lat2 - lat1;
  const dLon = toRad(b.longitude - a.longitude);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 2 * earthRadiusMiles * Math.asin(Math.min(1, Math.sqrt(h)));
}

export class RoutingService {
  private readonly routingProvider: RoutingProvider;
  private readonly geocodingService: GeocodingService;
  private readonly maxAlternatives: number;

  constructor(
    routingProvider: RoutingProvider,
    geocodingService: GeocodingService,
    maxAlternatives = 3,
  ) {
    this.routingProvider = routingProvider;
    this.geocodingService = geocodingService;
    this.maxAlternatives = maxAlternatives;
  }

  public async generateRoutes(params: {
    origin: LocationInput;
    destination: LocationInput;
    departureTime: Date;
    loadWeightLbs: number;
    checkpointIntervalMiles: CheckpointIntervalMiles;
  }): Promise<RouteGenerationResponse> {
    const resolvedOrigin: ResolvedLocation =
      typeof params.origin === 'string'
        ? await this.geocodingService.resolveSingleLocation(params.origin, 'origin')
        : params.origin;

    const resolvedDestination: ResolvedLocation =
      typeof params.destination === 'string'
        ? await this.geocodingService.resolveSingleLocation(params.destination, 'destination')
        : params.destination;

    if (haversineMiles(resolvedOrigin, resolvedDestination) < MIN_TRIP_SEPARATION_MILES) {
      throw new InvalidLocationError(
        'Origin and destination must be distinct locations at least 0.25 miles apart.',
        { destination: ['Destination cannot be the same location as origin.'] },
      );
    }

    const rawRoutes = await this.routingProvider.getRoutes(
      { latitude: resolvedOrigin.latitude, longitude: resolvedOrigin.longitude },
      { latitude: resolvedDestination.latitude, longitude: resolvedDestination.longitude },
      this.maxAlternatives,
    );

    const routes: RouteOption[] = rawRoutes.slice(0, this.maxAlternatives).map((raw, index) => {
      const eta = new Date(params.departureTime.getTime() + raw.duration_seconds * 1000);
      return {
        route_id: `route-${index + 1}`,
        route_index: index,
        summary: raw.summary,
        distance_meters: Math.round(raw.distance_meters * 100) / 100,
        distance_miles: Math.round((raw.distance_meters / METERS_PER_MILE) * 100) / 100,
        duration_seconds: Math.round(raw.duration_seconds * 10) / 10,
        duration_minutes: Math.round((raw.duration_seconds / 60) * 10) / 10,
        estimated_arrival_time: eta.toISOString(),
        geometry: {
          type: 'LineString',
          coordinates: raw.coordinates,
        },
        coordinates: raw.coordinates,
        segment_durations: raw.segment_durations,
        segment_distances: raw.segment_distances,
      };
    });

    const alternativesNotice =
      routes.length < this.maxAlternatives
        ? `Routing provider returned ${routes.length} real driving ${routes.length === 1 ? 'route' : 'routes'} (fewer than the ${this.maxAlternatives} requested). No synthetic alternatives were fabricated.`
        : null;

    return {
      provider: this.routingProvider.providerName,
      trip_parameters: {
        origin: resolvedOrigin,
        destination: resolvedDestination,
        departure_time: params.departureTime.toISOString(),
        load_weight_lbs: params.loadWeightLbs,
        checkpoint_interval_miles: params.checkpointIntervalMiles,
      },
      requested_alternatives: this.maxAlternatives,
      route_count: routes.length,
      alternatives_notice: alternativesNotice,
      routes,
    };
  }
}
