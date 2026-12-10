"""Workspace boundary enforcement (path traversal protection)."""
from pathlib import Path


class PathOutsideWorkspaceError(ValueError):
    """Raised when a path resolves outside the authorised workspace."""


def resolve_in_workspace(workspace_root: str | Path, relative_path: str | Path) -> Path:
    """Resolve a path and guarantee it stays inside the workspace.

    Symlinks and ".." segments are resolved before the check.
    """
    root = Path(workspace_root).resolve()
    target = (root / relative_path).resolve()
    if not target.is_relative_to(root):
        raise PathOutsideWorkspaceError(f"Path escapes workspace: {relative_path}")
    return target
