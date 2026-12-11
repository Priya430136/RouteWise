# RouteWise — Testing & Quality Assurance Summary

## 1. Automated Test Suite Summary

| Suite | Runner | Test Files | Tests | Status |
| :--- | :--- | :---: | :---: | :---: |
| **Python Risk, Comparison & Live Monitoring** | `python3 -m unittest` | 3 | 23 | Passing |
| **Python Syntax Validation (`backend/**/*.py`)** | `python3 -m py_compile` | All `.py` | 100% | Passing |
| **Server Routing, Cache, Weather, Risk, Parity, Persistence, WS & E2E QA** | `vitest run` | 7 | 78 | Passing |
| **Frontend Forecast Projection, Geometry, Demo, Formatters** | `vitest run` | 4 | 17 | Passing |
| **TypeScript Static Type-Check** | `tsc --noEmit` | Entire Workspace | — | Passing (0 errors) |
| **Production Frontend Bundle** | `vite build` | Production Dist | — | Passing |

**Total Automated Unit & Integration Tests Passing in CI/Sandbox:** **118 tests (`23 Python + 95 Vitest`), 0 failures.**

*(Additional Django HTTP/DRF test modules — `backend/apps/health/tests/test_health.py`, `backend/apps/routing/tests/test_routing_api.py`, and `backend/apps/weather/tests/test_weather_checkpoints.py` — are configured for `pytest-django` via `backend/pytest.ini` and execute inside Docker or a Python virtualenv with `DJANGO_USE_SQLITE_FOR_TESTS=true pytest`.)*

---

## 2. Test Coverage by Domain Area

### Weather Risk & Truck Load Rules
- `backend/apps/risk/tests/test_risk_engine.py` & `server/__tests__/riskEngine.test.ts`
- Exact boundary tests for wind (`<25`, `25–<35`, `35–<45`, `45–<55`, `>=55`), rain (`<0.10`, `0.10–<0.25`, `0.25–<0.50`, `0.50–1.00`, `>1.00`), and snow (`<0.50`, `0.50–<1.00`, `1.00–<2.00`, `2.00–3.00`, `>3.00`).
- Exact load-weight escalation boundaries:
  - Wind `>= 55 mph` → `No Travel` for `0 lb`, `10,000 lb`, `45,000 lb`.
  - Wind `45–<55 mph` + `30,000 lb` → `Severe`; + `30,001 lb` → `No Travel`.
  - Wind `35–<45 mph` + `40,000 lb` → `High`; + `40,001 lb` → `Severe`.
  - Wind `< 35 mph` + `80,000 lb` → never escalated.
- Simultaneous hazards (e.g., Moderate wind + Severe snow) take the maximum ordinal risk and record tied factors.
- Missing weather values produce `risk_status: "unavailable"` and are never fabricated as `Low`.

### Route Comparison & Lexicographic Recommendation
- `backend/apps/risk/tests/test_route_comparison.py`, `server/__tests__/routeComparison.test.ts`
- Verifies strict priority order:
  0. `No Travel` safety gate (unsafe route never wins over a traversable route).
  1. Fewest Severe miles (using Voronoi `segment_miles`, not raw checkpoint count).
  2. Fewest High miles when Severe miles tie.
  3. Lowest distance-weighted average risk score when Severe and High miles tie.
  4. Shortest travel time when all risk metrics tie.
- Verifies shorter/faster riskier route loses to longer/safer route.
- Verifies all-routes-unsafe state returns `recommended_route_id: null`, `all_routes_unsafe: true`, and a travel-delay advisory.
- Verifies cross-stack Spotter risk rule parity (`shared/spotter-risk-rules.json`) between server `WeatherRiskService` and frontend `evaluateCheckpointWeather` across all 14 boundary cases.

### Checkpoint Sampling, Progressive ETAs & Weather Integration
- `backend/apps/weather/tests/test_weather_checkpoints.py`, `server/__tests__/weatherCheckpoints.test.ts`
- Verifies `10`, `25`, and `50` mile polyline sampling with origin & destination checkpoints and Voronoi `segment_miles` summing to total distance.
- Verifies progressive ETA calculation (each checkpoint queries weather at its arrival timestamp, not departure time).
- Verifies Open-Meteo sustained wind, wind gusts (`wind_gusts_10m` → `wind_gusts_mph`), snow conversion (`cm/hr → in/hr`), 15-minute coordinate caching, and 48-hour horizon boundary handling.

