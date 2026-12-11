# RouteWise — REST API Documentation

Base URL:
- **Local Preview / Nginx Proxy:** `/api/v1` (e.g. `http://localhost:3000/api/v1`)
- **Standalone Django Backend:** `http://localhost:8000/api/v1`

All endpoints accept and return `application/json`. Trailing slashes are standard in Django REST Framework and accepted by both Django and Express servers.

---

## Error Response Contract

All validation, domain, and upstream errors follow a consistent JSON shape:

```json
{
  "code": "VALIDATION_ERROR",
  "detail": "One or more request parameters are invalid.",
  "errors": {
    "checkpoint_interval_miles": [
      "Checkpoint interval must be one of: 10, 25, or 50 miles."
    ]
  }
}
```

| HTTP Status | Error Code | Cause |
| :--- | :--- | :--- |
| `400` | `VALIDATION_ERROR` / `INVALID_JSON` | Invalid request field values or malformed JSON body. |
| `404` | `LOCATION_NOT_FOUND` / `NO_ROUTE_FOUND` / `ENDPOINT_NOT_FOUND` | Geocoder could not resolve origin/destination, no drivable route exists, or unknown API route. |
| `429` | `WEATHER_RATE_LIMITED` / `ROUTING_RATE_LIMITED` | Upstream weather/routing provider or API rate limit exceeded. |
| `502` | `ROUTING_PROVIDER_ERROR` / `WEATHER_PROVIDER_ERROR` | Upstream routing or weather provider returned an invalid or error response. |
| `503` | `MISSING_PROVIDER_TOKEN` | `ROUTING_PROVIDER=mapbox` is selected without `MAPBOX_ACCESS_TOKEN` configured. |
| `504` | `ROUTING_PROVIDER_TIMEOUT` / `WEATHER_PROVIDER_TIMEOUT` | Upstream provider timed out. |

---

## 1. Health Check

### `GET /api/v1/health/`

Returns service metadata, database connectivity status, active routing provider, and external integration configuration flags (never exposes secrets).

**Example Response (`200 OK`):**
```json
{
  "status": "ok",
  "service": "routewise-api",
  "version": "1.0.0",
  "environment": "production",
  "timestamp": "2026-12-11T12:00:00.000Z",
  "checks": {
    "database": "connected",
    "mapbox_configured": true,
    "active_routing_provider": "mapbox",
    "open_meteo_configured": true
  }
}
```

---

## 2. Location Validation & Geocoding

### `POST /api/v1/locations/validate/` (also supports `GET ?query=...&limit=5`)

Validates and geocodes a free-text city, address, or postal code.

**Request Body:**
```json
{
  "query": "Denver, CO",
  "limit": 5
}
```

**Response (`200 OK`):**
```json
{
  "valid": true,
  "query": "Denver, CO",
  "provider": "mapbox",
  "primary_match": {
    "id": "place.123",
    "label": "Denver, Colorado, United States",
    "short_name": "Denver",
    "latitude": 39.7392,
    "longitude": -104.9903,
    "coordinates": [-104.9903, 39.7392],
    "place_type": "place"
  },
  "suggestions": []
}
```

---

## 3. Generate Driving Routes

### `POST /api/v1/routes/generate/`

Generates up to 3 alternative GeoJSON routes between origin and destination without fabricating routes if fewer alternatives exist.

**Request Body:**
```json
{
  "origin": "Chicago, IL",
  "destination": "Detroit, MI",
  "departure_time": "2026-12-11T14:00:00Z",
  "load_weight_lbs": 42000,
  "checkpoint_interval_miles": 25
}
```

**Validation Rules:**
- `origin`, `destination`: non-empty strings (2–200 chars), must not resolve to identical points.
- `departure_time`: valid ISO-8601 timestamp with timezone.
- `load_weight_lbs`: numeric between `0` and `120000` lb.
- `checkpoint_interval_miles`: strictly one of `10`, `25`, or `50`.

