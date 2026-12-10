import pytest

from app.security.paths import PathOutsideWorkspaceError, resolve_in_workspace


def test_inside_workspace(tmp_path):
    assert resolve_in_workspace(tmp_path, "src/a.py") == (tmp_path / "src" / "a.py").resolve()


def test_parent_traversal_blocked(tmp_path):
    with pytest.raises(PathOutsideWorkspaceError):
        resolve_in_workspace(tmp_path, "../outside.txt")


def test_absolute_path_blocked(tmp_path):
    with pytest.raises(PathOutsideWorkspaceError):
        resolve_in_workspace(tmp_path, "/etc/passwd")
