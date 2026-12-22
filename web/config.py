from __future__ import annotations

import os
import shutil
from dataclasses import dataclass
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def read_env_file(path: Path) -> dict[str, str]:
    values: dict[str, str] = {}
    if not path.is_file():
        return values
    for line in path.read_text(encoding="utf-8").splitlines():
        text = line.strip()
        if text and not text.startswith("#") and "=" in text:
            key, value = text.split("=", 1)
            values[key.strip()] = value.strip().strip("\"'")
    return values


@dataclass(frozen=True)
class Settings:
    engine: str
    database: Path
    threads: int
    max_sessions: int


def load_settings() -> Settings:
    values = {**read_env_file(ROOT / ".env"), **os.environ}
    engine = values.get("FLUIDLAB_ENGINE") or shutil.which("fluidlab") or str(ROOT / "bin" / "fluidlab")
    return Settings(
        engine=engine,
        database=Path(values.get("FLUIDLAB_DATABASE") or ROOT / "data" / "experiments.db"),
        threads=int(values.get("FLUIDLAB_THREADS") or 0),
        max_sessions=int(values.get("FLUIDLAB_MAX_SESSIONS") or 4),
    )
