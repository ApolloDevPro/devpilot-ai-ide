import pytest
from fastapi.testclient import TestClient

from app.api.chat import build_context
from app.config import settings
from app.llm.factory import get_provider
from app.llm.provider import LLMProvider, LLMRateLimitError
from app.main import app

client = TestClient(app)


class FakeProvider(LLMProvider):
    def __init__(self, deltas=None, error=None):
        self.deltas = deltas if deltas is not None else ["Hello", " from", " the model."]
        self.error = error
        self.seen = None
        self.closed = False

    async def stream_chat(self, messages, *, model=None, max_tokens=None):
        self.seen = messages
        if self.error is not None:
            raise self.error
        for delta in self.deltas:
            yield delta

    async def aclose(self):
        self.closed = True


def _use_provider(provider: FakeProvider) -> None:
    app.dependency_overrides[get_provider] = lambda: provider


def _create_session(auth_headers):
    response = client.post("/api/sessions", json={"title": ""}, headers=auth_headers)
    assert response.status_code == 201
    return response.json()["id"]


def test_chat_streams_and_persists(auth_headers):
    provider = FakeProvider()
    _use_provider(provider)
    session_id = _create_session(auth_headers)

    response = client.post(
        "/api/chat",
        json={"session_id": session_id, "message": "Say hello"},
        headers=auth_headers,
    )

    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/event-stream")
    body = response.text
    assert "event: delta" in body
    assert "Hello" in body
    assert "event: done" in body
    assert provider.closed is True
    assert provider.seen[-1] == {"role": "user", "content": "Say hello"}

    detail = client.get(f"/api/sessions/{session_id}", headers=auth_headers).json()
    roles = [message["role"] for message in detail["messages"]]
    assert roles == ["user", "assistant"]
    assert detail["messages"][1]["content"] == "Hello from the model."
    assert detail["title"] == "Say hello"


def test_chat_requires_launch_token(auth_headers):
    _use_provider(FakeProvider())
    session_id = _create_session(auth_headers)

    response = client.post(
        "/api/chat", json={"session_id": session_id, "message": "hi"}
    )

    assert response.status_code == 401


def test_chat_unknown_session_returns_404(auth_headers):
    _use_provider(FakeProvider())

    response = client.post(
        "/api/chat",
        json={"session_id": "missing", "message": "hi"},
        headers=auth_headers,
    )

    assert response.status_code == 404


def test_chat_reports_rate_limit_as_error_event(auth_headers):
    _use_provider(FakeProvider(error=LLMRateLimitError()))
    session_id = _create_session(auth_headers)

    response = client.post(
        "/api/chat",
        json={"session_id": session_id, "message": "hi"},
        headers=auth_headers,
    )

    assert response.status_code == 200
    assert "event: error" in response.text
    assert "rate limit" in response.text.lower()

    detail = client.get(f"/api/sessions/{session_id}", headers=auth_headers).json()
    assert [message["role"] for message in detail["messages"]] == ["user"]


def test_sessions_list_and_delete(auth_headers):
    session_id = _create_session(auth_headers)
    listed = client.get("/api/sessions", headers=auth_headers).json()["sessions"]
    assert [item["id"] for item in listed] == [session_id]

    deleted = client.delete(f"/api/sessions/{session_id}", headers=auth_headers)
    assert deleted.status_code == 200
    assert client.get(f"/api/sessions/{session_id}", headers=auth_headers).status_code == 404


def test_build_context_keeps_recent_messages_within_limits():
    messages = [{"role": "user", "content": f"message-{index}"} for index in range(10)]

    context = build_context(messages, max_messages=3, max_chars=10_000)

    assert context == [
        {"role": "user", "content": "message-7"},
        {"role": "user", "content": "message-8"},
        {"role": "user", "content": "message-9"},
    ]


def test_build_context_enforces_character_budget():
    messages = [
        {"role": "user", "content": "x" * 40},
        {"role": "assistant", "content": "y" * 40},
        {"role": "user", "content": "z" * 40},
    ]

    context = build_context(messages, max_messages=10, max_chars=90)

    assert [message["content"][0] for message in context] == ["y", "z"]


def test_chat_uses_configured_output_limit(auth_headers, monkeypatch):
    monkeypatch.setattr(settings, "max_output_tokens", 256)
    captured = {}

    class CapturingProvider(FakeProvider):
        async def stream_chat(self, messages, *, model=None, max_tokens=None):
            captured["max_tokens"] = max_tokens
            async for delta in super().stream_chat(messages, model=model, max_tokens=max_tokens):
                yield delta

    _use_provider(CapturingProvider())
    session_id = _create_session(auth_headers)
    client.post(
        "/api/chat",
        json={"session_id": session_id, "message": "hi"},
        headers=auth_headers,
    )

    assert captured["max_tokens"] == 256
