"""
Pure ASGI 3.0 WebSocket router for /ws/monitoring.

Provides real-time bidirectional WebSocket parity with the Express wsServer
(subscribe_fleet, subscribe_session, telemetry:update, weather:refresh,
alert:acknowledge, session:select_route, session:stop) without requiring
an external Redis broker.
"""

from __future__ import annotations

import asyncio
import json
from datetime import datetime, timezone
from typing import Any, Awaitable, Callable

from apps.monitoring.exceptions import MonitoringDomainError
from apps.monitoring.runtime import get_monitor_manager
from apps.routing.exceptions import RoutingDomainError
from apps.weather.exceptions import WeatherDomainError

ASGIReceive = Callable[[], Awaitable[dict[str, Any]]]
ASGISend = Callable[[dict[str, Any]], Awaitable[None]]


class _WebSocketHub:
    """Tracks connected ASGI WebSocket clients and fans out TripMonitorManager events."""

    def __init__(self) -> None:
        self._fleet_clients: set[tuple[asyncio.AbstractEventLoop, ASGISend]] = set()
        self._session_clients: dict[str, set[tuple[asyncio.AbstractEventLoop, ASGISend]]] = {}
        self._registered = False

    def ensure_registered(self) -> None:
        if not self._registered:
            get_monitor_manager().register_listener(self._on_manager_event)
            self._registered = True

    def subscribe_fleet(self, client: tuple[asyncio.AbstractEventLoop, ASGISend]) -> None:
        self._fleet_clients.add(client)

    def subscribe_session(
        self,
        session_id: str,
        client: tuple[asyncio.AbstractEventLoop, ASGISend],
    ) -> int:
        room = self._session_clients.setdefault(session_id, set())
        room.add(client)
        return len(room)

    def unsubscribe_session(
        self,
        session_id: str,
        client: tuple[asyncio.AbstractEventLoop, ASGISend],
    ) -> int:
        room = self._session_clients.get(session_id)
        if not room:
            return 0
        room.discard(client)
        remaining = len(room)
        if remaining == 0:
            self._session_clients.pop(session_id, None)
        return remaining

    def detach_client(self, client: tuple[asyncio.AbstractEventLoop, ASGISend]) -> list[tuple[str, int]]:
        self._fleet_clients.discard(client)
        updated_counts: list[tuple[str, int]] = []
        for session_id in list(self._session_clients.keys()):
            room = self._session_clients.get(session_id)
            if room and client in room:
                room.discard(client)
                remaining = len(room)
                if remaining == 0:
                    self._session_clients.pop(session_id, None)
                updated_counts.append((session_id, remaining))
        return updated_counts

    def _on_manager_event(self, session_id: str | None, event: dict[str, Any]) -> None:
        payload_text = json.dumps(event)
        targets = (
            list(self._fleet_clients)
            if session_id is None
            else list(self._session_clients.get(session_id, ()))
        )
        for loop, send in targets:
            if loop.is_closed():
                continue
            asyncio.run_coroutine_threadsafe(_safe_send(send, payload_text), loop)


_HUB = _WebSocketHub()


async def _safe_send(send: ASGISend, text: str) -> None:
    try:
        await send({"type": "websocket.send", "text": text})
    except Exception:  # noqa: BLE001
        return


async def _send_json(send: ASGISend, event: dict[str, Any]) -> None:
    await _safe_send(send, json.dumps(event))


