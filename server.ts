import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import express, { type Request, type Response } from 'express';
import { TripMonitorManager } from './server/monitoring/monitorManager.ts';
import type { CreateMonitorSessionInput, TelemetryUpdateInput } from './server/monitoring/types.ts';
import { attachMonitoringWebSocketServer } from './server/monitoring/wsServer.ts';
import { RouteAnalysisOrchestrator } from './server/risk/analyzeService.ts';
import { WeatherRiskService } from './server/risk/riskService.ts';
import { TripHistoryStore } from './server/risk/tripStore.ts';
import { validateRiskEvaluationPayload } from './server/risk/validation.ts';
import { RoutingDomainError } from './server/routing/errors.ts';
import type { GeocodingProvider, RoutingProvider } from './server/routing/providers/base.ts';
import {
  createGeocodingProvider,
  createRoutingProvider,
  getActiveRoutingProviderName,
} from './server/routing/providers/factory.ts';
import { GeocodeCache, GeocodingService } from './server/routing/services/geocodingService.ts';
import { RoutingService } from './server/routing/services/routingService.ts';
import {
  validateLocationQueryPayload,
  validateRouteGenerationPayload,
} from './server/routing/validation.ts';
import { sharedWeatherCache, WeatherForecastCache } from './server/weather/cache.ts';
import type { WeatherProvider } from './server/weather/providers/base.ts';
import { OpenMeteoWeatherProvider } from './server/weather/providers/openMeteo.ts';
import { CheckpointWeatherService } from './server/weather/services/weatherService.ts';
import { validateCheckpointWeatherPayload } from './server/weather/validation.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT ?? 3000);
const NODE_ENV = process.env.NODE_ENV ?? 'development';

export interface HealthResponse {
  status: 'ok';
  service: string;
  version: string;
  environment: string;
  timestamp: string;
  checks: {
    database: string;
    mapbox_configured: boolean;
    active_routing_provider: string;
    open_meteo_configured: boolean;
  };
}

export interface ApiAppDependencies {
  geocodingProvider?: GeocodingProvider;
  routingProvider?: RoutingProvider;
  weatherProvider?: WeatherProvider;
  weatherCache?: WeatherForecastCache;
  monitorManager?: TripMonitorManager;
  tripStore?: TripHistoryStore;
}

