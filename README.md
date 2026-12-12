<p align="left">
  <img src="./public/assets/aistudio/image_c457d6ec.png" alt="RouteWise logo" width="68" />
</p>

# RouteWise — Smarter Routes. Safer Journeys.

Weather-aware commercial truck routing and risk intelligence platform built for the Spotter Full Stack Developer assessment. RouteWise compares up to 3 real highway routes using progressive ETA-matched Open-Meteo forecasts, trailer load-weight wind rules, deterministic safety ranking, and an interactive 0–48 hour corridor weather heatmap.

---

## Core Features

- **Trip Planner & Validation:** Origin, destination, departure date/time, load weight (`0–120,000 lb`), and checkpoint interval (`10`, `25`, or `50` miles).
- **Multi-Route Comparison & Recommendation:** Ranks up to 3 real highway routes with distance, ETA, risk-mile breakdown, safety status, and a clear recommendation reason. Never fabricates alternative routes.
- **Interactive Corridor Map & 0–48h Heatmap:** React Leaflet map with color-coded routes, risk-coded checkpoint markers, detailed popups, HTML5 Canvas heatmap (Risk / Wind / Precipitation), and a 0–48h forecast slider with Departure Shift (ETA) and Corridor Snapshot modes.
- **Weather Analytics & Telemetry:** Sustained wind + wind gusts profile chart, risk-mileage distribution chart, filterable checkpoint table, CSV export, and persisted Recent Trips (`/api/v1/trips/`).
- **Live Fleet Monitoring:** Real-time WebSocket monitoring (`/ws/monitoring`) with browser GPS or milepost check-ins, live weather refreshes, and hazard alerts.

---

## Tech Stack

| Layer | Stack |
| :--- | :--- |
| **Frontend** | React 19, TypeScript, Vite 8, Tailwind CSS v4, React Leaflet, Recharts |
| **Backend** | Python 3.11+, Django 5.1, Django REST Framework, Uvicorn ASGI, PostgreSQL 16 |
| **Preview Mirror** | Node.js 22, Express 4, `ws` WebSocket Server (`server.ts`) — identical API contract |
| **External APIs** | Mapbox Directions & Geocoding (primary), OSRM + Nominatim (live fallback), Open-Meteo Forecast API |
| **Deployment** | Docker Compose (dev & prod), Nginx, Render Blueprint (`render.yaml`) |

---

## Quick Start

### 1. Environment Setup

```bash
cp .env.example .env
cp backend/.env.example backend/.env
cp frontend/.env.example frontend/.env
```

`MAPBOX_ACCESS_TOKEN` is optional—if omitted, RouteWise automatically uses live OSRM + Nominatim routing (with a 1-hour geocoding cache and 1 req/sec Nominatim rate limiter).

### 2. Run Locally

**Full Stack via Docker (PostgreSQL + Django ASGI + React/Nginx):**
```bash
docker compose up --build
# Frontend: http://localhost:8080  |  Django API: http://localhost:8001/api/v1/health/
```

**Zero-Setup Preview Mode (React + Express API Mirror on Port 3000):**
```bash
npm install
npm run dev
```

**Standalone Django Backend (Port 8000):**
```bash
cd backend
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
python manage.py migrate
uvicorn config.asgi:application --host 0.0.0.0 --port 8000 --reload
```

---

## Risk Rules & Route Recommendation

All thresholds live in [`shared/spotter-risk-rules.json`](./shared/spotter-risk-rules.json) and are shared across Django, Express, and the frontend slider.

| Condition | Low (1) | Moderate (2) | High (3) | Severe (4) | No Travel (5) |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Wind (mph)** | `< 25` | `25 – < 35` | `35 – < 45` | `45 – < 55` | `>= 55` |
| **Rain (in/hr)** | `< 0.10` | `0.10 – < 0.25` | `0.25 – < 0.50` | `0.50 – 1.00` | `> 1.00` |
| **Snow (in/hr)** | `< 0.50` | `0.50 – < 1.00` | `1.00 – < 2.00` | `2.00 – 3.00` | `> 3.00` |

**Load-Weight Escalation (Wind):**
- `>= 55 mph` → **No Travel** (any load)
- `45 – < 55 mph` + load `> 30,000 lb` → **No Travel**
- `35 – < 45 mph` + load `> 40,000 lb` → **Severe**

**Recommendation Priority (Deterministic Lexicographic Ranking):**
0. **No Travel Safety Gate** — Unsafe routes are never recommended if a safe route exists (if all routes are unsafe, returns `recommended_route_id: null` with a delay advisory).
1. **Fewest Severe miles** (Voronoi segment-weighted)
2. **Fewest High-risk miles**
3. **Lowest distance-weighted average risk score**
4. **Shortest travel time**

---

## Key API Endpoints

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/api/v1/health/` | Health check, DB status, and active routing provider. |
| `POST` | `/api/v1/locations/validate/` | Geocode & validate origin/destination (cached 1h). |
| `POST` | `/api/v1/routes/generate/` | Generate up to 3 alternative GeoJSON routes. |
| `POST` | `/api/v1/routes/analyze/` | Full pipeline: routes, ETA weather + wind gusts, risk, ranking, 48h heatmap, and DB persistence. |
| `GET` / `DELETE` | `/api/v1/trips/` | List, delete, or clear persisted `AnalyzedTrip` records. |
| `GET` / `POST` | `/api/v1/monitoring/sessions/` | Start/manage real-time trip monitoring sessions. |
| `WS` | `/ws/monitoring` | Bidirectional WebSocket stream for live telemetry & weather alerts. |

---

## Testing & Deployment

```bash
# TypeScript type-check, production build, and Vitest suite (95 tests)
npm run lint && npm run build && npm test

# Python syntax check & unit tests (23 tests)
python3 -m py_compile $(find backend -name "*.py")
PYTHONPATH=backend python3 -m unittest \
  backend/apps/risk/tests/test_risk_engine.py \
  backend/apps/risk/tests/test_route_comparison.py \
  backend/apps/monitoring/tests/test_monitoring_manager.py -v

# Full Django + Pytest suite (inside backend virtualenv or Docker)
cd backend && DJANGO_USE_SQLITE_FOR_TESTS=true pytest
```

**Production Deployment:** Deploy via `docker compose -f docker-compose.prod.yml up -d --build` or one-click Render Blueprint (`render.yaml`).

---

## Documentation

- [`ARCHITECTURE.md`](./ARCHITECTURE.md) — System architecture, data flow, and production scaling notes
- [`docs/API.md`](./docs/API.md) — Full REST & WebSocket request/response schemas
- [`docs/TESTING_SUMMARY.md`](./docs/TESTING_SUMMARY.md) — Automated test coverage and verification results