---

## 4. Checkpoint Weather Sampling

### `POST /api/v1/weather/checkpoints/`

Given a route geometry (`coordinates: [[lng, lat], ...]`), total distance, duration, departure time, and interval (`10`, `25`, `50`), generates checkpoints along the polyline, computes progressive ETAs, and fetches ETA-matched Open-Meteo forecasts.

### `POST /api/v1/routes/weather/`

Combines `/routes/generate/` and `/weather/checkpoints/` for every generated alternative route.

---

## 5. Standalone Risk Evaluation

### `POST /api/v1/risk/evaluate/`

Applies Spotter wind, rain, snow, and truck load-weight rules to an array of checkpoint weather observations.

**Request Body:**
```json
{
  "load_weight_lbs": 35000,
  "checkpoints": [
    {
      "checkpoint_index": 0,
      "mile_marker": 0,
      "segment_miles": 25,
      "wind_speed_mph": 48,
      "rainfall_in_per_hr": 0.05,
      "snowfall_in_per_hr": 0
    }
  ]
}
```

**Example Response (`200 OK`):**
```json
{
  "load_weight_lbs": 35000,
  "checkpoint_count": 1,
  "evaluated_count": 1,
  "has_no_travel": true,
  "highest_risk": "no_travel",
  "average_risk_score": 5,
  "miles_by_risk": {
    "low": 0,
    "moderate": 0,
    "high": 0,
    "severe": 0,
    "no_travel": 25
  },
  "checkpoints": [
    {
      "checkpoint_index": 0,
      "overall_risk": "no_travel",
      "overall_risk_label": "No Travel",
      "is_no_travel": true,
      "load_rule_applied": {
        "rule_id": "wind_45_to_54_load_over_30000",
        "escalated_from": "severe",
        "escalated_to": "no_travel",
        "description": "Wind 48.0 mph (45–54 mph) with 35,000 lb load (> 30,000 lb) escalates from Severe to No Travel."
      }
    }
  ]
}
```

---

## 6. Full Trip Analysis & Recommendation (Primary Endpoint)

### `POST /api/v1/routes/analyze/`

Executes the complete RouteWise pipeline in one call: geocoding, up to 3 routes, 10/25/50-mile checkpoint generation, progressive ETAs, Open-Meteo forecasts, Spotter risk & load-weight evaluation, lexicographic route comparison/recommendation, and the 49-hour (`0–48h`) corridor heatmap grid.

**Example `curl` Request:**
```bash
curl -X POST http://localhost:3000/api/v1/routes/analyze/ \
  -H "Content-Type: application/json" \
  -d '{
    "origin": "Chicago, IL",
    "destination": "Detroit, MI",
    "departure_time": "2026-12-11T14:00:00Z",
    "load_weight_lbs": 42000,
    "checkpoint_interval_miles": 25
  }'
```

**Top-Level Response Fields (`200 OK`):**
- `trip_id`: UUID of the persisted `AnalyzedTrip` record when stored in PostgreSQL (or Express history store)
- `provider`: `"mapbox"` or `"osrm"`
- `weather_provider`: `"open-meteo"`
- `trip_parameters`: Normalized origin, destination, departure time, load weight, and interval
- `route_count`, `alternatives_notice`: Number of real routes returned plus any non-fabrication notice
- `units`: `{ wind_speed: "mph", rain: "in/hr", snow: "in/hr", temperature: "fahrenheit" }`
- `recommendation`:
  - `recommended_route_id`: Winning route ID, or `null` when all routes have `No Travel` conditions
  - `all_routes_unsafe`: Boolean
  - `deciding_factor`: Exact tier that decided the winner (`no_travel_safety_gate`, `severe_miles`, `high_miles`, `average_risk`, `travel_time`, `all_routes_no_travel`)
  - `priority_order`: Exact 5-tier Spotter priority specification
  - `recommendation_reason`: Human-readable recommendation explanation
  - `safety_advisory`: Safety delay warning when `all_routes_unsafe` is `true`
