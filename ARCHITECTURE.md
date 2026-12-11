# RouteWise — System Architecture

## 1. Architectural Goals

RouteWise is engineered around strict separation of concerns so that external routing and weather providers can be swapped cleanly while keeping Spotter's risk, load-weight, and route-recommendation rules 100% pure, deterministic, and unit-testable.

1. **Provider Isolation:** Mapbox Directions/Geocoding, OSRM/Nominatim, and Open-Meteo HTTP clients live behind explicit interfaces (`providers/base.*`) and never leak external payload formats into domain services or React components.
2. **Deterministic Domain Core:** Risk classification (`rules.*`), Voronoi mileage weighting (`sampler.*`), and lexicographical route ranking (`comparison_service.*`) are pure functions with zero I/O.
3. **Zero-Latency 0–48h Map Scrubbing:** A single `/api/v1/routes/analyze/` request fetches both progressive ETA checkpoint weather and a deduplicated 49-hour (`0..48h`) corridor forecast grid, allowing the frontend forecast slider and Canvas heatmap to update smoothly at 60 FPS with zero extra network requests.
4. **Honest Failure Handling:** Upstream timeouts, missing tokens, invalid addresses, or missing forecast timestamps return structured HTTP error codes or explicit `unavailable` checkpoint states rather than silently fabricating data.

---

## 2. System Architecture Diagram

```mermaid
flowchart TB
    subgraph Client["React 19 + TypeScript + Vite Frontend"]
        UI["TripPlannerForm & Navigation"]
        Cards["RecommendationBanner & RouteComparisonCards"]
        Map["CorridorRoutesMap (React Leaflet)"]
        Heatmap["CorridorHeatmapLayer (HTML5 Canvas Pane z=350)"]
        Slider["ForecastTimelineSlider (0–48h Projection Engine)"]
        Charts["WeatherSummaryPanel (Recharts) & CheckpointDetailsTable"]
    end

    subgraph Edge["Nginx / Reverse Proxy (Production)"]
        Proxy["TLS Termination · Gzip · Security Headers · /api/ Proxy"]
    end

    subgraph Backend["Django 5 + DRF API (Uvicorn ASGI) / Express Preview Mirror"]
        API["REST Views & Input Serializers\n(/api/v1/health, /locations/validate, /routes/analyze, /trips, ...)"]
        RoutingSvc["Routing & Geocoding Services\n(Up to 3 Alternatives, 1h Geocode Cache, Nominatim Rate Limit)"]
        WeatherSvc["Checkpoint Sampler (10/25/50 mi)\nParallel Fetch, Progressive ETA & 15-min TTL Cache"]
        RiskSvc["Spotter Risk & Load-Weight Engine\n(Shared shared/spotter-risk-rules.json)"]
        CompareSvc["Lexicographic Comparison & Ranker\n(No Travel Gate → Severe → High → Avg → Time)"]
    end

    subgraph External["External APIs & Data Layer"]
        Mapbox["Mapbox Directions & Geocoding API\n(or Live OSRM + Nominatim)"]
        OpenMeteo["Open-Meteo Hourly Forecast API\n(0–48h Horizon)"]
        Postgres[("PostgreSQL 16\n(SSL + Pooled)")]
    end

    UI --> Proxy
    Cards --> Proxy
    Map --> Heatmap
    Slider --> Map
    Slider --> Cards
    Slider --> Charts
    Proxy --> API
    API --> RoutingSvc
    RoutingSvc --> Mapbox
    API --> WeatherSvc
    WeatherSvc --> OpenMeteo
    API --> RiskSvc
    RiskSvc --> CompareSvc
    API --> Postgres
```

---

## 3. End-to-End Request Flow (`POST /api/v1/routes/analyze/`)

```mermaid
sequenceDiagram
    autonumber
    participant Driver as React Dashboard
    participant API as Backend API (/api/v1/routes/analyze/)
    participant Geo as Mapbox / OSRM + Nominatim
    participant Meteo as Open-Meteo API
    participant Engine as Risk & Comparison Engine

    Driver->>API: POST origin, destination, departure_time, load_weight_lbs, checkpoint_interval_miles
    API->>API: Validate inputs (interval in 10/25/50, weight 0–120,000 lb, ISO-8601 date)
    API->>Geo: Geocode origin & destination + request up to 3 alternative GeoJSON routes
    Geo-->>API: 1–3 real routes (distance, duration, geometry, highway summary)
    API->>API: Sample checkpoints along each polyline (10/25/50 mi) + compute Voronoi segment_miles & progressive ETAs
    API->>Meteo: Batched, coordinate-deduplicated 48h hourly forecast requests (cached 15 min)
    Meteo-->>API: Hourly wind (mph), rain (in/hr), snow (cm/hr → in/hr), temp (°F)
    API->>Engine: Evaluate wind/rain/snow + load-weight rules per checkpoint
    Engine->>Engine: Aggregate segment-weighted risk miles & rank routes lexicographically
    Engine-->>API: Ranked routes, recommendation explanation, and 49-hour corridor_heatmap grid
    API-->>Driver: 200 OK JSON payload (renders map, heatmap, cards, charts, and table)
```

---

## 4. Backend Architecture (`backend/` & `server/`)

Both the primary **Django REST Framework + PostgreSQL** backend (`backend/`) and the **Express TypeScript preview mirror** (`server.ts` + `server/`) follow the same modular domain boundaries and JSON contract:

