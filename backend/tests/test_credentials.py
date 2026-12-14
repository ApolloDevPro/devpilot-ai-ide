import sys

from app.config import settings
from app.security.credentials import get_model_api_key


def test_environment_key_takes_priority(monkeypatch):
    monkeypatch.setattr(settings, "model_api_key", "env-secret")
    monkeypatch.setattr(settings, "model_provider", "openai")

    assert get_model_api_key() == "env-secret"


def test_missing_key_returns_empty_string(monkeypatch):
    monkeypatch.setattr(settings, "model_api_key", "")
    monkeypatch.setattr(settings, "model_provider", "openai")
    # Force the optional keyring dependency to look unavailable.
    monkeypatch.setitem(sys.modules, "keyring", None)

    assert get_model_api_key() == ""
