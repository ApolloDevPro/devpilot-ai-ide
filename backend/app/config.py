from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parent.parent


class Settings(BaseSettings):
    """Backend settings, loaded from environment variables or .env."""

    devpilot_api_token: str = ""

    model_api_key: str = ""
    model_provider: str = ""
    model_name: str = ""
    model_base_url: str = "https://api.openai.com/v1"
    model_temperature: float = 0.2

    # Request limits (FR-24: token/context limits).
    max_output_tokens: int = 1024
    max_context_messages: int = 30
    max_message_chars: int = 32000

    # Provider reliability.
    provider_timeout_seconds: float = 60.0
    provider_max_retries: int = 2

    # Local persistence (FR-16).
    database_path: str = ""

    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    @property
    def resolved_database_path(self) -> Path:
        """Absolute path to the SQLite database.

        A relative or empty value resolves inside the backend directory so the
        sidecar always writes next to the code regardless of the process cwd.
        """
        if not self.database_path:
            return BACKEND_DIR / "devpilot.db"
        candidate = Path(self.database_path)
        return candidate if candidate.is_absolute() else (BACKEND_DIR / candidate)


settings = Settings()
