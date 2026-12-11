"""ASGI entry point for RouteWise Django backend (HTTP + /ws/monitoring WebSocket)."""

from __future__ import annotations

import os
from typing import Any, Awaitable, Callable

from django.core.asgi import get_asgi_application

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")
django_http_app = get_asgi_application()

from apps.monitoring.ws_app import handle_monitoring_websocket  # noqa: E402


async def application(
    scope: dict[str, Any],
    receive: Callable[[], Awaitable[dict[str, Any]]],
    send: Callable[[dict[str, Any]], Awaitable[None]],
) -> None:
    if scope["type"] == "websocket":
        path = (scope.get("path") or "").rstrip("/")
        if path == "/ws/monitoring":
            await handle_monitoring_websocket(scope, receive, send)
            return
        await send({"type": "websocket.close", "code": 4404})
        return

    await django_http_app(scope, receive, send)
