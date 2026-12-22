from __future__ import annotations

import json
import sqlite3
import struct
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import UTC, datetime
from pathlib import Path

from web.engine import Frame

SCHEMA = """
CREATE TABLE IF NOT EXISTS experiments (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    created_at TEXT NOT NULL,
    script TEXT NOT NULL,
    scene TEXT NOT NULL,
    shape TEXT,
    fluid TEXT NOT NULL,
    density_kg_m3 REAL NOT NULL,
    viscosity_pa_s REAL NOT NULL,
    speed_m_s REAL NOT NULL,
    scene_length_m REAL NOT NULL,
    scene_height_m REAL NOT NULL,
    reference_length_m REAL NOT NULL,
    reynolds REAL NOT NULL,
    cells REAL NOT NULL,
    state TEXT NOT NULL,
    simulated_seconds REAL NOT NULL,
    material TEXT,
    strength_mpa REAL,
    roughness_m REAL,
    span_m REAL,
    drag_coefficient REAL,
    lift_coefficient REAL,
    drag_n_per_m REAL,
    lift_n_per_m REAL,
    strouhal REAL,
    frequency_hz REAL,
    stress_mpa REAL,
    safety_factor REAL,
    strength_verdict TEXT,
    warnings TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS forces (
    experiment_id INTEGER NOT NULL REFERENCES experiments(id) ON DELETE CASCADE,
    seconds REAL NOT NULL,
    drag_coefficient REAL NOT NULL,
    lift_coefficient REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS forces_by_experiment ON forces(experiment_id);
CREATE TABLE IF NOT EXISTS field (
    experiment_id INTEGER NOT NULL REFERENCES experiments(id) ON DELETE CASCADE,
    x_m REAL NOT NULL,
    y_m REAL NOT NULL,
    u_m_s REAL NOT NULL,
    v_m_s REAL NOT NULL,
    pressure_pa REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS field_by_experiment ON field(experiment_id);
"""

TABLES = {"results": "experiments", "forces": "forces", "field": "field"}
MOST_FIELD_POINTS = 12000
MOST_FORCE_ROWS = 5000


def field_rows(frame: Frame) -> Iterator[tuple[float, float, float, float, float]]:
    header = frame.header
    columns, rows = header["columns"], header["rows"]
    count = columns * rows
    values = struct.unpack(f"<{3 * count}h", frame.payload)
    skip = 1
    while (columns // skip) * (rows // skip) > MOST_FIELD_POINTS:
        skip += 1
    spacing = header["spacing"]
    for row in range(0, rows, skip):
        for column in range(0, columns, skip):
            cell = row * columns + column
            yield (
                (column + 0.5) * spacing,
                (row + 0.5) * spacing,
                values[cell] * header["u_scale"],
                values[count + cell] * header["v_scale"],
                values[2 * count + cell] * header["p_scale"],
            )


class Store:
    def __init__(self, path: Path) -> None:
        self.path = path
        path.parent.mkdir(parents=True, exist_ok=True)
        with self.connect() as database:
            database.executescript(SCHEMA)

    @contextmanager
    def connect(self) -> Iterator[sqlite3.Connection]:
        database = sqlite3.connect(self.path, timeout=15)
        database.row_factory = sqlite3.Row
        database.execute("PRAGMA foreign_keys = ON")
        try:
            with database:
                yield database
        finally:
            database.close()

    def save(self, name: str, script: str, frame: Frame, history: list[dict[str, float]]) -> int:
        header = frame.header
        body = header["bodies"][0] if header["bodies"] else {}
        row = {
            "name": name,
            "created_at": datetime.now(UTC).isoformat(timespec="seconds"),
            "script": script,
            "scene": header["scene"],
            "shape": ", ".join(it["shape"] for it in header["bodies"]) or None,
            "fluid": header["fluid"],
            "density_kg_m3": header["density"],
            "viscosity_pa_s": header["viscosity"],
            "speed_m_s": header["speed"],
            "scene_length_m": header["scene_length"],
            "scene_height_m": header["scene_height"],
            "reference_length_m": header["reference_length"],
            "reynolds": header["reynolds"],
            "cells": header["cells"],
            "state": header["state"],
            "simulated_seconds": header["seconds"],
            "material": header.get("material"),
            "strength_mpa": header.get("strength_mpa"),
            "roughness_m": header.get("roughness"),
            "span_m": header.get("span"),
            "drag_coefficient": body.get("drag_coefficient"),
            "lift_coefficient": body.get("lift_coefficient"),
            "drag_n_per_m": body.get("drag_n_per_m"),
            "lift_n_per_m": body.get("lift_n_per_m"),
            "strouhal": header["strouhal"],
            "frequency_hz": header["frequency_hz"],
            "stress_mpa": body.get("stress_mpa"),
            "safety_factor": body.get("safety_factor"),
            "strength_verdict": body.get("strength_verdict"),
            "warnings": json.dumps(header["warnings"]),
        }
        skip = max(1, -(-len(history) // MOST_FORCE_ROWS))
        with self.connect() as database:
            marks = ", ".join(f":{key}" for key in row)
            cursor = database.execute(f"INSERT INTO experiments ({', '.join(row)}) VALUES ({marks})", row)
            identity = cursor.lastrowid
            database.executemany(
                "INSERT INTO forces VALUES (?, ?, ?, ?)",
                [(identity, it["seconds"], it["drag_coefficient"], it["lift_coefficient"]) for it in history[::skip]],
            )
            database.executemany(
                "INSERT INTO field VALUES (?, ?, ?, ?, ?, ?)", ((identity, *it) for it in field_rows(frame))
            )
        return identity

    def experiments(self) -> list[dict]:
        with self.connect() as database:
            return [dict(it) for it in database.execute("SELECT * FROM experiments ORDER BY id DESC")]

    def exists(self, identity: int) -> bool:
        with self.connect() as database:
            return database.execute("SELECT 1 FROM experiments WHERE id = ?", (identity,)).fetchone() is not None

    def delete(self, identity: int) -> bool:
        with self.connect() as database:
            return database.execute("DELETE FROM experiments WHERE id = ?", (identity,)).rowcount > 0

    def rows(self, content: str, identity: int | None) -> tuple[list[str], list[tuple]]:
        table = TABLES[content]
        key = "id" if content == "results" else "experiment_id"
        query, values = f"SELECT * FROM {table}", ()
        if identity is not None:
            query, values = f"{query} WHERE {key} = ?", (identity,)
        with self.connect() as database:
            cursor = database.execute(f"{query} ORDER BY {key}, rowid", values)
            columns = [it[0] for it in cursor.description]
            return columns, [tuple(it) for it in cursor]