### End-to-End HTTP Integration, Caching, Persistence & Failure Modes
- `server/__tests__/endToEndQa.test.ts`, `server/__tests__/routingApi.test.ts`, `server/__tests__/recommendationAndAnalyze.test.ts`
- Full `POST /api/v1/routes/analyze/` 3-route workflow with weather, wind gusts, risk, ranking, 49-hour `corridor_heatmap`, and persisted trip lifecycle (`GET /api/v1/trips/` and `DELETE /api/v1/trips/:id/`).
- Server-side geocoding cache verifying repeated location lookups invoke the upstream geocoder only once.
- Invalid request payloads (`400 VALIDATION_ERROR`) and malformed JSON (`400 INVALID_JSON`).
- Unknown API endpoints (`404 ENDPOINT_NOT_FOUND`).
- Missing Mapbox API token (`503 MISSING_PROVIDER_TOKEN`).
- Upstream geocoding not found (`404`), provider error (`502`), timeout (`504`), and rate limiting (`429`).
- Single-route response without fabricating alternatives (`route_count === 1` + `alternatives_notice`).
- Missing weather data flagged `unavailable`, all-routes-unsafe advisory, load weight escalation (`35,000 lb` vs `45,000 lb`), and `10 / 25 / 50` mile interval progression.

### Frontend Forecast Projection, Map Geometry & Demo Scenarios
- `frontend/src/__tests__/forecastProjectionAndGeometry.test.ts`, `demoScenarios.test.ts`, `formattersAndStyles.test.ts`, `foundation.test.ts`
- Iterative Douglas-Peucker polyline simplification preserving origin & destination endpoints.
- 0–48h forecast projection re-evaluating load-weight rules and dynamically updating route rankings when conditions change over time.
- Out-of-horizon checkpoints marked `unavailable` cleanly.
- Both deterministic Demo Mode fixtures (*Rocky Mountain Storm* and *Plains Blizzard All Unsafe*) verified.

### Real-Time Trip Monitoring (WebSockets, Telemetry & Live Alerts)
- `server/__tests__/liveMonitoring.test.ts` & `backend/apps/monitoring/tests/test_monitoring_manager.py`
- Multi-client WebSocket room synchronization (`monitor:connected`, `monitor:session_state`, `monitor:fleet_snapshot`).
- Real GPS coordinate snapping, milepost interpolation, and dispatcher check-in telemetry broadcasts.
- Live weather refresh diffing detecting `No Travel` escalations, High/Severe zone entry, and recommendation shifts.
- Idempotent alert acknowledgement and clean session stop rejecting subsequent mutations (`400 VALIDATION_ERROR`).

---

## 3. Live HTTP & WebSocket End-to-End Verification Results

Verified directly against running port `3000`:
- `GET /` → `200 OK` (Branded Landing Page & React SPA)
- `GET /api/v1/health/` → `200 OK` (`status: "ok"`, `active_routing_provider: "osrm"`, `open_meteo_configured: true`)
- `GET /api/v1/monitoring/sessions/` → `200 OK` (`{ active_count: 0, sessions: [] }`)
- `WS /ws/monitoring` → Receives `monitor:connected` and `monitor:fleet_snapshot` on `subscribe_fleet`
- `POST /api/v1/locations/validate/` (`"Denver, CO"`) → `200 OK` (real Nominatim match)
- `POST /api/v1/risk/evaluate/` (`48 mph @ 35k lb`, `38 mph @ 35k lb`, `38 mph @ 45k lb`) → `200 OK` (`No Travel`, `High`, `Severe`)
- `POST /api/v1/routes/analyze/` (invalid payload) → `400 VALIDATION_ERROR` with per-field errors
- `POST /api/v1/routes/analyze/` (`Chicago, IL → Detroit, MI`, `42,000 lb`, `50 mi`) → `200 OK`, real OSRM routes, progressive ETA checkpoints, real Open-Meteo forecasts, 49 hourly heatmap timestamps, and deterministic recommendation.

---

## 4. Commands to Reproduce

```bash
# 1. Run all Vitest unit, HTTP & WebSocket integration tests
npm test

# 2. Run TypeScript check and production build
npm run lint
npm run build

# 3. Run Python syntax check and pure-Python unit tests
python3 -m py_compile $(find backend -name "*.py")
PYTHONPATH=backend python3 -m unittest \
  backend/apps/risk/tests/test_risk_engine.py \
  backend/apps/risk/tests/test_route_comparison.py \
  backend/apps/monitoring/tests/test_monitoring_manager.py -v

# 4. Run full Django + Pytest suite (inside backend virtualenv or Docker)
cd backend && DJANGO_USE_SQLITE_FOR_TESTS=true pytest
```
