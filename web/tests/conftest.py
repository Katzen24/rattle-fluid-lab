from __future__ import annotations

import json
import subprocess
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from web.app import create_app
from web.config import Settings, load_settings


@pytest.fixture(scope="session")
def engine() -> str:
    path = load_settings().engine
    if not Path(path).is_file():
        pytest.fail(f"no engine at {path}")
    return path


@pytest.fixture
def fluidlab(engine):
    def run(*arguments: str, script: str = "") -> subprocess.CompletedProcess:
        return subprocess.run([engine, *arguments], input=script, capture_output=True, text=True, timeout=120)

    return run


@pytest.fixture
def solve(fluidlab):
    def run(script: str) -> dict:
        result = fluidlab("run", "-", "--quiet", script=script)
        assert result.returncode == 0, result.stderr
        return json.loads(result.stdout)

    return run


@pytest.fixture
def client(engine, tmp_path):
    settings = Settings(engine=engine, database=tmp_path / "lab.db", threads=1, max_sessions=2)
    with TestClient(create_app(settings)) as it:
        yield it
