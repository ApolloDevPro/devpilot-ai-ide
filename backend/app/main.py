import secrets

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.config import settings
from app.api.chat import router as chat_router
from app.api.health import router as health_router
from app.api.sessions import router as sessions_router

app = FastAPI(title="DevPilot AI IDE backend")
app.include_router(health_router, prefix="/api")
app.include_router(sessions_router, prefix="/api")
app.include_router(chat_router, prefix="/api")

APP_ORIGINS = [
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "http://tauri.localhost",
    "https://tauri.localhost",
    "tauri://localhost",
]


@app.middleware("http")
async def require_per_launch_token(request: Request, call_next):
    if (
        not request.url.path.startswith("/api/")
        or request.url.path == "/api/health"
        or request.method == "OPTIONS"
    ):
        return await call_next(request)

    expected_token = settings.devpilot_api_token
    if not expected_token:
        return JSONResponse(
            status_code=503,
            content={"detail": "Backend per-launch authentication is not configured"},
        )

    scheme, separator, supplied_token = request.headers.get("authorization", "").partition(" ")
    if (
        not separator
        or scheme.lower() != "bearer"
        or not secrets.compare_digest(supplied_token, expected_token)
    ):
        return JSONResponse(
            status_code=401,
            headers={"WWW-Authenticate": "Bearer"},
            content={"detail": "A valid per-launch bearer token is required"},
        )

    return await call_next(request)


app.add_middleware(
    CORSMiddleware,
    allow_origins=APP_ORIGINS,
    allow_methods=["GET", "POST", "DELETE"],
    allow_headers=["Authorization", "Content-Type"],
)
