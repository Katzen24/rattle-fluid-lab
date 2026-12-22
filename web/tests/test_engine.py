from __future__ import annotations

import json
import struct
import zlib

import pytest

from web.config import ROOT

CIRCLE = "fluid oil; flow speed=0.01; shape circle diameter=0.05; grid cells=12"


@pytest.mark.parametrize(
    ("script", "hint"),
    [
        ("fluid watr; flow speed=1", "unknown fluid `watr`"),
        ("flow speed=2kg; shape circle diameter=1", "`kg` is not a unit of speed"),
        ("flow speed=1; shape circle", "needs `diameter=`"),
        ("flow speed=1; shape circle diameter=0.1 radius=3", "no setting `radius`"),
        ("flow speed=-1; shape circle diameter=0.1", "above zero"),
        ("flow speed=1; shape circle diameter=nan", "is not a number"),
        ("fluid oil; shape circle diameter=0.1", "needs a speed"),
        ("fluid oil; flow speed=1", "needs a shape"),
        ("flow speed=1; shape polygon points=[(0,0),(1,1)]", "from 3 to 2000 points"),
        ("fluid air; flow speed=20; shape circle diameter=1", "outside this engine's range"),
        ("fluid air; flow speed=0.5; shape circle diameter=0.1; grid cells=16", "finer grid"),
        ("spin fast", "unknown statement `spin`"),
    ],
)
def test_bad_scripts_are_refused_with_a_hint(fluidlab, script, hint):
    result = fluidlab("check", "-e", script)
    assert result.returncode == 1
    assert hint in result.stderr


def test_errors_name_the_line_and_column(fluidlab):
    result = fluidlab("check", "-", script="fluid water\nflow speed=1\nshape blob size=1\n")
    assert "line 3, column 7" in result.stderr


@pytest.mark.parametrize("path", sorted((ROOT / "examples").glob("*.flow")), ids=lambda it: it.stem)
def test_examples_are_accepted(fluidlab, path):
    assert fluidlab("check", str(path)).returncode == 0


def test_example_of_the_guide_is_accepted(fluidlab):
    example = fluidlab("spec").stdout.split("EXAMPLE", 1)[1].split("\n", 1)[1]
    assert fluidlab("check", "-", script=example).returncode == 0


def test_units_and_comments(fluidlab):
    plain = fluidlab("check", "-e", "fluid oil; flow speed=0.1; shape circle diameter=0.05")
    units = fluidlab("check", "-", script="fluid oil # thick\nflow speed=10cm/s\nshape circle diameter=50mm")
    assert plain.stdout == units.stdout


def test_reynolds_number(fluidlab):
    plan = json.loads(fluidlab("check", "-e", CIRCLE).stdout)
    assert plan["reynolds"] == pytest.approx(880 * 0.01 * 0.05 / 0.1, rel=1e-5)


def test_symmetric_flow_has_drag_and_no_lift(solve):
    result = solve(CIRCLE)
    body = result["bodies"][0]
    assert result["state"] == "steady"
    assert body["drag_n_per_m"] > 0
    assert abs(body["lift_coefficient"]) < 1e-6 * body["drag_coefficient"]


def test_a_tilted_plate_lifts_upwards(solve):
    result = solve("fluid oil; flow speed=0.02; shape plate length=0.05 thickness=0.01 angle=15; grid cells=20")
    assert result["bodies"][0]["lift_n_per_m"] > 0


def test_same_reynolds_number_gives_the_same_coefficient(solve):
    first = solve(CIRCLE)["bodies"][0]["drag_coefficient"]
    second = solve("fluid custom density=1000 viscosity=1; flow speed=0.044; shape circle diameter=0.1; grid cells=12")
    assert second["bodies"][0]["drag_coefficient"] == pytest.approx(first, rel=1e-4)


@pytest.mark.parametrize(
    ("reynolds", "shape"),
    [
        (15, "airfoil naca=2412 chord=5cm angle=15"),
        (15, "plate length=5cm thickness=1cm angle=60"),
        (19, "circle diameter=5cm"),
        (19, "rectangle length=5cm height=5cm"),
    ],
)
def test_coarse_grids_stay_stable_up_to_the_limit(solve, reynolds, shape):
    speed = reynolds * 16 * 1.002e-3 / 998.2 / 0.05
    result = solve(f"fluid water; flow speed={speed}; shape {shape}; grid cells=16; run passes=3")
    assert 0 < result["bodies"][0]["drag_coefficient"] < 5


