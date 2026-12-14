"""Conversation session API (FR-16)."""
from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from app.db.storage import Storage, get_storage

router = APIRouter()


class SessionCreate(BaseModel):
    title: str = Field(default="", max_length=200)


@router.get("/sessions")
def list_sessions(store: Storage = Depends(get_storage)) -> dict[str, list[dict[str, Any]]]:
    return {"sessions": store.list_sessions()}


@router.post("/sessions", status_code=201)
def create_session(
    payload: SessionCreate | None = None, store: Storage = Depends(get_storage)
) -> dict[str, Any]:
    title = (payload.title if payload else "").strip()
    return store.create_session(title)


@router.get("/sessions/{session_id}")
def get_session(
    session_id: str, store: Storage = Depends(get_storage)
) -> dict[str, Any]:
    session = store.get_session(session_id)
    if session is None:
        raise HTTPException(status_code=404, detail="Session not found")
    return {**session, "messages": store.get_messages(session_id)}


@router.delete("/sessions/{session_id}")
def delete_session(
    session_id: str, store: Storage = Depends(get_storage)
) -> dict[str, bool]:
    if not store.delete_session(session_id):
        raise HTTPException(status_code=404, detail="Session not found")
    return {"deleted": True}