function parseAllowedOrigins(): string[] {
  const raw = process.env.CORS_ALLOWED_ORIGINS;
  if (!raw) {
    return ['http://localhost:3000', 'http://127.0.0.1:3000'];
  }
  return raw
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

export function createApiApp(deps: ApiAppDependencies = {}): express.Express {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  const allowedOrigins = new Set(parseAllowedOrigins());

  app.use((req: Request, res: Response, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'geolocation=(self), microphone=(), camera=()');

    const origin = req.headers.origin;
    if (origin && allowedOrigins.has(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Accept, X-Requested-With');
    }

    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.use(express.json({ limit: '2mb' }));

  app.use((err: unknown, _req: Request, res: Response, next: (err?: unknown) => void) => {
    if (err instanceof SyntaxError && 'body' in err) {
      res.status(400).json({
        code: 'INVALID_JSON',
        detail: 'Request body must be valid JSON.',
      });
      return;
    }
    next(err);
  });

  const geocodeCache = new GeocodeCache();

  const getServices = () => {
    const openMeteoUrl =
      process.env.OPEN_METEO_BASE_URL ?? 'https://api.open-meteo.com/v1/forecast';
    const geocodingProvider = deps.geocodingProvider ?? createGeocodingProvider();
    const routingProvider = deps.routingProvider ?? createRoutingProvider();
    const weatherProvider = deps.weatherProvider ?? new OpenMeteoWeatherProvider(openMeteoUrl);
    const geocodingService = new GeocodingService(geocodingProvider, geocodeCache);
    const routingService = new RoutingService(routingProvider, geocodingService, 3);
    const weatherService = new CheckpointWeatherService(
      weatherProvider,
      deps.weatherCache ?? sharedWeatherCache,
    );
    const analysisOrchestrator = new RouteAnalysisOrchestrator(routingService, weatherService);
    return { geocodingService, routingService, weatherService, analysisOrchestrator };
  };

  // Fresh uncached orchestrator used by live monitoring weather re-checks
  const createFreshOrchestrator = (): RouteAnalysisOrchestrator => {
    const openMeteoUrl =
      process.env.OPEN_METEO_BASE_URL ?? 'https://api.open-meteo.com/v1/forecast';
    const geocodingProvider = deps.geocodingProvider ?? createGeocodingProvider();
    const routingProvider = deps.routingProvider ?? createRoutingProvider();
    const weatherProvider = deps.weatherProvider ?? new OpenMeteoWeatherProvider(openMeteoUrl);
    const geocodingService = new GeocodingService(geocodingProvider, geocodeCache);
    const routingService = new RoutingService(routingProvider, geocodingService, 3);
    const weatherService = new CheckpointWeatherService(
      weatherProvider,
      new WeatherForecastCache(0),
    );
    return new RouteAnalysisOrchestrator(routingService, weatherService);
  };

  const monitorManager = deps.monitorManager ?? new TripMonitorManager(createFreshOrchestrator);
  const tripStore = deps.tripStore ?? new TripHistoryStore();
  app.locals.monitorManager = monitorManager;
  app.locals.tripStore = tripStore;

  const handleError = (err: unknown, res: Response): void => {
    if (err instanceof RoutingDomainError) {
      res.status(err.statusCode).json(err.toPayload());
      return;
    }
    console.error('Unhandled RouteWise API error:', err);
    res.status(500).json({
      code: 'INTERNAL_SERVER_ERROR',
      detail: 'An unexpected server error occurred.',
    });
  };

  const handleHealth = (_req: Request, res: Response): void => {
    const payload: HealthResponse = {
      status: 'ok',
      service: 'routewise-api',
      version: '1.0.0',
      environment: NODE_ENV,
      timestamp: new Date().toISOString(),
      checks: {
        database: process.env.POSTGRES_HOST ? 'configured' : 'standby',
        mapbox_configured: Boolean(process.env.MAPBOX_ACCESS_TOKEN),
        active_routing_provider: getActiveRoutingProviderName(),
        open_meteo_configured: Boolean(
          process.env.OPEN_METEO_BASE_URL ?? 'https://api.open-meteo.com/v1/forecast',
        ),
      },
    };
    res.status(200).json(payload);
  };

  const handleLocationValidate = async (req: Request, res: Response): Promise<void> => {
    try {
      const source =
        req.method === 'GET'
          ? (req.query as Record<string, unknown>)
          : ((req.body ?? {}) as Record<string, unknown>);
      const validated = validateLocationQueryPayload(source);
      const { geocodingService } = getServices();
      const result = await geocodingService.validateLocation(validated.query, validated.limit);
      res.status(200).json(result);
    } catch (err: unknown) {
      handleError(err, res);
    }
  };

  const handleRouteGenerate = async (req: Request, res: Response): Promise<void> => {
    try {
      const validated = validateRouteGenerationPayload((req.body ?? {}) as Record<string, unknown>);
      const { routingService } = getServices();
      const result = await routingService.generateRoutes(validated);
      res.status(200).json(result);
    } catch (err: unknown) {
      handleError(err, res);
    }
  };

  const handleCheckpointWeather = async (req: Request, res: Response): Promise<void> => {
    try {
      const validated = validateCheckpointWeatherPayload(
        (req.body ?? {}) as Record<string, unknown>,
      );
      const { weatherService } = getServices();
      const profile = await weatherService.buildRouteWeatherProfile(validated);
      res.status(200).json({
        weather_provider: 'open-meteo',
        units: {
          wind_speed: 'mph',
          rain: 'in/hr',
          snow: 'in/hr',
          temperature: 'fahrenheit',
        },
        route: profile,
      });
    } catch (err: unknown) {
      handleError(err, res);
    }
  };

  const handleRouteWeather = async (req: Request, res: Response): Promise<void> => {
    try {
      const validated = validateRouteGenerationPayload((req.body ?? {}) as Record<string, unknown>);
      const { routingService, weatherService } = getServices();
      const routeResult = await routingService.generateRoutes(validated);

      const enrichedRoutes = await Promise.all(
        routeResult.routes.map(async (route) => {
          const profile = await weatherService.buildRouteWeatherProfile({
            routeId: route.route_id,
            summary: route.summary,
            coordinates: route.coordinates,
            distanceMiles: route.distance_miles,
            durationSeconds: route.duration_seconds,
            departureTime: validated.departureTime,
            checkpointIntervalMiles: validated.checkpointIntervalMiles,
            segmentDurations:
              route.segment_durations.length > 0 ? route.segment_durations : undefined,
          });
          return {
            ...route,
            eta_estimation_method: profile.eta_estimation_method,
            eta_approximation_note: profile.eta_approximation_note,
            checkpoint_count: profile.checkpoint_count,
            available_weather_count: profile.available_weather_count,
            missing_weather_count: profile.missing_weather_count,
            checkpoints: profile.checkpoints,
            forecast_horizon: profile.forecast_horizon,
          };
        }),
      );

      res.status(200).json({
        ...routeResult,
        weather_provider: 'open-meteo',
        units: {
          wind_speed: 'mph',
          rain: 'in/hr',
          snow: 'in/hr',
          temperature: 'fahrenheit',
        },
        routes: enrichedRoutes,
      });
    } catch (err: unknown) {
      handleError(err, res);
    }
  };

  const handleRiskEvaluate = (req: Request, res: Response): void => {
    try {
      const validated = validateRiskEvaluationPayload((req.body ?? {}) as Record<string, unknown>);
      const riskService = new WeatherRiskService();
      const result = riskService.evaluateCheckpoints(validated.checkpoints, validated.loadWeightLbs);
      res.status(200).json(result);
    } catch (err: unknown) {
      handleError(err, res);
    }
  };

  const handleRouteAnalyze = async (req: Request, res: Response): Promise<void> => {
    try {
      const validated = validateRouteGenerationPayload((req.body ?? {}) as Record<string, unknown>);
      const { analysisOrchestrator } = getServices();
      const result = await analysisOrchestrator.analyzeTrip(validated);
      const saved = tripStore.save(
        {
          origin: typeof validated.origin === 'string' ? validated.origin : validated.origin.label,
          destination:
            typeof validated.destination === 'string'
              ? validated.destination
              : validated.destination.label,
          departure_time: validated.departureTime.toISOString(),
          load_weight_lbs: validated.loadWeightLbs,
          checkpoint_interval_miles: validated.checkpointIntervalMiles,
        },
        result,
      );
      res.status(200).json(saved.response);
    } catch (err: unknown) {
      handleError(err, res);
    }
  };

  const handleListTrips = (req: Request, res: Response): void => {
    const rawLimit = Number(req.query.limit ?? 20);
    const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(Math.trunc(rawLimit), 50)) : 20;
    const trips = tripStore.list(limit);
    res.status(200).json({ count: trips.length, trips });
  };

  const handleClearTrips = (_req: Request, res: Response): void => {
    const deletedCount = tripStore.clear();
    res.status(200).json({ deleted_count: deletedCount });
  };

  const handleGetTrip = (req: Request, res: Response): void => {
    const trip = tripStore.get(req.params.tripId);
    if (!trip) {
      res.status(404).json({
        code: 'TRIP_NOT_FOUND',
        detail: `Trip '${req.params.tripId}' was not found.`,
      });
      return;
    }
    res.status(200).json({ trip });
  };

  const handleDeleteTrip = (req: Request, res: Response): void => {
    const deleted = tripStore.delete(req.params.tripId);
    if (!deleted) {
      res.status(404).json({
        code: 'TRIP_NOT_FOUND',
        detail: `Trip '${req.params.tripId}' was not found.`,
      });
      return;
    }
    res.status(200).json({ deleted: true, id: req.params.tripId });
  };

  const handleListMonitorSessions = (_req: Request, res: Response): void => {
    res.status(200).json({
      active_count: monitorManager.getActiveCount(),
      sessions: monitorManager.listSessionSummaries(),
    });
  };

  const handleCreateMonitorSession = async (req: Request, res: Response): Promise<void> => {
    try {
      const body = (req.body ?? {}) as CreateMonitorSessionInput;
      const session = await monitorManager.createSession(body);
      res.status(201).json({ session });
    } catch (err: unknown) {
      handleError(err, res);
    }
  };

  const handleGetMonitorSession = (req: Request, res: Response): void => {
    const session = monitorManager.getSession(req.params.sessionId);
    if (!session) {
      res.status(404).json({
        code: 'SESSION_NOT_FOUND',
        detail: `Monitoring session "${req.params.sessionId}" was not found.`,
      });
      return;
    }
    res.status(200).json({ session });
  };

  const handleMonitorTelemetry = (req: Request, res: Response): void => {
    try {
      const body = (req.body ?? {}) as TelemetryUpdateInput;
      const session = monitorManager.updateTelemetry(req.params.sessionId, {
        latitude: body.latitude,
        longitude: body.longitude,
        mile_marker: body.mile_marker,
        speed_mph: body.speed_mph,
        heading_deg: body.heading_deg,
        source: body.source === 'gps' ? 'gps' : 'checkin',
      });
      res.status(200).json({ session });
    } catch (err: unknown) {
      handleError(err, res);
    }
  };

  const handleMonitorRefresh = async (req: Request, res: Response): Promise<void> => {
    try {
      const result = await monitorManager.refreshSessionWeather(req.params.sessionId);
      res.status(200).json(result);
    } catch (err: unknown) {
      handleError(err, res);
    }
  };

  const handleAcknowledgeAlert = (req: Request, res: Response): void => {
    try {
      const session = monitorManager.acknowledgeAlert(req.params.sessionId, req.params.alertId);
      res.status(200).json({ session });
    } catch (err: unknown) {
      handleError(err, res);
    }
  };

  const handleStopMonitorSession = (req: Request, res: Response): void => {
    try {
      const session = monitorManager.stopSession(req.params.sessionId);
      res.status(200).json({ session });
    } catch (err: unknown) {
      handleError(err, res);
    }
  };

  app.get('/api/v1/health', handleHealth);
  app.get('/api/v1/health/', handleHealth);

  app.get('/api/v1/locations/validate', handleLocationValidate);
  app.get('/api/v1/locations/validate/', handleLocationValidate);
  app.post('/api/v1/locations/validate', handleLocationValidate);
  app.post('/api/v1/locations/validate/', handleLocationValidate);

  app.post('/api/v1/routes/generate', handleRouteGenerate);
  app.post('/api/v1/routes/generate/', handleRouteGenerate);

  app.post('/api/v1/weather/checkpoints', handleCheckpointWeather);
  app.post('/api/v1/weather/checkpoints/', handleCheckpointWeather);

  app.post('/api/v1/routes/weather', handleRouteWeather);
  app.post('/api/v1/routes/weather/', handleRouteWeather);

  app.post('/api/v1/risk/evaluate', handleRiskEvaluate);
  app.post('/api/v1/risk/evaluate/', handleRiskEvaluate);

  app.post('/api/v1/routes/analyze', handleRouteAnalyze);
  app.post('/api/v1/routes/analyze/', handleRouteAnalyze);

  // Persisted trip history REST endpoints
  app.get('/api/v1/trips', handleListTrips);
  app.get('/api/v1/trips/', handleListTrips);
  app.delete('/api/v1/trips', handleClearTrips);
  app.delete('/api/v1/trips/', handleClearTrips);
  app.get('/api/v1/trips/:tripId', handleGetTrip);
  app.get('/api/v1/trips/:tripId/', handleGetTrip);
  app.delete('/api/v1/trips/:tripId', handleDeleteTrip);
  app.delete('/api/v1/trips/:tripId/', handleDeleteTrip);

  // Real-time monitoring REST endpoints
  app.get('/api/v1/monitoring/sessions', handleListMonitorSessions);
  app.get('/api/v1/monitoring/sessions/', handleListMonitorSessions);
  app.post('/api/v1/monitoring/sessions', handleCreateMonitorSession);
  app.post('/api/v1/monitoring/sessions/', handleCreateMonitorSession);
  app.get('/api/v1/monitoring/sessions/:sessionId', handleGetMonitorSession);
  app.get('/api/v1/monitoring/sessions/:sessionId/', handleGetMonitorSession);
  app.post('/api/v1/monitoring/sessions/:sessionId/telemetry', handleMonitorTelemetry);
  app.post('/api/v1/monitoring/sessions/:sessionId/telemetry/', handleMonitorTelemetry);
  app.post('/api/v1/monitoring/sessions/:sessionId/refresh', handleMonitorRefresh);
  app.post('/api/v1/monitoring/sessions/:sessionId/refresh/', handleMonitorRefresh);
  app.post(
    '/api/v1/monitoring/sessions/:sessionId/alerts/:alertId/acknowledge',
    handleAcknowledgeAlert,
  );
  app.post(
    '/api/v1/monitoring/sessions/:sessionId/alerts/:alertId/acknowledge/',
    handleAcknowledgeAlert,
  );
  app.post('/api/v1/monitoring/sessions/:sessionId/stop', handleStopMonitorSession);
  app.post('/api/v1/monitoring/sessions/:sessionId/stop/', handleStopMonitorSession);

  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({
      code: 'ENDPOINT_NOT_FOUND',
      detail: 'The requested API endpoint does not exist.',
    });
  });

  return app;
}

async function startServer(): Promise<void> {
  const app = createApiApp();
  const monitorManager = app.locals.monitorManager as TripMonitorManager;

  if (NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const httpServer = http.createServer(app);
  attachMonitoringWebSocketServer(httpServer, monitorManager);

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`RouteWise server listening on http://0.0.0.0:${PORT}`);
  });
}

const isDirectExecution =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(__filename);

if (isDirectExecution) {
  startServer().catch((err: unknown) => {
    console.error('Failed to start RouteWise server:', err);
    process.exit(1);
  });
}
