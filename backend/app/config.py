from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Backend settings, loaded from environment variables or .env."""

    devpilot_api_token: str = ""
    model_api_key: str = ""
    model_provider: str = ""
    model_name: str = ""

    model_config = SettingsConfigDict(env_file=".env", extra="ignore")


settings = Settings()
