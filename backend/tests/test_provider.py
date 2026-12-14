import httpx
import pytest

from app.llm.openai_compatible import OpenAICompatibleProvider
from app.llm.provider import LLMAuthError, LLMProviderError, LLMRateLimitError

SSE_BODY = (
    b'data: {"choices":[{"delta":{"content":"Hello"}}]}\n\n'
    b'data: {"choices":[{"delta":{"content":" there"}}]}\n\n'
    b"data: [DONE]\n\n"
)


def _provider(handler, **kwargs):
    client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    return OpenAICompatibleProvider(
        base_url="https://example.test/v1",
        api_key="secret",
        model="test-model",
        client=client,
        **kwargs,
    )


@pytest.mark.asyncio
async def test_streams_openai_compatible_deltas():
    provider = _provider(lambda request: httpx.Response(200, content=SSE_BODY))

    chunks = [chunk async for chunk in provider.stream_chat([{"role": "user", "content": "hi"}])]

    assert chunks == ["Hello", " there"]
    await provider.aclose()


@pytest.mark.asyncio
async def test_auth_failure_maps_to_auth_error():
    provider = _provider(lambda request: httpx.Response(401, content=b"nope"))

    with pytest.raises(LLMAuthError):
        async for _ in provider.stream_chat([{"role": "user", "content": "hi"}]):
            pass
    await provider.aclose()


@pytest.mark.asyncio
async def test_rate_limit_maps_to_rate_limit_error():
    provider = _provider(lambda request: httpx.Response(429, content=b"slow down"), max_retries=0)

    with pytest.raises(LLMRateLimitError):
        async for _ in provider.stream_chat([{"role": "user", "content": "hi"}]):
            pass
    await provider.aclose()


@pytest.mark.asyncio
async def test_server_error_is_reported_with_status():
    provider = _provider(
        lambda request: httpx.Response(500, content=b"boom"), max_retries=0
    )

    with pytest.raises(LLMProviderError) as excinfo:
        async for _ in provider.stream_chat([{"role": "user", "content": "hi"}]):
            pass
    assert excinfo.value.status_code == 500
    await provider.aclose()
