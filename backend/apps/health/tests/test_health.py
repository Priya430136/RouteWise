"""Pytest suite for the RouteWise health-check API endpoint."""

from __future__ import annotations

import pytest
from rest_framework.test import APIClient


@pytest.mark.django_db
def test_health_endpoint_returns_ok() -> None:
    """GET /api/v1/health/ returns HTTP 200 and expected JSON structure."""
    client = APIClient()
    response = client.get("/api/v1/health/")

    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "ok"
    assert body["service"] == "routewise-api"
    assert "version" in body
    assert "timestamp" in body
    assert "checks" in body
    assert set(body["checks"].keys()) == {
        "database",
        "mapbox_configured",
        "open_meteo_configured",
    }
