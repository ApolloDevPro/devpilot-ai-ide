"""Model provider interface.

Status: interface only. Keep provider-specific code behind this class so the
application is not tied to one vendor (documentation 8.1).
"""
from abc import ABC, abstractmethod
from collections.abc import AsyncIterator


class LLMProvider(ABC):
    @abstractmethod
    def stream_chat(self, messages: list[dict], tools: list[dict] | None = None) -> AsyncIterator[str]:
        """Stream a model response."""
