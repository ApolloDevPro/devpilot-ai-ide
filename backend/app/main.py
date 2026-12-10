from fastapi import FastAPI

from app.api.health import router as health_router

app = FastAPI(title="DevPilot AI IDE backend")
app.include_router(health_router, prefix="/api")

# TODO (documentation 9.4): bind to 127.0.0.1 only, require the per-launch token,
# and restrict CORS to the application origin.
