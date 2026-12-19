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
    # Writable per-user data directory (Tauri app_data_dir), injected by the
    # desktop shell as DEVPILOT_DATA_DIR. In packaged/frozen installs the
    # backend directory may be read-only or ephemeral, so mutable state
    # (the SQLite database) lives here instead. Empty in plain dev runs.
    devpilot_data_dir: str = ""

    # Load .env next to the backend package first (works regardless of the
    # process working directory), then a cwd .env as a fallback.
    model_config = SettingsConfigDict(
        env_file=(str(BACKEND_DIR / ".env"), ".env"), extra="ignore"
    )

    @property
    def resolved_database_path(self) -> Path:
        """Absolute path to the SQLite database.

        An absolute `database_path` wins. Otherwise the database resolves
        inside `devpilot_data_dir` when the shell provided one (packaged
        installs), falling back to the backend directory for dev runs.
        """
        if self.database_path:
            candidate = Path(self.database_path)
            if candidate.is_absolute():
                return candidate
            base = Path(self.devpilot_data_dir) if self.devpilot_data_dir else BACKEND_DIR
            return base / candidate
        if self.devpilot_data_dir:
            return Path(self.devpilot_data_dir) / "devpilot.db"
        return BACKEND_DIR / "devpilot.db"


settings = Settings()
