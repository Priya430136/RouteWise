import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import WebSocket, { type WebSocketServer } from 'ws';
import { createApiApp } from '../../server.ts';
import type { TripMonitorManager } from '../monitoring/monitorManager.ts';
import type { ServerMonitorEvent } from '../monitoring/types.ts';
import { attachMonitoringWebSocketServer } from '../monitoring/wsServer.ts';
import type { GeocodingProvider, RoutingProvider } from '../routing/providers/base.ts';
import type { WeatherProvider } from '../weather/providers/base.ts';

function makeCoords(count = 11): [number, number][] {
  return Array.from({ length: count }, (_, i) => [
    Number((-87.6 + i * 0.25).toFixed(4)),
    41.85,
  ]);
}

function waitForEvent(
  ws: WebSocket,
  eventName: ServerMonitorEvent['event'],
  timeoutMs = 4000,
): Promise<ServerMonitorEvent> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      ws.off('message', onMsg);
      reject(new Error(`Timed out waiting for WebSocket event "${eventName}"`));
    }, timeoutMs);

    const onMsg = (raw: WebSocket.RawData) => {
      const parsed = JSON.parse(raw.toString('utf8')) as ServerMonitorEvent;
      if (parsed.event === eventName) {
        clearTimeout(timer);
        ws.off('message', onMsg);
        resolve(parsed);
      }
    };

    ws.on('message', onMsg);
  });
}