def test_threads_only_change_rounding(fluidlab):
    one, three = (
        json.loads(fluidlab("run", "-e", CIRCLE, "--quiet", "--threads", str(count)).stdout) for count in (1, 3)
    )
    first, second = one["bodies"][0], three["bodies"][0]
    assert first["drag_coefficient"] == pytest.approx(second["drag_coefficient"], rel=1e-9)
    assert first["lift_coefficient"] == pytest.approx(second["lift_coefficient"], abs=1e-9)


def test_rounding_noise_does_not_choose_the_averaging_window(fluidlab):
    script = "fluid oil; flow speed=0.05; shape circle diameter=0.05; grid cells=20; run passes=3"
    drags = [
        json.loads(fluidlab("run", "-e", script, "--quiet", "--threads", str(count)).stdout)["bodies"][0]
        for count in (1, 3)
    ]
    for key in ("drag_coefficient", "drag_coefficient_min", "drag_coefficient_max"):
        assert drags[0][key] == pytest.approx(drags[1][key], rel=1e-9)


def test_strength_scales_the_safety_factor(solve):
    weak = solve(f"{CIRCLE}; material custom strength=10 span=1")["bodies"][0]
    strong = solve(f"{CIRCLE}; material custom strength=40 span=1")["bodies"][0]
    assert strong["safety_factor"] == pytest.approx(4 * weak["safety_factor"], rel=1e-5)


def test_circle_stress_matches_beam_theory(solve):
    result = solve(f"{CIRCLE}; material custom strength=10 span=2")
    body = result["bodies"][0]
    section_modulus = 3.14159265 * 0.05**3 / 32
    expected = body["drag_n_per_m"] * 2**2 / 2 / section_modulus / 1e6
    assert body["stress_mpa"] == pytest.approx(expected, rel=1e-3)


def test_fine_roughness_is_reported_as_negligible(fluidlab):
    plan = json.loads(fluidlab("check", "-e", f"{CIRCLE}; material glass").stdout)
    assert any("negligible" in text for text in plan["warnings"])


def test_channel_matches_the_exact_solution(fluidlab):
    result = fluidlab("validate", "channel")
    assert result.returncode == 0, result.stdout
    assert json.loads(result.stdout)["passed"] is True


def png_rows(data: bytes) -> tuple[int, int, bytes]:
    assert data[:8] == b"\x89PNG\r\n\x1a\n"
    place, body, size = 8, b"", (0, 0)
    while place < len(data):
        length, kind = struct.unpack(">I4s", data[place : place + 8])
        chunk = data[place + 8 : place + 8 + length]
        (check,) = struct.unpack(">I", data[place + 8 + length : place + 12 + length])
        assert check == zlib.crc32(kind + chunk)
        if kind == b"IHDR":
            size = struct.unpack(">II", chunk[:8])
        if kind == b"IDAT":
            body += chunk
        place += 12 + length
    return *size, zlib.decompress(body)


def test_pictures_and_tables(fluidlab, tmp_path):
    names = {key: str(tmp_path / f"out.{key}") for key in ("png", "gif", "history", "field")}
    options = ("--image", names["png"], "--gif", names["gif"], "--history", names["history"], "--field", names["field"])
    result = fluidlab("run", "-e", f"{CIRCLE}; run passes=2", "--quiet", "--width", "400", *options)
    assert result.returncode == 0, result.stderr
    width, height, rows = png_rows((tmp_path / "out.png").read_bytes())
    assert width == 400
    assert len(rows) == (width + 1) * height
    gif = (tmp_path / "out.gif").read_bytes()
    assert gif[:6] == b"GIF89a" and gif[-1] == 0x3B
    grid = json.loads(result.stdout)["grid"]
    assert len((tmp_path / "out.field").read_text().splitlines()) == grid[0] * grid[1] + 1
    assert (tmp_path / "out.history").read_text().startswith("seconds,flow_times,drag_coefficient_1")
