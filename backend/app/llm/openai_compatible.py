"""OpenAI-compatible streaming provider.

Works with any vendor that implements the OpenAI ``/chat/completions`` API with
``stream: true`` (for example OpenAI, Azure OpenAI compatible gateways, Groq,
Together, OpenRouter and local servers). Provider-specific behaviour stays behind
:class:`app.llm.provider.LLMProvider`.
"""
from __future__ import annotations

import asyncio
import json
from collections.abc import AsyncIterator

import httpx

from app.llm.provider import (
    ChatMessage,
    LLMAuthError,
    LLMProvider,
    LLMProviderError,
    LLMRateLimitError,
    LLMTimeoutError,
    LLMUnavailableError,
)

_RETRYABLE_STATUS = {408, 409, 425, 429, 500, 502, 503, 504}


class OpenAICompatibleProvider(LLMProvider):
    def __init__(
        self,
        *,
        base_url: str,
        api_key: str,
        model: str,
        timeout: float = 60.0,
        max_retries: int = 2,
        temperature: float = 0.2,
        client: httpx.AsyncClient | None = None,
    ) -> None:
        self.base_url = base_url.rstrip("/")
        self.api_key = api_key
        self.model = model
        self.temperature = temperature
        self.max_retries = max(0, max_retries)
        self._timeout = timeout
        self._client = client
        self._owns_client = client is None

    def _endpoint(self) -> str:
        return f"{self.base_url}/chat/completions"

    def _headers(self) -> dict[str, str]:
        return {
            "Authorization": f"Bearer {self.api_key}",
            "Content-Type": "application/json",
            "Accept": "text/event-stream",
        }

    def _payload(
        self, messages: list[ChatMessage], model: str | None, max_tokens: int | None
    ) -> dict[str, object]:
        payload: dict[str, object] = {
            "model": model or self.model,
            "messages": messages,
            "stream": True,
            "temperature": self.temperature,
        }
        if max_tokens is not None:
            payload["max_tokens"] = max_tokens
        return payload

    async def _get_client(self) -> httpx.AsyncClient:
        if self._client is None:
            self._client = httpx.AsyncClient(timeout=self._timeout)
            self._owns_client = True
        return self._client

    async def aclose(self) -> None:
        if self._owns_client and self._client is not None:
            await self._client.aclose()
        self._client = None

    async def stream_chat(
        self,
        messages: list[ChatMessage],
        *,
        model: str | None = None,
        max_tokens: int | None = None,
    ) -> AsyncIterator[str]:
        client = await self._get_client()
        payload = self._payload(messages, model, max_tokens)
        attempt = 0
        emitted = False

        while True:
            try:
                async with client.stream(
                    "POST",
                    self._endpoint(),
                    json=payload,
                    headers=self._headers(),
                ) as response:
                    if response.status_code in (401, 403):
                        await response.aread()
                        raise LLMAuthError()

                    if response.status_code == 429:
                        await response.aread()
                        if attempt < self.max_retries and not emitted:
                            await asyncio.sleep(self._retry_delay(response, attempt))
                            attempt += 1
                            continue
                        raise LLMRateLimitError()

                    if response.status_code >= 400:
                        detail = (await response.aread()).decode("utf-8", "replace")
                        raise LLMProviderError(
                            f"The model provider returned HTTP {response.status_code}. "
                            f"{detail[:300]}".strip(),
                            status_code=response.status_code,
                            retryable=response.status_code in _RETRYABLE_STATUS,
                        )

                    async for line in response.aiter_lines():
                        if not line or not line.startswith("data:"):
                            continue
                        data = line[len("data:") :].strip()
                        if not data:
                            continue
                        if data == "[DONE]":
                            return
                        try:
                            chunk = json.loads(data)
                        except json.JSONDecodeError:
                            continue
                        if isinstance(chunk, dict) and chunk.get("error"):
                            error = chunk["error"]
                            message = (
                                error.get("message") if isinstance(error, dict) else str(error)
                            )
                            raise LLMProviderError(
                                f"The model provider reported an error: {message}"
                            )
                        for choice in chunk.get("choices") or []:
                            delta = choice.get("delta") or {}
                            text = delta.get("content")
                            if text:
                                emitted = True
                                yield text
                return
            except (httpx.TimeoutException, asyncio.TimeoutError) as error:
                if attempt < self.max_retries and not emitted:
                    await asyncio.sleep(self._retry_delay(None, attempt))
                    attempt += 1
                    continue
                raise LLMTimeoutError() from error
            except httpx.TransportError as error:
                if attempt < self.max_retries and not emitted:
                    await asyncio.sleep(self._retry_delay(None, attempt))
                    attempt += 1
                    continue
                raise LLMUnavailableError(
                    f"Could not reach the model provider: {error}"
                ) from error

    @staticmethod
    def _retry_delay(response: httpx.Response | None, attempt: int) -> float:
        if response is not None:
            retry_after = response.headers.get("retry-after")
            if retry_after:
                try:
                    return min(float(retry_after), 30.0)
                except ValueError:
                    pass
        return min(2.0**attempt, 8.0)
