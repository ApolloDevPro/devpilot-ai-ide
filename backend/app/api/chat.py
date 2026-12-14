"""Streaming chat endpoint (FR-07, FR-08, FR-24).

The browser/desktop UI never talks to a model directly. This endpoint builds a
bounded context from stored history, streams assistant deltas as Server-Sent
Events, persists the final (or partial) assistant message, and maps provider
failures to clear error events.
"""
from __future__ import annotations

import asyncio
import json
from collections.abc import AsyncIterator

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from app.config import settings
from app.db.storage import Storage, get_storage
from app.llm.factory import get_provider
from app.llm.provider import ChatMessage, LLMProvider, LLMProviderError

router = APIRouter()

SSE_HEADERS = {
    "Cache-Control": "no-cache",
    "Connection": "keep-alive",
    "X-Accel-Buffering": "no",
}


class ChatRequest(BaseModel):
    session_id: str = Field(min_length=1)
    message: str = Field(min_length=1, max_length=200_000)
    model: str | None = None


def _sse(event: str, data: dict[str, object]) -> str:
    return f"event: {event}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"


def build_context(
    messages: list[dict[str, object]],
    *,
    max_messages: int,
    max_chars: int,
) -> list[ChatMessage]:
    """Return the most recent messages within the configured limits."""
    recent = messages[-max_messages:] if max_messages > 0 else messages
    selected: list[ChatMessage] = []
    total = 0
    for message in reversed(recent):
        content = str(message.get("content", ""))
        if len(content) > max_chars:
            content = content[-max_chars:]
        if selected and total + len(content) > max_chars:
            break
        selected.append({"role": str(message.get("role", "user")), "content": content})
        total += len(content)
    selected.reverse()
    return selected


@router.post("/chat")
async def chat(
    payload: ChatRequest,
    request: Request,
    store: Storage = Depends(get_storage),
    provider: LLMProvider = Depends(get_provider),
) -> StreamingResponse:
    session = store.get_session(payload.session_id)
    if session is None:
        raise HTTPException(status_code=404, detail="Session not found")

    user_message = payload.message.strip()
    if not user_message:
        raise HTTPException(status_code=422, detail="Message must not be empty")

    store.add_message(payload.session_id, "user", user_message)
    if not session["title"]:
        store.set_title(payload.session_id, user_message.splitlines()[0][:80])

    context = build_context(
        store.get_messages(payload.session_id),
        max_messages=settings.max_context_messages,
        max_chars=settings.max_message_chars,
    )

    async def event_stream() -> AsyncIterator[str]:
        chunks: list[str] = []
        errored = False
        try:
            async for delta in provider.stream_chat(
                context,
                model=payload.model,
                max_tokens=settings.max_output_tokens,
            ):
                if await request.is_disconnected():
                    break
                chunks.append(delta)
                yield _sse("delta", {"text": delta})
        except asyncio.CancelledError:
            raise
        except LLMProviderError as error:
            errored = True
            yield _sse(
                "error",
                {"message": error.message, "status": error.status_code},
            )
        except Exception:  # noqa: BLE001 - never leak internals to the UI
            errored = True
            yield _sse(
                "error",
                {"message": "The model request failed unexpectedly.", "status": 500},
            )
        finally:
            text = "".join(chunks)
            if text:
                store.add_message(payload.session_id, "assistant", text)
            await provider.aclose()

        if not errored:
            yield _sse("done", {"message": "".join(chunks)})

    return StreamingResponse(
        event_stream(), media_type="text/event-stream", headers=SSE_HEADERS
    )
