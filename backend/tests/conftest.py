import pytest

from app.config import settings
from app.db import storage as storage_module
from app.main import app


@pytest.fixture(autouse=True)
def isolated_backend(tmp_path, monkeypatch):
    """Give every test its own database and a known launch token."""
    storage_module.configure_storage(tmp_path / "devpilot-test.db")
    monkeypatch.setattr(settings, "devpilot_api_token", "launch-secret")
    yield
    app.dependency_overrides.clear()
    storage_module.reset_storage()


@pytest.fixture
def auth_headers():
    return {"Authorization": "Bearer launch-secret"}
