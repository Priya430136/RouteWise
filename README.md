<p align="left">
  <img src="./public/assets/aistudio/image_c457d6ec.png" alt="RouteWise logo" width="76" />
</p>

# RouteWise — Smarter Routes. Safer Journeys.

**Intelligent Truck Routing Platform** · *Weather-aware route planning and risk intelligence for commercial trucking.*

RouteWise is a full-stack commercial fleet routing and weather-risk decision platform built for the Spotter Full Stack Developer assessment. It helps truck drivers and dispatchers compare alternative highway corridors using real-time multi-route directions, progressive ETA-matched weather forecasts, trailer load-weight wind rules, deterministic safety ranking, and an interactive 0–48 hour corridor weather heatmap.

---

## Table of Contents

1. [Problem Statement](#problem-statement)
2. [Key Features](#key-features)
3. [Technology Stack](#technology-stack)
4. [Architecture Overview](#architecture-overview)
5. [Folder Structure](#folder-structure)
6. [Installation & Environment Setup](#installation--environment-setup)
7. [Running Frontend & Backend](#running-frontend--backend)
8. [API Endpoint Summary](#api-endpoint-summary)
9. [Routing API Integration](#routing-api-integration)
10. [Weather API Integration](#weather-api-integration)
11. [Risk Calculation Methodology](#risk-calculation-methodology)
12. [Route Recommendation Methodology](#route-recommendation-methodology)
13. [Testing](#testing)
14. [Deployment](#deployment)
15. [Screenshots](#screenshots)
16. [Spotter Assignment Requirement Checklist](#spotter-assignment-requirement-checklist)

---

## Problem Statement

Commercial tractor-trailers face severe safety hazards from crosswinds, heavy rain, and snow—risks that escalate sharply based on cargo weight and change hour-by-hour as a truck travels hundreds of miles. Standard navigation apps optimize purely for shortest travel time and ignore forecasted conditions at the exact time a truck reaches each milepost.

RouteWise solves this by:
- Generating up to **3 real highway route alternatives** between origin and destination.
- Sampling weather every **10, 25, or 50 miles** along each route polyline using each checkpoint's **estimated arrival time (ETA)** rather than departure time.
- Applying exact **wind, rain, snow, and load-weight escalation rules**.
- Ranking corridors deterministically so safety always outweighs raw speed while flagging **No Travel** corridors clearly.

---

## Key Features

- **Trip Planner & Strict Validation:** Origin, destination, departure date/time, truck load weight (`0–120,000 lb`), and checkpoint interval selector (`10`, `25`, or `50` miles) with clear client and server validation.
- **Multi-Route Comparison & Recommendation Engine:** Side-by-side route cards showing distance, duration, ETA, Severe miles, High-risk miles, average risk score, safety status, No Travel warnings, and a highlighted recommendation banner explaining *why* the optimal route won.
- **Interactive React Leaflet Corridor Map:** Displays all alternative routes in distinguishable colors, highlights the recommended route with high-contrast casing, marks Origin (**A**) and Destination (**B**), and renders risk-coded checkpoint markers (`Green / Yellow / Orange / Red / Dark Red`) with detailed weather & risk popups.
- **0–48 Hour Corridor Weather Heatmap & Forecast Slider:** Hardware-accelerated HTML5 Canvas heatmap mounted in a dedicated Leaflet pane beneath route lines and markers, supporting **Risk**, **Wind**, and **Precipitation** overlays, Play/Pause animation, clickable hourly peak-risk strip, and both **Departure Shift (ETA)** and **Corridor Snapshot** projection modes.
- **Weather Analytics & Checkpoint Telemetry:** Recharts risk-mileage distribution bar chart, wind-speed corridor profile area chart, critical checkpoint quick-jump cards, and a filterable, searchable checkpoint table with CSV export.
- **Landing Page & Operations Navigation:** Branded editorial landing page (`/`) leading directly into the live **Route Planner Dashboard** (`/dashboard`), **Live Fleet Monitor** (`/monitor`), **Risk Rules Reference** (`/risk-rules`), and **Recent Trips** (`/trips`).
- **Real-Time Trip Monitoring & Live Hazard Alerts:** Start live WebSocket monitoring (`/ws/monitoring`) for any analyzed route to stream real browser GPS coordinates or record dispatcher milepost check-ins, track the live truck marker on the Leaflet corridor map, trigger scheduled or on-demand uncached Open-Meteo weather re-checks, and broadcast hazard alerts across connected dispatchers.
- **Explicit Demo Mode (Separate from Live API):** Real API errors are never hidden or replaced with mock data. Reviewers can optionally launch deterministic 3-route sample scenarios (including a *Rocky Mountain Crosswind Storm* and an *All-Routes-Unsafe Plains Blizzard*) via an explicitly labelled Demo Mode banner.

---

## Technology Stack

| Layer | Technologies |
| :--- | :--- |
| **Frontend** | React 19, TypeScript, Vite 8, Tailwind CSS v4, React Router v7, Axios, React Leaflet v5, Leaflet, Recharts, Lucide React, Motion (`motion/react`) |
| **Backend (Primary Deliverable)** | Python 3.11+, Django 5.1, Django REST Framework 3.15, ASGI 3.0 WebSockets (`uvicorn[standard]`), PostgreSQL 16 (`psycopg`), Django CORS Headers, `httpx` |
| **Preview / Dev API Mirror** | Node.js 22, Express 4, `ws` WebSocket Server, TypeScript (`server.ts` + `server/`) — shares the exact REST & WebSocket contract for zero-setup preview |
| **External APIs** | Mapbox Directions & Geocoding API (primary), OSRM + Nominatim (live fallback when `MAPBOX_ACCESS_TOKEN` is not configured), Open-Meteo Forecast API |
| **Testing** | Pytest, `pytest-django`, Python `unittest`, Vitest 5 |
| **Deployment** | Docker, Multi-stage Nginx + Uvicorn ASGI Dockerfiles, Docker Compose (dev & prod), Render Blueprint (`render.yaml`) |

---

## Architecture Overview

See [`ARCHITECTURE.md`](./ARCHITECTURE.md) for the full system specification and sequence diagrams.

```text
┌────────────────────────────────────────────────────────────────────────────┐
│                     React + TypeScript + Vite Frontend                     │
│  TripPlannerForm · RouteComparisonCards · CorridorRoutesMap (Leaflet +     │
│  Canvas Heatmap + 0-48h Slider) · WeatherSummaryPanel · CheckpointTable    │
└───────────────────────────────────┬────────────────────────────────────────┘
                                    │ HTTPS / JSON (/api/v1/*)
                                    ▼
┌────────────────────────────────────────────────────────────────────────────┐
│            Django REST Framework API (or Express Preview Mirror)           │
│  Input Validation · CORS Allowlist · Security Headers · Rate Throttling    │
│  ┌──────────────┐  ┌───────────────────┐  ┌──────────────┐  ┌───────────┐ │
│  │ Routing App  │─▶│ Weather App       │─▶│ Risk Engine  │─▶│ Ranker &  │ │
│  │ Geocoding +  │  │ 10/25/50 mi ETA   │  │ Spotter Wind │  │ Lexico-   │ │
│  │ Up to 3 Rts  │  │ Sampling + Cache  │  │ Rain/Snow +  │  │ graphic   │ │
│  │ (GeoJSON)    │  │ + 48h Grid Matrix │  │ Load Rules   │  │ Selector  │ │
│  └──────┬───────┘  └─────────┬─────────┘  └──────────────┘  └───────────┘ │
└─────────┼────────────────────┼────────────────────────────────────┬────────┘
          │                    │                                    │
          ▼                    ▼                                    ▼
┌──────────────────┐  ┌──────────────────┐               ┌───────────────────┐
│ Mapbox API       │  │ Open-Meteo API   │               │ PostgreSQL 16     │
│ (or Live OSRM +  │  │ Hourly Forecasts │               │ Production DB     │
│  Nominatim)      │  │ (0–48h Horizon)  │               │ (SSL / Pooled)    │
└──────────────────┘  └──────────────────┘               └───────────────────┘
```

---

## Folder Structure

```text
/
├── backend/                          # Python + Django REST Framework + PostgreSQL
│   ├── config/                       # settings.py (dev/prod), urls.py, wsgi.py, asgi.py
│   ├── apps/
│   │   ├── health/                   # GET /api/v1/health/ + tests
│   │   ├── routing/                  # Geocoding & Directions providers (Mapbox + OSRM/Nominatim), serializers, views, tests
│   │   ├── weather/                  # Polyline checkpoint sampler, progressive ETA engine, Open-Meteo client, cache, tests
│   │   ├── risk/                     # Spotter thresholds, load-weight rules, AnalyzedTrip PostgreSQL model, comparison engine, views, tests
│   │   └── monitoring/               # Server-authoritative real-time monitoring, DRF endpoints, ASGI /ws/monitoring handler, tests
│   ├── Dockerfile                    # Production non-root Uvicorn ASGI image (HTTP + WebSockets) with healthcheck
│   ├── manage.py
│   ├── pytest.ini
│   ├── requirements.txt
│   └── .env.example
├── shared/
│   └── spotter-risk-rules.json       # Single source of truth for Spotter wind/rain/snow & load-weight thresholds (Python + TS)
├── frontend/                         # React + TypeScript + Tailwind CSS
│   ├── Dockerfile                    # Multi-stage Node 22 build → Nginx Alpine runtime
│   ├── nginx.conf                    # SPA fallback, /api/ and /ws/ reverse proxy, gzip, security headers
│   ├── .env.example
│   └── src/
│       ├── components/
│       │   ├── checkpoints/          # Filterable checkpoint telemetry table & CSV export
│       │   ├── common/               # ErrorBoundary
│       │   ├── dashboard/            # Empty, Loading Skeleton, and Error states
│       │   ├── layout/               # Navy sidebar shell & responsive navigation
│       │   ├── map/                  # CorridorRoutesMap (with Live Truck Marker), CorridorHeatmapLayer, ForecastTimelineSlider
│       │   ├── monitoring/           # LiveMonitoringPanel (GPS/check-in telemetry, weather refresh, hazard alert feed)
│       │   ├── planner/              # TripPlannerForm with validation
│       │   ├── routes/               # RecommendationBanner, RouteComparisonCards
│       │   └── weather/              # Recharts WeatherSummaryPanel
│       ├── config/                   # Central appConfig & Spotter reference table
│       ├── data/                     # Explicit opt-in deterministic demo fixtures
│       ├── hooks/                    # useTripAnalysis, useHealthCheck, useLiveMonitoring, useFleetMonitorStream
│       ├── pages/                    # LandingPage, RoutePlannerPage, LiveMonitorPage, RiskRulesPage, SavedTripsPage
│       ├── services/                 # Axios httpClient, typed API services, WebSocket monitoring service
│       ├── styles/                   # Tailwind v4 tokens & typography
│       ├── types/                    # TypeScript API, analysis & real-time monitoring interfaces
│       ├── utils/                    # Forecast projection, Douglas-Peucker simplification, risk styles, formatters
│       └── __tests__/                # Frontend Vitest unit tests
├── server/                           # TypeScript Express + ws API mirror (parity with Django ASGI backend)
│   ├── routing/                      # Mapbox + OSRM/Nominatim providers & validation
│   ├── weather/                      # Polyline sampler, Open-Meteo client & TTL cache
│   ├── risk/                         # Spotter risk engine, comparison service, recommendation orchestrator
│   ├── monitoring/                   # TripMonitorManager + WebSocket server on /ws/monitoring
│   └── __tests__/                    # Backend unit, HTTP & multi-client WebSocket integration tests (Vitest)
├── docs/
│   ├── API.md                        # Complete REST & WebSocket API endpoint specification
│   └── TESTING_SUMMARY.md            # Test matrix, results, and reproduction commands
├── server.ts                         # Express + WebSocket + Vite server entrypoint (port 3000)
├── docker-compose.yml                # Local PostgreSQL + Django ASGI + Nginx stack
├── docker-compose.prod.yml           # Production PostgreSQL + Uvicorn ASGI + Nginx stack
├── render.yaml                       # Render Blueprint for one-click cloud deployment
├── ARCHITECTURE.md                   # Detailed architecture & data flow documentation
├── .env.example                      # Root environment template
└── README.md
```

---

## Installation & Environment Setup

### Prerequisites
- **Node.js 20+** and **npm**
- **Python 3.11+** (for standalone Django execution) or **Docker & Docker Compose** (recommended for full PostgreSQL + Django + React stack)
- Optional: A **Mapbox Access Token** (`MAPBOX_ACCESS_TOKEN`) for Mapbox Directions & Geocoding. If omitted, RouteWise automatically uses live OSRM + Nominatim routing with zero fabricated routes.

### 1. Clone and Configure Environment Files

```bash
cp .env.example .env
cp backend/.env.example backend/.env
cp frontend/.env.example frontend/.env
```

Never commit `.env`, `backend/.env`, or `frontend/.env` (all are excluded by `.gitignore`).

### Key Environment Variables

| Variable | Scope | Description |
| :--- | :--- | :--- |
| `DJANGO_SECRET_KEY` | Backend | Cryptographic signing key (required when `DJANGO_DEBUG=false`). |
| `DJANGO_DEBUG` | Backend | Set to `false` in production; enforces HTTPS, HSTS, and secret key check. |
| `DJANGO_ALLOWED_HOSTS` | Backend | Comma-separated hostnames permitted by Django. |
| `DATABASE_URL` | Backend | Standard `postgresql://user:pass@host:5432/db?sslmode=require` URI (or set discrete `POSTGRES_*` vars). |
| `POSTGRES_SSLMODE` | Backend | PostgreSQL TLS mode (`require` in production, `prefer` or `disable` locally). |
| `CORS_ALLOWED_ORIGINS` | Backend | Explicit comma-separated frontend origins allowed to call `/api/v1/*`. |
| `ROUTING_PROVIDER` | Backend | `mapbox` (primary when token set) or `osrm` (live public OSRM + Nominatim fallback). |
| `MAPBOX_ACCESS_TOKEN` | Backend | Server-side only Mapbox token (never prefixed with `VITE_`). |
| `OPEN_METEO_BASE_URL` | Backend | Defaults to `https://api.open-meteo.com/v1/forecast`. |
| `VITE_API_BASE_URL` | Frontend | `/api/v1` (same-origin proxy) or `http://localhost:8000/api/v1` (standalone Django). |

---

## Running Frontend & Backend

### Option 1: Full Stack via Docker Compose (PostgreSQL + Django + React/Nginx)

```bash
docker compose up --build
```
- Frontend Dashboard: `http://localhost:8080`
- Django REST API: `http://localhost:8000/api/v1/health/`
- PostgreSQL 16: `localhost:5432`

### Option 2: Local Python Virtualenv (Django) + Vite Frontend

```bash
# Terminal 1 — Django Backend (Port 8000)
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
python manage.py migrate
python manage.py runserver 0.0.0.0:8000

# Terminal 2 — React Frontend (Port 3000)
# Set VITE_API_BASE_URL=http://localhost:8000/api/v1 in .env
npm install
npm run dev
```

### Option 3: Zero-Setup Preview Mode (Express API Mirror + Vite on Port 3000)

```bash
npm install
npm run dev
```
Runs both the React SPA and the TypeScript API mirror on `http://localhost:3000` with live routing and Open-Meteo weather.

---

## API Endpoint Summary

Full schemas, validation errors, and `curl` examples are documented in [`docs/API.md`](./docs/API.md).

| Method | Endpoint | Purpose |
| :--- | :--- | :--- |
| `GET` | `/api/v1/health/` | Service health, DB readiness, active routing provider, and integration checks. |
| `GET` / `POST` | `/api/v1/locations/validate/` | Geocode and validate an origin/destination string via Mapbox or Nominatim. |
| `POST` | `/api/v1/routes/generate/` | Generate up to 3 alternative GeoJSON driving routes between origin and destination. |
| `POST` | `/api/v1/weather/checkpoints/` | Sample checkpoints along a route polyline at 10/25/50 mi and fetch ETA-matched weather. |
| `POST` | `/api/v1/routes/weather/` | Generate routes and attach ETA-matched Open-Meteo forecasts to all checkpoints. |
| `POST` | `/api/v1/risk/evaluate/` | Evaluate Spotter wind/rain/snow & load-weight risk rules for supplied checkpoint weather. |
| `POST` | `/api/v1/routes/analyze/` | End-to-end trip analysis: routing, ETA weather (incl. wind gusts), 48h heatmap grid, risk scoring, comparison, recommendation, and PostgreSQL persistence. |
| `GET` / `DELETE` | `/api/v1/trips/` & `/api/v1/trips/:id/` | List, retrieve, delete, or clear persisted trip analyses stored in PostgreSQL (`AnalyzedTrip`). |
| `GET` / `POST` | `/api/v1/monitoring/sessions/` | List active live-monitoring fleet sessions or start a new real-time monitoring session. |
| `GET` / `POST` | `/api/v1/monitoring/sessions/:id/...` | Read session state, post GPS/milepost telemetry, trigger live weather refresh, acknowledge alerts, or stop monitoring. |
| `WS` | `/ws/monitoring` | Real-time bidirectional WebSocket stream for live telemetry, scheduled weather alerts, and fleet room updates. |

---

## Routing API Integration

- **Provider Abstraction:** Routing and geocoding are isolated behind abstract provider interfaces (`RoutingProvider`, `GeocodingProvider`) and a factory (`providers/factory.py` and `server/routing/providers/factory.ts`), keeping external HTTP logic strictly separate from business rules.
- **Mapbox Directions API (Primary):** Requests `geometries=geojson`, `overview=full`, `alternatives=true`, and `annotations=duration,distance` for up to 3 alternative corridors.
- **OSRM + Nominatim (Live Fallback):** When `MAPBOX_ACCESS_TOKEN` is omitted or `ROUTING_PROVIDER=osrm` is set, live OSRM requests `alternatives=3&steps=true&geometries=geojson&overview=full` to return real highway geometries and highway summaries. Nominatim requests are protected by a server-side 1-hour geocoding cache and a 1 req/sec fair-use rate limiter.
- **No Route Fabrication:** If a provider returns fewer than 3 routes (for example, a rural highway with only 1 corridor), RouteWise returns only the real routes and attaches a transparent notice instead of fabricating fake alternatives.
- **Failure Handling:** Invalid locations (`404`), missing tokens (`503`), upstream failures (`502`), timeouts (`504`), and rate limits (`429`) are mapped to structured JSON error payloads.
- **Commercial Routing Scope Note:** Mapbox `driving` and public OSRM `car` profiles compute standard highway routes without commercial bridge-clearance, hazmat, or weight-restricted road avoidance, and ETA progression assumes continuous driving without DOT Hours-of-Service (HOS) rest breaks. Swapping in a commercial truck routing profile (e.g., HERE Truck Routing or Trimble PC*MILER) requires adding one new `RoutingProvider` adapter with zero changes to weather, risk, or comparison services.

---

## Weather API Integration

- **Polyline Checkpoint Sampling (`10 / 25 / 50` miles):** Walks cumulative geodesic (Haversine) distance along the actual route GeoJSON polyline, linearly interpolating coordinates at exact milepost intervals and including both origin and destination checkpoints.
- **Progressive ETA Calculation:** Each checkpoint's `estimated_arrival_time` is calculated from `departure_time` using cumulative route duration (preferring per-segment durations when provided, or proportional `elapsed = duration * (mile_marker / total_distance)` when only total duration is available—explicitly documented in the response `eta_estimation_method` and `eta_approximation_note`).
- **Voronoi Segment Mileage:** Each checkpoint represents the mileage halfway to the previous and next checkpoint (`segment_miles`), ensuring risk-mile totals equal the true route distance rather than raw checkpoint counts.
- **Open-Meteo Forecast API:** Fetches hourly `wind_speed_10m` (mph), `wind_gusts_10m` (mph), `rain` (in/hr), `snowfall` (cm/hr converted to in/hr via `cm / 2.54`), and `temperature_2m` (°F) in parallel across routes using batched, coordinate-deduplicated requests with a 15-minute TTL cache (`900s`).
- **0–48 Hour Horizon:** Checkpoints within the 48-hour forecast window receive nearest-hour forecast data; checkpoints beyond 48 hours or with missing upstream data are explicitly marked `unavailable` and never fabricated as `Low`.

---

## Risk Calculation Methodology

Thresholds and load-weight rules are centralized in `shared/spotter-risk-rules.json` and consumed identically by `backend/apps/risk/rules.py`, `server/risk/rules.ts`, and `frontend/src/utils/forecastProjection.ts` (verified by automated cross-stack parity tests):

| Condition | Low (1) | Moderate (2) | High (3) | Severe (4) | No Travel (5) |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Wind (mph)** | `< 25` | `25 – < 35` | `35 – < 45` | `45 – < 55` | `>= 55` |
| **Rain (in/hr)** | `< 0.10` | `0.10 – < 0.25` | `0.25 – < 0.50` | `0.50 – 1.00` | `> 1.00` |
| **Snow (in/hr)** | `< 0.50` | `0.50 – < 1.00` | `1.00 – < 2.00` | `2.00 – 3.00` | `> 3.00` |

**Boundary Transition Convention:** Where table endpoints touch (e.g., `25`, `35`, `45`, `0.10`, `0.25`, `0.50`, `1.0`, `2.0`), the lower bound of the higher risk category is used as the transition point (`rain > 1.00` and `snow > 3.00` are strictly greater than).

**Truck Load-Weight Escalation Rules (applied to wind):**
- Wind `>= 55 mph` → **No Travel** (any load weight)
- Wind `45 – < 55 mph` **AND** load `> 30,000 lb` → **No Travel**
- Wind `35 – < 45 mph` **AND** load `> 40,000 lb` → **Severe**

**Overall Checkpoint Risk:** `max(wind_risk_after_load, rain_risk, snow_risk)` with recorded primary contributing factors and human-readable explanation.

---

## Route Recommendation Methodology

Implemented in `backend/apps/risk/services/comparison_service.py` and `server/risk/comparisonService.ts` using deterministic lexicographical ordering:

0. **No Travel Safety Gate:** Any route containing a `No Travel` checkpoint (`no_travel_miles > 0` or `has_no_travel = true`) is flagged unsafe and **never recommended** if a traversable alternative exists. If **all** routes contain `No Travel` conditions, `recommended_route_id` is `null` and a clear travel-delay advisory is returned.
1. **Priority 1:** Fewest **Severe** miles (`segment_miles`-weighted)
2. **Priority 2:** Fewest **High** miles (`segment_miles`-weighted)
3. **Priority 3:** Lowest distance-weighted **Average Risk Score**
4. **Priority 4:** Shortest **Travel Time** (`duration_seconds`)

---

## Testing

See [`docs/TESTING_SUMMARY.md`](./docs/TESTING_SUMMARY.md) for the complete test matrix and results.

```bash
# Frontend + Express backend unit, HTTP, parity & WebSocket integration tests
npm test

# TypeScript strict type-check & production Vite bundle
npm run lint
npm run build

# Python syntax check & pure-Python risk/comparison/monitoring unit tests (23 tests)
python3 -m py_compile $(find backend -name "*.py")
PYTHONPATH=backend python3 -m unittest \
  backend/apps/risk/tests/test_risk_engine.py \
  backend/apps/risk/tests/test_route_comparison.py \
  backend/apps/monitoring/tests/test_monitoring_manager.py -v

# Full Django + DRF Pytest suite (inside backend virtualenv or Docker container)
cd backend && DJANGO_USE_SQLITE_FOR_TESTS=true pytest
```

---

## Deployment

### Option A — Production Docker Compose (PostgreSQL + Uvicorn ASGI + Nginx)

```bash
# Set required production environment variables in shell or .env
export DJANGO_SECRET_KEY="$(python3 -c 'import secrets; print(secrets.token_urlsafe(50))')"
export DJANGO_ALLOWED_HOSTS="routewise.example.com"
export CORS_ALLOWED_ORIGINS="https://routewise.example.com"
export CSRF_TRUSTED_ORIGINS="https://routewise.example.com"
export POSTGRES_DB="routewise"
export POSTGRES_USER="routewise_user"
export POSTGRES_PASSWORD="strong_random_password"
export MAPBOX_ACCESS_TOKEN="your_mapbox_token"

docker compose -f docker-compose.prod.yml up -d --build
```

### Option B — Render Cloud Blueprint (`render.yaml`)

1. Push the repository to GitHub.
2. In the Render Dashboard, choose **New → Blueprint** and select this repository.
3. Render automatically provisions:
   - `routewise-db`: Managed PostgreSQL 16 database (`sslmode=require`).
   - `routewise-api`: Dockerized Django + Uvicorn ASGI API (HTTP + `/ws/monitoring` WebSockets) with `/api/v1/health/` checks, auto-generated `DJANGO_SECRET_KEY`, and DRF rate throttling.
   - `routewise-web`: Static React/Vite SPA with client-side router rewrites.
4. Set `MAPBOX_ACCESS_TOKEN`, `CORS_ALLOWED_ORIGINS`, `CSRF_TRUSTED_ORIGINS`, and `VITE_API_BASE_URL` in Render's Environment tab (never in source control).

### Production Scaling Note
Single-worker Uvicorn ASGI runs cleanly for assessment and small fleet deployments using in-process monitoring state and Django `LocMemCache`. For multi-worker horizontal scaling, swap Django's cache backend to Redis (`django-redis`) and back live WebSocket session fan-out with Redis Pub/Sub or Django Channels (`channels_redis`).

---

## Screenshots

> Capture these 4 views for the Loom walkthrough and GitHub submission:

| View | Suggested Capture Path | What to Highlight |
| :--- | :--- | :--- |
| **1. Trip Planner & Route Comparison** | `docs/screenshots/01-route-comparison.png` | Input panel, highlighted recommended route banner, and 3 route comparison cards with risk-mile deltas. |
| **2. Interactive Map & Checkpoint Popup** | `docs/screenshots/02-interactive-map.png` | Color-coded routes, Origin/Destination pins, risk markers, and an open checkpoint popup showing ETA, wind/rain/snow, and load-rule reason. |
| **3. 0–48h Corridor Weather Heatmap** | `docs/screenshots/03-weather-heatmap.png` | Canvas weather heatmap below route lines with the 0–48h slider scrubbed forward to show shifting weather risk. |
| **4. Weather Analytics & Checkpoint Table** | `docs/screenshots/04-analytics-table.png` | Recharts risk-mile bar chart, wind profile chart, and filterable checkpoint telemetry table. |

---

## Spotter Assignment Requirement Checklist

| Assignment Requirement (PDF) | Status | Implementation Evidence / Relevant Files | Remaining Work |
| :--- | :--- | :--- | :--- |
| **React + Django web app** | Implemented & Verified | React 19 + TS (`frontend/`) + Django 5 / DRF (`backend/`) + Express preview parity (`server.ts`) | Run `docker compose up` in target host to exercise live Django + Postgres runtime |
| **Inputs: Origin, Destination, Departure date/time, Load weight** | Implemented & Verified | `frontend/src/components/planner/TripPlannerForm.tsx`, `backend/apps/routing/serializers.py`, `server/routing/validation.ts` | None |
| **Generate 3 route options using a routing API** | Implemented & Verified | `backend/apps/routing/providers/mapbox_directions.py`, `osrm_directions.py`, `server/routing/providers/` (up to 3 real routes, never fabricated) | Supply `MAPBOX_ACCESS_TOKEN` in production env for Mapbox Directions |
| **Sample weather every 10 / 25 / 50 miles using checkpoint ETA** | Implemented & Verified | `backend/apps/weather/sampler.py`, `weather_service.py`, `server/weather/sampler.ts`, `weatherService.ts` | None |
| **Calculate weather risk using exact wind/rain/snow thresholds** | Implemented & Verified | `backend/apps/risk/rules.py`, `server/risk/rules.ts` (tested across 42 TS + 12 Python boundary tests) | None |
| **Apply truck load rules (`>=55`, `45–54 + >30k`, `35–44 + >40k`)** | Implemented & Verified | `backend/apps/risk/rules.py`, `server/risk/rules.ts`, verified via unit tests & live HTTP `/api/v1/risk/evaluate/` | None |
| **Recommend best route (Fewest Severe → Fewest High → Lowest avg risk → Shortest time) + No Travel safety gate** | Implemented & Verified | `backend/apps/risk/services/comparison_service.py`, `server/risk/comparisonService.ts` (25 Python + 7 TS comparison tests) | None |
| **Show all routes, checkpoints, risk levels, ETAs, and route summaries on a map** | Implemented & Verified | `frontend/src/components/map/CorridorRoutesMap.tsx`, `frontend/src/components/routes/RouteComparisonCards.tsx` | None |
| **Weather heatmap along trip corridor with 0–48 hour forecast slider** | Implemented & Verified | `frontend/src/components/map/CorridorHeatmapLayer.tsx`, `ForecastTimelineSlider.tsx`, `frontend/src/utils/forecastProjection.ts` | None |
| **Deliverables: GitHub repo, Hosted app, 5–10 min Loom walkthrough** | Ready for Deployment | Production Dockerfiles, `docker-compose.prod.yml`, `render.yaml`, `README.md`, `docs/API.md`, `docs/TESTING_SUMMARY.md` | Push to GitHub, deploy via Render/Docker, record 5–10 min Loom walkthrough |
