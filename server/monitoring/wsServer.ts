import type { IncomingMessage, Server as HttpServer } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocketServer, type WebSocket } from 'ws';
import { RoutingDomainError } from '../routing/errors.ts';
import type { TripMonitorManager } from './monitorManager.ts';
import type { ClientMonitorCommand, ServerMonitorEvent } from './types.ts';

interface AliveWebSocket extends WebSocket {
  isAlive?: boolean;
}

function sendJson(ws: WebSocket, message: ServerMonitorEvent): void {
  if (ws.readyState === 1) {
    ws.send(JSON.stringify(message));
  }
}

export function attachMonitoringWebSocketServer(
  httpServer: HttpServer,
  manager: TripMonitorManager,
): WebSocketServer {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 256 * 1024 });

  const handleUpgrade = (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    const pathname = (req.url ?? '').split('?')[0];
    if (pathname !== '/ws/monitoring' && pathname !== '/ws/monitoring/') {
      return;
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req);
    });
  };

  httpServer.on('upgrade', handleUpgrade);

  const heartbeat = setInterval(() => {
    for (const client of wss.clients) {
      const aliveClient = client as AliveWebSocket;
      if (aliveClient.isAlive === false) {
        manager.detachSocket(aliveClient);
        aliveClient.terminate();
        continue;
      }
      aliveClient.isAlive = false;
      aliveClient.ping();
    }
  }, 30_000);
  heartbeat.unref?.();

  wss.on('close', () => {
    clearInterval(heartbeat);
    httpServer.off('upgrade', handleUpgrade);
  });

  wss.on('connection', (rawWs: WebSocket) => {
    const ws = rawWs as AliveWebSocket;
    ws.isAlive = true;

    ws.on('pong', () => {
      ws.isAlive = true;
    });

    sendJson(ws, {
      event: 'monitor:connected',
      payload: {
        server_time: new Date().toISOString(),
        active_sessions_count: manager.getActiveCount(),
      },
    });

    ws.on('message', (data) => {
      let command: ClientMonitorCommand;
      try {
        command = JSON.parse(data.toString('utf8')) as ClientMonitorCommand;
      } catch {
        sendJson(ws, {
          event: 'monitor:error',
          payload: { code: 'INVALID_JSON', detail: 'WebSocket message must be valid JSON.' },
        });
        return;
      }

      if (!command || typeof command !== 'object' || typeof command.action !== 'string') {
        sendJson(ws, {
          event: 'monitor:error',
          payload: { code: 'INVALID_COMMAND', detail: 'WebSocket payload requires an action field.' },
        });
        return;
      }

      void (async () => {
        try {
          switch (command.action) {
            case 'subscribe_fleet':
              manager.subscribeFleet(ws);
              break;
            case 'subscribe_session':
              manager.subscribeSession(ws, command.session_id);
              break;
            case 'unsubscribe_session':
              manager.unsubscribeSession(ws, command.session_id);
              break;
            case 'telemetry:update':
              manager.updateTelemetry(command.session_id, {
                latitude: command.latitude,
                longitude: command.longitude,
                mile_marker: command.mile_marker,
                speed_mph: command.speed_mph,
                heading_deg: command.heading_deg,
                source: command.source,
              });
              break;
            case 'weather:refresh':
              await manager.refreshSessionWeather(command.session_id);
              break;
            case 'alert:acknowledge':
              manager.acknowledgeAlert(command.session_id, command.alert_id);
              break;
            case 'session:select_route':
              manager.selectActiveRoute(command.session_id, command.route_id);
              break;
            case 'session:stop':
              manager.stopSession(command.session_id);
              break;
            default:
              sendJson(ws, {
                event: 'monitor:error',
                payload: {
                  code: 'UNKNOWN_ACTION',
                  detail: 'Unsupported real-time monitoring command.',
                },
              });
          }
        } catch (err: unknown) {
          if (err instanceof RoutingDomainError) {
            sendJson(ws, {
              event: 'monitor:error',
              payload: { code: err.code, detail: err.message },
            });
          } else {
            sendJson(ws, {
              event: 'monitor:error',
              payload: {
                code: 'MONITOR_COMMAND_FAILED',
                detail: err instanceof Error ? err.message : 'Monitoring command failed.',
              },
            });
          }
        }
      })();
    });

    ws.on('close', () => {
      manager.detachSocket(ws);
    });

    ws.on('error', () => {
      manager.detachSocket(ws);
    });
  });

  return wss;
}
