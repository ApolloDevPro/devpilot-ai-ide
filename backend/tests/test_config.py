from pathlib import Path

from app.config import BACKEND_DIR, Settings


def test_database_defaults_to_backend_dir():
    settings = Settings(_env_file=None)
    assert settings.resolved_database_path == BACKEND_DIR / "devpilot.db"


def test_database_uses_data_dir_when_shell_provides_one(tmp_path: Path):
    settings = Settings(_env_file=None, devpilot_data_dir=str(tmp_path))
    assert settings.resolved_database_path == tmp_path / "devpilot.db"


def test_relative_database_path_resolves_under_data_dir(tmp_path: Path):
    settings = Settings(
        _env_file=None,
        devpilot_data_dir=str(tmp_path),
        database_path="state/chat.db",
    )
    assert settings.resolved_database_path == tmp_path / "state" / "chat.db"


def test_absolute_database_path_wins(tmp_path: Path):
    absolute = tmp_path / "elsewhere.db"
    settings = Settings(
        _env_file=None,
        devpilot_data_dir=str(tmp_path / "data"),
        database_path=str(absolute),
    )
    assert settings.resolved_database_path == absolute
