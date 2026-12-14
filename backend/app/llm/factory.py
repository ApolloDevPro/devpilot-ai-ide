"""Provider factory exposed as a FastAPI dependency.

Tests override :func:`get_provider` with a fake implementation, so the API layer
never depends on a live vendor.
"""
from __future__ import annotations

from fastapi import HTTPException

from app.config import settings
from app.llm.openai_compatible import OpenAICompatibleProvider
from app.llm.provider import LLMProvider
from app.security.credentials import get_model_api_key

# Vendors that speak the OpenAI chat-completions protocol.
_OPENAI_COMPATIBLE = {
    "",
    "openai",
    "openai-compatible",
    "azure-openai",
    "groq",
    "together",
    "openrouter",
    "mistral",
    "deepseek",
    "ollama",
    "lmstudio",
    "vllm",
}


def build_provider() -> LLMProvider:
    api_key = get_model_api_key()
    if not api_key or not settings.model_name:
        raise HTTPException(
            status_code=503,
            detail=(
                "No model provider is configured. Set MODEL_API_KEY and MODEL_NAME "
                "in backend/.env and restart the app."
            ),
        )

    provider_name = (settings.model_provider or "").strip().lower()
    if provider_name not in _OPENAI_COMPATIBLE:
        raise HTTPException(
            status_code=503,
            detail=(
                f"Unsupported model provider '{settings.model_provider}'. "
                "Configure an OpenAI-compatible provider."
            ),
        )

    return OpenAICompatibleProvider(
        base_url=settings.model_base_url,
        api_key=api_key,
        model=settings.model_name,
        timeout=settings.provider_timeout_seconds,
        max_retries=settings.provider_max_retries,
        temperature=settings.model_temperature,
    )


def get_provider() -> LLMProvider:
    """FastAPI dependency returning the configured provider."""
    return build_provider()
