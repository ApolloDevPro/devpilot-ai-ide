"""Build the frozen backend sidecar binary for the current platform.

Output goes to ``src-tauri/binaries/devpilot-backend-<target-triple>[.exe]``,
which Tauri copies next to the app executable via the ``externalBin``
setting in ``tauri.conf.json``. Run this before ``tauri build``:

    python -m pip install -r backend/requirements-dev.txt
    python backend/build_sidecar.py

PyInstaller cannot cross-compile, so run it on (or via CI on) each target
platform: Windows, Linux and macOS.
"""

from __future__ import annotations

import platform
import shutil
import subprocess
import sys
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent
BINARIES_DIR = BACKEND_DIR.parent / "src-tauri" / "binaries"


def target_triple() -> tuple[str, str]:
    """Rust target triple + executable suffix for this host."""
    machine = platform.machine().lower()
    arch = "aarch64" if machine in {"arm64", "aarch64"} else "x86_64"
    if sys.platform.startswith("win"):
        return f"{arch}-pc-windows-msvc", ".exe"
    if sys.platform == "darwin":
        return f"{arch}-apple-darwin", ""
    return f"{arch}-unknown-linux-gnu", ""


def main() -> None:
    try:
        import PyInstaller  # noqa: F401
    except ImportError as error:
        raise SystemExit(
            "PyInstaller is not installed. Run:\n"
            "  python -m pip install -r backend/requirements-dev.txt"
        ) from error

    triple, suffix = target_triple()
    dist_dir = BACKEND_DIR / "dist-sidecar"
    work_dir = BACKEND_DIR / "build-sidecar"

    command = [
        sys.executable,
        "-m",
        "PyInstaller",
        "--noconfirm",
        "--clean",
        "--onefile",
        "--name",
        "devpilot-backend",
        "--distpath",
        str(dist_dir),
        "--workpath",
        str(work_dir),
        "--specpath",
        str(work_dir),
        "--paths",
        str(BACKEND_DIR),
        # uvicorn loads protocol implementations dynamically.
        "--collect-all",
        "uvicorn",
        # Optional-but-expected keyring store (see app/security/credentials.py):
        # backends are discovered via entry points, so bundle the package and
        # its distribution metadata.
        "--collect-all",
        "keyring",
        "--copy-metadata",
        "keyring",
        str(BACKEND_DIR / "run_backend.py"),
    ]
    print("+", " ".join(command), flush=True)
    subprocess.run(command, check=True)

    built = dist_dir / f"devpilot-backend{suffix}"
    if not built.is_file():
        raise SystemExit(f"PyInstaller output not found at {built}")

    BINARIES_DIR.mkdir(parents=True, exist_ok=True)
    destination = BINARIES_DIR / f"devpilot-backend-{triple}{suffix}"
    destination.unlink(missing_ok=True)
    shutil.move(str(built), str(destination))
    print(f"Sidecar ready: {destination}")


if __name__ == "__main__":
    main()
