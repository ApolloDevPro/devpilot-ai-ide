from fastapi.testclient import TestClient

from app.config import settings
from app.main import app

client = TestClient(app)


def test_health_is_available_without_authentication():
    res = client.get("/api/health")
    assert res.status_code == 200
    assert res.json() == {"status": "ok"}


def test_authenticated_session_rejects_missing_token(monkeypatch):
    monkeypatch.setattr(settings, "devpilot_api_token", "launch-secret")

    res = client.get("/api/session")

    assert res.status_code == 401
    assert res.headers["www-authenticate"] == "Bearer"


def test_authenticated_session_rejects_wrong_token(monkeypatch):
    monkeypatch.setattr(settings, "devpilot_api_token", "launch-secret")

    res = client.get("/api/session", headers={"Authorization": "Bearer wrong"})

    assert res.status_code == 401


def test_authenticated_session_accepts_current_launch_token(monkeypatch):
    monkeypatch.setattr(settings, "devpilot_api_token", "launch-secret")

    res = client.get(
        "/api/session",
        headers={"Authorization": "Bearer launch-secret"},
    )

    assert res.status_code == 200
    assert res.json() == {"status": "authenticated"}


def test_authenticated_routes_fail_closed_without_configured_token(monkeypatch):
    monkeypatch.setattr(settings, "devpilot_api_token", "")

    res = client.get("/api/session")

    assert res.status_code == 503


def test_cors_preflight_allows_desktop_origin_and_auth_header():
    res = client.options(
        "/api/session",
        headers={
            "Origin": "http://localhost:5173",
            "Access-Control-Request-Method": "GET",
            "Access-Control-Request-Headers": "authorization",
        },
    )

    assert res.status_code == 200
    assert res.headers["access-control-allow-origin"] == "http://localhost:5173"