async def handle_monitoring_websocket(
    scope: dict[str, Any],
    receive: ASGIReceive,
    send: ASGISend,
) -> None:
    """Handle an ASGI WebSocket connection on /ws/monitoring."""
    _HUB.ensure_registered()
    manager = get_monitor_manager()
    loop = asyncio.get_running_loop()
    client_key = (loop, send)

    connect_msg = await receive()
    if connect_msg.get("type") != "websocket.connect":
        return

    await send({"type": "websocket.accept"})
    await _send_json(
        send,
        {
            "event": "monitor:connected",
            "payload": {
                "server_time": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
                "active_sessions_count": manager.get_active_count(),
            },
        },
    )

    try:
        while True:
            message = await receive()
            msg_type = message.get("type")
            if msg_type == "websocket.disconnect":
                break
            if msg_type != "websocket.receive":
                continue

            raw_text = message.get("text")
            if not raw_text:
                continue

            try:
                cmd = json.loads(raw_text)
            except json.JSONDecodeError:
                await _send_json(
                    send,
                    {
                        "event": "monitor:error",
                        "payload": {"code": "INVALID_JSON", "detail": "WebSocket payload must be valid JSON."},
                    },
                )
                continue

            if not isinstance(cmd, dict) or not isinstance(cmd.get("action"), str):
                await _send_json(
                    send,
                    {
                        "event": "monitor:error",
                        "payload": {"code": "INVALID_COMMAND", "detail": "Command requires a string 'action'."},
                    },
                )
                continue

            action = cmd["action"]
            try:
                if action == "subscribe_fleet":
                    _HUB.subscribe_fleet(client_key)
                    await _send_json(
                        send,
                        {
                            "event": "monitor:fleet_snapshot",
                            "payload": {"sessions": manager.list_session_summaries()},
                        },
                    )
                elif action == "subscribe_session":
                    sid = str(cmd.get("session_id") or "")
                    session = manager.get_session(sid)
                    if session is None:
                        await _send_json(
                            send,
                            {
                                "event": "monitor:error",
                                "payload": {
                                    "code": "SESSION_NOT_FOUND",
                                    "detail": f"Monitoring session {sid} not found.",
                                },
                            },
                        )
                        continue
                    count = _HUB.subscribe_session(sid, client_key)
                    manager.set_connected_clients(sid, count)
                    fresh = manager.get_session(sid) or session
                    await _send_json(
                        send,
                        {"event": "monitor:session_state", "payload": {"session": fresh}},
                    )
                elif action == "unsubscribe_session":
                    sid = str(cmd.get("session_id") or "")
                    count = _HUB.unsubscribe_session(sid, client_key)
                    manager.set_connected_clients(sid, count)
                elif action == "telemetry:update":
                    sid = str(cmd.get("session_id") or "")
                    await asyncio.to_thread(
                        manager.update_telemetry,
                        sid,
                        latitude=cmd.get("latitude"),
                        longitude=cmd.get("longitude"),
                        mile_marker=cmd.get("mile_marker"),
                        speed_mph=cmd.get("speed_mph"),
                        heading_deg=cmd.get("heading_deg"),
                        source=str(cmd.get("source") or "checkin"),
                    )
                elif action == "weather:refresh":
                    sid = str(cmd.get("session_id") or "")
                    await asyncio.to_thread(manager.refresh_session_weather, sid)
                elif action == "alert:acknowledge":
                    sid = str(cmd.get("session_id") or "")
                    aid = str(cmd.get("alert_id") or "")
                    await asyncio.to_thread(manager.acknowledge_alert, sid, aid)
                elif action == "session:select_route":
                    sid = str(cmd.get("session_id") or "")
                    rid = str(cmd.get("route_id") or "")
                    await asyncio.to_thread(manager.select_active_route, sid, rid)
                elif action == "session:stop":
                    sid = str(cmd.get("session_id") or "")
                    await asyncio.to_thread(manager.stop_session, sid)
                else:
                    await _send_json(
                        send,
                        {
                            "event": "monitor:error",
                            "payload": {
                                "code": "UNKNOWN_ACTION",
                                "detail": f'Unsupported monitoring action "{action}".',
                            },
                        },
                    )
            except (MonitoringDomainError, RoutingDomainError, WeatherDomainError) as exc:
                await _send_json(
                    send,
                    {
                        "event": "monitor:error",
                        "payload": {"code": exc.code, "detail": exc.message},
                    },
                )
    finally:
        for sid, count in _HUB.detach_client(client_key):
            manager.set_connected_clients(sid, count)