| Module | Django Path (`backend/apps/`) | Express Mirror (`server/`) | Responsibility |
| :--- | :--- | :--- | :--- |
| **Health** | `health/views.py` | `server.ts` (`handleHealth`) | Service health, DB check, active routing provider, integration flags. |
| **Routing** | `routing/providers/*`, `routing/services/*` | `routing/providers/*`, `routing/services/*` | Geocoding & Directions abstraction (Mapbox primary, OSRM/Nominatim live fallback), 1-hour geocoding cache, and 1 req/sec Nominatim rate limiter. |
| **Weather** | `weather/sampler.py`, `weather/providers/open_meteo.py`, `weather/cache.py` | `weather/sampler.ts`, `weather/providers/openMeteo.ts`, `weather/cache.ts` | Geodesic polyline interpolation, progressive ETA estimation, sustained wind + wind gusts + precipitation unit conversion, TTL cache, 48h grid builder. |
| **Risk** | `risk/rules.py`, `risk/services/risk_service.py` | `risk/rules.ts`, `risk/riskService.ts` | Exact Spotter thresholds & load-weight escalation loaded from shared `shared/spotter-risk-rules.json` (also shared by frontend `forecastProjection.ts`). |
| **Comparison & Persistence** | `risk/services/comparison_service.py`, `risk/services/analyze_service.py`, `risk/models.py` (`AnalyzedTrip`) | `risk/comparisonService.ts`, `risk/analyzeService.ts`, `risk/tripStore.ts` | Parallel route weather orchestration, segment-weighted mileage aggregation, No Travel safety gate, lexicographic 4-tier ranking, and `/api/v1/trips/` trip history persistence. |
| **Live Monitoring** | `monitoring/services/monitor_manager.py`, `monitoring/views.py`, `monitoring/ws_app.py` (ASGI) | `monitoring/monitorManager.ts`, `monitoring/wsServer.ts` (`ws`) | Server-authoritative live trip sessions, GPS route snapping, scheduled uncached Open-Meteo refreshes, hazard alert diffing, and `/ws/monitoring` WebSocket fan-out. |

### Runtime Parity Rationale
The AI Studio preview runtime runs Node.js 22 without `pip` or a local PostgreSQL service. Maintaining an identical TypeScript REST + WebSocket API mirror in `server/` allows the live interactive web app to execute real routing, live Open-Meteo weather, Spotter risk/ranking, and live WebSocket monitoring in preview while `backend/` delivers the full production **Python + Django REST Framework + ASGI WebSockets + PostgreSQL + Pytest** stack ready for Docker or Render deployment.

---

## 5. Frontend Architecture (`frontend/src/`)

- **State & Data Flow:** `useTripAnalysis` orchestrates `/api/v1/routes/analyze/` with `AbortController` cancellation, strict error normalization, and syncs recent trips with `/api/v1/trips/` (with `localStorage` fallback).
- **Map & Heatmap Performance:**
  - Uses keyless Esri World Street Map tiles by default (`VITE_MAP_TILE_URL` configurable) with clean highway readability and zero API-key watermarks.
  - `geometrySimplify.ts` applies iterative Douglas-Peucker simplification before Leaflet rendering to keep multi-hundred-mile polylines responsive.
  - `CorridorRoutesMap.tsx` enables Leaflet `preferCanvas`, memoizes route layers, and isolates the spatial heatmap in a dedicated Leaflet pane (`zIndex: 350`) strictly underneath polylines (`400`) and checkpoint markers (`600`). Missing weather slots are skipped cleanly rather than tinted green.
  - `forecastProjection.ts` dynamically re-evaluates checkpoint risks, load-weight rules, and route rankings for any forecast hour `0..48` using `shared/spotter-risk-rules.json` and the pre-fetched `corridor_heatmap` matrix without re-querying Open-Meteo.
- **Demo Mode Separation:** `frontend/src/data/demoScenarios.ts` provides two opt-in deterministic fixtures (*Rocky Mountain Storm* and *Plains Blizzard — All Unsafe*) clearly badged in the UI and completely decoupled from live API error states.

---

## 6. Security & Production Hardening

- **Secrets Management:** `MAPBOX_ACCESS_TOKEN`, `DJANGO_SECRET_KEY`, and PostgreSQL credentials are read exclusively from server-side environment variables and never exposed to the Vite client bundle.
- **Transport & HTTP Headers:** Production Django (`DJANGO_DEBUG=false`) enforces `SECURE_SSL_REDIRECT`, HSTS (`31536000s`), `SECURE_CONTENT_TYPE_NOSNIFF`, `X_FRAME_OPTIONS = "DENY"`, `SESSION_COOKIE_SECURE`, `CSRF_COOKIE_SECURE`, and `POSTGRES_SSLMODE=require`. Nginx and Express set `Permissions-Policy: geolocation=(self)` to allow opt-in live GPS monitoring on the app origin.
- **CORS & Throttling:** Explicit origin allowlist (`CORS_ALLOWED_ORIGINS` — never wildcard), 2 MB JSON payload limit, malformed-JSON handling (`400 INVALID_JSON`), DRF anonymous rate throttling (`60/min` default in production), and 1 req/sec Nominatim rate limiting.
- **Horizontal Scaling Path:** Single-worker Uvicorn ASGI uses in-process WebSocket rooms and `LocMemCache`; multi-worker production clusters can adopt Redis (`django-redis` + `channels_redis`) without altering domain services or client contracts.