- `routes[]`: Ranked routes containing `route_id`, `summary`, `distance_miles`, `duration_seconds`, `geometry` (GeoJSON LineString), `rank`, `is_recommended`, `safety_status`, `comparison_vs_recommended`, `risk_summary`, and `checkpoints[]` (coordinates, `mile_marker`, `segment_miles`, `estimated_arrival_time`, `weather_status`, `weather` including `wind_speed_mph`, `wind_gusts_mph`, `rain_in_hr`, `snow_in_hr`, `temperature_f`, and `risk`).
- `corridor_heatmap`:
  - `timestamps`: 49 ISO-8601 hourly timestamps (`0..48h`)
  - `points[]`: Deduplicated corridor coordinates with 49-element hourly arrays (`wind_speed_mph`, `wind_gusts_mph`, `rain_in_hr`, `snow_in_hr`, `temperature_f`, `risk_score`, `overall_risk`) for zero-latency client-side heatmap scrubbing.

---

## 7. Real-Time Trip Monitoring (REST + WebSocket)

Implemented with identical schemas across both the **Django ASGI backend** (`backend/apps/monitoring/`) and the **Express + `ws` preview server** (`server/monitoring/`).

### REST Endpoints
- `GET /api/v1/monitoring/sessions/` — Returns `{ active_count, sessions[] }` fleet summaries.
- `POST /api/v1/monitoring/sessions/` — Starts a live monitoring session (`unit_id`, `refresh_interval_seconds` in `60 | 300 | 900`, `request`, optional `active_route_id` & initial `analysis`). Returns `201 Created` with `{ session }`.
- `GET /api/v1/monitoring/sessions/:sessionId/` — Returns full authoritative `{ session }` snapshot.
- `POST /api/v1/monitoring/sessions/:sessionId/telemetry/` — Submits real GPS (`latitude`, `longitude`) or dispatcher milepost check-in (`mile_marker`, optional `speed_mph`, `heading_deg`, `source: "gps" | "checkin"`).
- `POST /api/v1/monitoring/sessions/:sessionId/refresh/` — Forces an uncached live Open-Meteo re-check and returns `{ session, new_alerts }`.
- `POST /api/v1/monitoring/sessions/:sessionId/alerts/:alertId/acknowledge/` — Idempotently acknowledges a hazard alert.
- `POST /api/v1/monitoring/sessions/:sessionId/stop/` — Stops monitoring, cancels scheduled weather timers, and rejects further telemetry updates (`400 VALIDATION_ERROR`).

### WebSocket Stream (`/ws/monitoring`)
- **Client Commands:** `subscribe_fleet`, `subscribe_session`, `unsubscribe_session`, `telemetry:update`, `weather:refresh`, `alert:acknowledge`, `session:select_route`, `session:stop`.
- **Server Events:** `monitor:connected`, `monitor:fleet_snapshot`, `monitor:session_state`, `monitor:telemetry_updated`, `monitor:weather_refreshed`, `monitor:alert_acknowledged`, `monitor:session_stopped`, `monitor:error`.

---

## 8. Persisted Trip History (`AnalyzedTrip`)

Completed `POST /api/v1/routes/analyze/` analyses are automatically stored in PostgreSQL (`apps.risk.models.AnalyzedTrip`) in Django and mirrored in the Express preview server.

- `GET /api/v1/trips/?limit=20` — Returns `{ count, trips: [{ id, saved_at, request, response }] }` ordered newest-first (`limit` clamped `1..50`).
- `GET /api/v1/trips/:tripId/` — Returns `{ trip }` or `404 TRIP_NOT_FOUND`.
- `DELETE /api/v1/trips/:tripId/` — Deletes a single persisted trip record (`{ deleted: true, id }`) or `404 TRIP_NOT_FOUND`.
- `DELETE /api/v1/trips/` — Clears all persisted trip records (`{ deleted_count }`).

