import type {
  LoadEscalationRule,
  RecommendationPriority,
  SamplingIntervalMiles,
  WeatherThresholdRule,
} from '../types/api';

const rawApiBaseUrl = import.meta.env.VITE_API_BASE_URL as string | undefined;

export const APP_CONFIG = {
  appName: 'RouteWise',
  appTagline: 'Smarter Routes. Safer Journeys.',
  appCategory: 'Intelligent Truck Routing Platform',
  appSubtitle: 'Weather-aware route planning and risk intelligence for commercial trucking.',
  logoUrl: '/assets/aistudio/image_c457d6ec.png',
  apiBaseUrl: (rawApiBaseUrl && rawApiBaseUrl.trim().length > 0 ? rawApiBaseUrl : '/api/v1').replace(/\/+$/, ''),
  requestTimeoutMs: 25_000,
  map: {
    defaultCenter: [39.8283, -98.5795] as [number, number],
    defaultZoom: 4,
    tileUrl:
      (import.meta.env.VITE_MAP_TILE_URL as string | undefined) ||
      'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}',
    tileAttribution:
      (import.meta.env.VITE_MAP_TILE_ATTRIBUTION as string | undefined) ||
      'Tiles &copy; Esri &mdash; Source: Esri, TomTom, Garmin, USGS, NOAA',
  },
  routing: {
    maxAlternatives: 3,
    supportedIntervalsMiles: [10, 25, 50] as readonly SamplingIntervalMiles[],
    defaultIntervalMiles: 25 as SamplingIntervalMiles,
    heatmapForecastHours: 48,
    minLoadWeightLbs: 0,
    maxLoadWeightLbs: 120_000,
    defaultLoadWeightLbs: 35_000,
  },
} as const;

/**
 * Authoritative Spotter weather risk classification thresholds.
 * Used across UI documentation and upcoming risk calculation utilities.
 */
export const WEATHER_THRESHOLD_RULES: readonly WeatherThresholdRule[] = [
  {
    condition: 'Wind',
    unit: 'mph',
    low: '< 25 mph',
    moderate: '25 – 34 mph',
    high: '35 – 44 mph',
    severe: '45 – 54 mph',
    noTravel: '>= 55 mph',
  },
  {
    condition: 'Rain',
    unit: 'in/hr',
    low: '< 0.10 in/hr',
    moderate: '0.10 – 0.25',
    high: '0.25 – 0.50',
    severe: '0.50 – 1.00',
    noTravel: '> 1.00',
  },
  {
    condition: 'Snow',
    unit: 'in/hr',
    low: '< 0.5 in/hr',
    moderate: '0.5 – 1.0',
    high: '1.0 – 2.0',
    severe: '2.0 – 3.0',
    noTravel: '> 3.0',
  },
];

export const LOAD_ESCALATION_RULES: readonly LoadEscalationRule[] = [
  {
    id: 'wind-55-any-load',
    windRange: '>= 55 mph',
    loadCondition: 'Any load weight',
    resultingRisk: 'no_travel',
    summary: 'Crosswind exceeds safe operating limits regardless of trailer load.',
  },
  {
    id: 'wind-45-heavy-30k',
    windRange: '45 – 54 mph',
    loadCondition: '> 30,000 lb',
    resultingRisk: 'no_travel',
    summary: 'High-profile load combined with severe wind escalates segment to No Travel.',
  },
  {
    id: 'wind-35-heavy-40k',
    windRange: '35 – 44 mph',
    loadCondition: '> 40,000 lb',
    resultingRisk: 'severe',
    summary: 'Heavy freight over 40,000 lb escalates High wind zones to Severe risk.',
  },
];

export const RECOMMENDATION_PRIORITIES: readonly RecommendationPriority[] = [
  {
    rank: 1,
    criterion: 'Fewest Severe miles',
    rationale: 'Minimizes sustained exposure to extreme weather (with No Travel segments avoided first).',
  },
  {
    rank: 2,
    criterion: 'Fewest High miles',
    rationale: 'Prefers corridors with lower exposure to hazardous wind, rain, or snow.',
  },
  {
    rank: 3,
    criterion: 'Lowest average risk',
    rationale: 'Selects the corridor with the lowest distance-weighted composite risk score.',
  },
  {
    rank: 4,
    criterion: 'Shortest travel time',
    rationale: 'Breaks ties among comparably safe routes using estimated arrival time.',
  },
];
