"""Model provider interface and error types.

Keep provider-specific code behind this interface so the application is not tied
to one vendor (documentation 8.1). Implementations stream plain text deltas; the
API layer is responsible for turning them into server-sent events.
"""
from __future__ import annotations

from abc import ABC, abstractmethod
from collections.abc import AsyncIterator
from typing import TypedDict


class ChatMessage(TypedDict):
    role: str
    content: str


class LLMProviderError(Exception):
    """Base class for provider failures with a user-safe message."""

    def __init__(
        self,
        message: str,
        *,
        status_code: int | None = None,
        retryable: bool = False,
    ) -> None:
        super().__init__(message)
        self.message = message
        self.status_code = status_code
        self.retryable = retryable


class LLMAuthError(LLMProviderError):
    """The provider rejected the credentials."""

    def __init__(self, message: str = "The model provider rejected the configured API key.") -> None:
        super().__init__(message, status_code=401, retryable=False)


class LLMRateLimitError(LLMProviderError):
    """The provider rate-limited the request."""

    def __init__(self, message: str = "The model provider rate limit was reached. Try again shortly.") -> None:
        super().__init__(message, status_code=429, retryable=True)


class LLMTimeoutError(LLMProviderError):
    """The provider did not respond in time."""

    def __init__(self, message: str = "The model provider timed out.") -> None:
        super().__init__(message, status_code=504, retryable=True)


class LLMUnavailableError(LLMProviderError):
    """The provider could not be reached."""

    def __init__(self, message: str = "The model provider is unavailable.") -> None:
        super().__init__(message, status_code=503, retryable=True)


class ProviderNotConfiguredError(LLMProviderError):
    """No model provider credentials are configured."""

    def __init__(self, message: str = "No model provider is configured. Set MODEL_API_KEY and MODEL_NAME.") -> None:
        super().__init__(message, status_code=503, retryable=False)


class LLMProvider(ABC):
    """Vendor-neutral streaming chat interface."""

    @abstractmethod
    def stream_chat(
        self,
        messages: list[ChatMessage],
        *,
        model: str | None = None,
        max_tokens: int | None = None,
    ) -> AsyncIterator[str]:
        """Stream the assistant response as text deltas."""

    async def aclose(self) -> None:  # pragma: no cover - optional cleanup hook
        """Release any long-lived resources held by the provider."""
        return None
