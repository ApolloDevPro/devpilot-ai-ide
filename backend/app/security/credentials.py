"""API credential resolution (FR-25).

Preference order:

1. ``MODEL_API_KEY`` from the environment / ``backend/.env`` (useful for CI and
   developer machines).
2. The OS secure credential store via ``keyring`` when it is installed. Store a
   key once with::

       python -c "import keyring; keyring.set_password('devpilot-ai-ide', 'openai', 'sk-...')"

Keys are never written to the SQLite database, logs or the frontend.
"""
from __future__ import annotations

from app.config import settings

SERVICE_NAME = "devpilot-ai-ide"


def keyring_available() -> bool:
    try:
        import keyring  # noqa: F401
    except Exception:  # pragma: no cover - depends on the host environment
        return False
    return True


def get_model_api_key() -> str:
    """Return the configured model API key or an empty string."""
    if settings.model_api_key:
        return settings.model_api_key

    try:
        import keyring
    except Exception:  # pragma: no cover - optional dependency
        return ""

    account = (settings.model_provider or "default").strip().lower() or "default"
    try:
        return keyring.get_password(SERVICE_NAME, account) or ""
    except Exception:  # pragma: no cover - backend without a credential store
        return ""