describe('Real-Time WebSocket & REST Trip Monitoring', () => {
  let httpServer: http.Server | null = null;
  let wss: WebSocketServer | null = null;
  let manager: TripMonitorManager | null = null;
  const openSockets: WebSocket[] = [];

  afterEach(async () => {
    for (const sock of openSockets) {
      sock.terminate();
    }
    openSockets.length = 0;
    manager?.dispose();
    manager = null;
    if (wss) {
      await new Promise<void>((resolve) => wss?.close(() => resolve()));
      wss = null;
    }
    if (httpServer) {
      await new Promise<void>((resolve) => httpServer?.close(() => resolve()));
      httpServer = null;
    }
  });

  async function bootLiveMonitorServer(getWindMph: () => number): Promise<{
    httpUrl: string;
    wsUrl: string;
  }> {
    const geocodingProvider: GeocodingProvider = {
      providerName: 'mapbox',
      async geocode(query) {
        if (query.toLowerCase().includes('chicago')) {
          return [
            {
              id: 'chi',
              label: 'Chicago, Illinois, United States',
              short_name: 'Chicago',
              latitude: 41.85,
              longitude: -87.6,
              coordinates: [-87.6, 41.85],
              place_type: 'place',
            },
          ];
        }
        return [
          {
            id: 'det',
            label: 'Detroit, Michigan, United States',
            short_name: 'Detroit',
            latitude: 41.85,
            longitude: -85.1,
            coordinates: [-85.1, 41.85],
            place_type: 'place',
          },
        ];
      },
    };

    const routingProvider: RoutingProvider = {
      providerName: 'mapbox',
      async getRoutes() {
        return [
          {
            summary: 'I-94 East Corridor',
            distance_meters: 160934, // 100 mi
            duration_seconds: 6000,
            coordinates: makeCoords(),
            segment_durations: [],
            segment_distances: [],
          },
        ];
      },
    };

    const weatherProvider: WeatherProvider = {
      providerName: 'open-meteo',
      async fetchHourlyForecasts(coords) {
        const startMs = Date.now() - 3600 * 1000;
        const wind = getWindMph();
        return coords.map(([lat, lng]) => ({
          latitude: lat,
          longitude: lng,
          hourly: Array.from({ length: 50 }, (_, hr) => ({
            forecast_timestamp: new Date(startMs + hr * 3600 * 1000).toISOString().slice(0, 13) + ':00:00Z',
            wind_speed_mph: wind,
            rain_in_hr: 0,
            snow_in_hr: 0,
            temperature_f: 44,
            weather_code: 3,
          })),
        }));
      },
    };

    const app = createApiApp({ geocodingProvider, routingProvider, weatherProvider });
    manager = app.locals.monitorManager as TripMonitorManager;
    httpServer = http.createServer(app);
    wss = attachMonitoringWebSocketServer(httpServer, manager);

    await new Promise<void>((resolve) => httpServer!.listen(0, '127.0.0.1', () => resolve()));
    const { port } = httpServer.address() as AddressInfo;
    return {
      httpUrl: `http://127.0.0.1:${port}`,
      wsUrl: `ws://127.0.0.1:${port}/ws/monitoring`,
    };
  }

  it('syncs telemetry, detects live weather escalations, broadcasts alerts across clients, and stops cleanly', async () => {
    let currentWind = 16; // Initially Low risk
    const { httpUrl, wsUrl } = await bootLiveMonitorServer(() => currentWind);

    // 1. Create active monitoring session via REST
    const departureIso = new Date(Date.now() + 30 * 60 * 1000).toISOString();
    const createRes = await fetch(`${httpUrl}/api/v1/monitoring/sessions/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        unit_id: 'UNIT-901',
        refresh_interval_seconds: 300,
        request: {
          origin: 'Chicago, IL',
          destination: 'Detroit, MI',
          departure_time: departureIso,
          load_weight_lbs: 38000,
          checkpoint_interval_miles: 25,
        },
      }),
    });
    expect(createRes.status).toBe(201);
    const { session } = await createRes.json();
    expect(session.unit_id).toBe('UNIT-901');
    expect(session.status).toBe('active');
    expect(session.telemetry.mile_marker).toBe(0);

    // 2. Connect two WebSocket dispatch clients to the same session + fleet feed
    const clientA = new WebSocket(wsUrl);
    const clientB = new WebSocket(wsUrl);
    openSockets.push(clientA, clientB);

    await Promise.all([
      waitForEvent(clientA, 'monitor:connected'),
      waitForEvent(clientB, 'monitor:connected'),
    ]);

    const statePromiseA = waitForEvent(clientA, 'monitor:session_state');
    const statePromiseB = waitForEvent(clientB, 'monitor:session_state');
    const fleetPromiseB = waitForEvent(clientB, 'monitor:fleet_snapshot');

    clientA.send(JSON.stringify({ action: 'subscribe_session', session_id: session.session_id }));
    clientB.send(JSON.stringify({ action: 'subscribe_session', session_id: session.session_id }));
    clientB.send(JSON.stringify({ action: 'subscribe_fleet' }));

    const [stateA, stateB, fleetB] = await Promise.all([statePromiseA, statePromiseB, fleetPromiseB]);
    expect(stateA.event === 'monitor:session_state' && stateA.payload.session.unit_id).toBe('UNIT-901');
    expect(stateB.event === 'monitor:session_state' && stateB.payload.session.session_id).toBe(session.session_id);
    expect(fleetB.event === 'monitor:fleet_snapshot' && fleetB.payload.sessions.length).toBe(1);

    // 3. Client A sends a live truck position check-in; Client B receives real-time broadcast
    const telemetryReceivedB = waitForEvent(clientB, 'monitor:telemetry_updated');
    clientA.send(
      JSON.stringify({
        action: 'telemetry:update',
        session_id: session.session_id,
        mile_marker: 45,
        speed_mph: 62,
        source: 'checkin',
      }),
    );
    const telEvt = await telemetryReceivedB;
    expect(telEvt.event).toBe('monitor:telemetry_updated');
    if (telEvt.event === 'monitor:telemetry_updated') {
      expect(telEvt.payload.telemetry.mile_marker).toBe(45);
      expect(telEvt.payload.telemetry.progress_percent).toBeCloseTo(45, 0);
      expect(telEvt.payload.telemetry.speed_mph).toBe(62);
      expect(telEvt.payload.telemetry.source).toBe('checkin');
    }

    // 4. Upstream live weather worsens to 58 mph (No Travel) -> trigger refresh and verify alert
    currentWind = 58;
    const refreshReceivedB = waitForEvent(clientB, 'monitor:weather_refreshed');
    clientA.send(JSON.stringify({ action: 'weather:refresh', session_id: session.session_id }));

    const refreshEvt = await refreshReceivedB;
    expect(refreshEvt.event).toBe('monitor:weather_refreshed');
    let criticalAlertId = '';
    if (refreshEvt.event === 'monitor:weather_refreshed') {
      expect(refreshEvt.payload.refresh_count).toBe(2);
      expect(refreshEvt.payload.analysis.recommendation.all_routes_unsafe).toBe(true);
      const noTravelAlert = refreshEvt.payload.new_alerts.find(
        (a) => a.type === 'no_travel_detected',
      );
      expect(noTravelAlert).toBeDefined();
      expect(noTravelAlert?.severity).toBe('critical');
      criticalAlertId = noTravelAlert!.id;
    }

    // 5. Acknowledge alert from Client A -> synced to Client B (idempotent)
    const ackReceivedB = waitForEvent(clientB, 'monitor:alert_acknowledged');
    clientA.send(
      JSON.stringify({
        action: 'alert:acknowledge',
        session_id: session.session_id,
        alert_id: criticalAlertId,
      }),
    );
    const ackEvt = await ackReceivedB;
    expect(ackEvt.event).toBe('monitor:alert_acknowledged');
    if (ackEvt.event === 'monitor:alert_acknowledged') {
      expect(ackEvt.payload.alert_id).toBe(criticalAlertId);
    }

    // 6. Stop monitoring session -> broadcasted and rejects subsequent telemetry updates
    const stoppedReceivedB = waitForEvent(clientB, 'monitor:session_stopped');
    clientA.send(JSON.stringify({ action: 'session:stop', session_id: session.session_id }));
    const stoppedEvt = await stoppedReceivedB;
    expect(stoppedEvt.event).toBe('monitor:session_stopped');

    const postAfterStop = await fetch(
      `${httpUrl}/api/v1/monitoring/sessions/${session.session_id}/telemetry/`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mile_marker: 60, source: 'checkin' }),
      },
    );
    expect(postAfterStop.status).toBe(400);
  });
});
