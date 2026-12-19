"""PyInstaller entry point for the bundled backend sidecar.

Tauri launches this executable (see `externalBin` in tauri.conf.json) with
``--host``/``--port`` and the per-launch API token in the environment, exactly
like the ``python -m uvicorn`` fallback used in development. Freezing the
backend this way means packaged installs run on Windows, Linux and macOS
without requiring a system Python installation.
"""

from __future__ import annotations

import argparse

import uvicorn

from app.main import app


def main() -> None:
    parser = argparse.ArgumentParser(description="DevPilot backend sidecar")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, required=True)
    args = parser.parse_args()
    uvicorn.run(app, host=args.host, port=args.port, access_log=False)


if __name__ == "__main__":
    main()
