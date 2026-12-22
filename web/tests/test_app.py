from __future__ import annotations

import io
import json
import sqlite3
import struct

import pytest
from openpyxl import load_workbook

SCRIPT = "fluid oil\nflow speed=0.02 # slow\nshape circle diameter=0.05\ngrid cells=12"


def unpack(data: bytes) -> tuple[dict, bytes]:
    (size,) = struct.unpack("<I", data[:4])
    return json.loads(data[4 : 4 + size]), data[4 + size :]


def next_frame(socket) -> tuple[dict, bytes]:
    while True:
        message = socket.receive()
        if message.get("bytes"):
            return unpack(message["bytes"])
        assert "error" not in message["text"], message["text"]


def next_text(socket) -> dict:
    while True:
        message = socket.receive()
        if message.get("text"):
            return json.loads(message["text"])


@pytest.fixture
def saved(client) -> int:
    with client.websocket_connect("/ws") as socket:
        socket.send_json({"type": "load", "script": SCRIPT})
        header, _ = next_frame(socket)
        while header["flow_times"] < 1:
            header, _ = next_frame(socket)
        socket.send_json({"type": "save", "name": "=oil, 'thick'"})
        return next_text(socket)["id"]


def test_page_and_catalog(client):
    assert "Rattle Fluid Lab" in client.get("/").text
    names = {it["name"] for it in client.get("/api/catalog").json()["fluids"]}
    assert {"water", "air", "oil", "honey"} <= names
    assert "FLUIDLAB SCRIPT" in client.get("/api/spec").text


def test_check_explains_what_is_wrong(client):
    assert client.post("/api/check", json={"script": SCRIPT}).json()["reynolds"] == pytest.approx(8.8)
    response = client.post("/api/check", json={"script": "fluid watr"})
    assert response.status_code == 422
    assert "unknown fluid" in response.text


def test_frames_carry_the_whole_field(client):
    with client.websocket_connect("/ws") as socket:
        socket.send_json({"type": "load", "script": SCRIPT})
        header, payload = next_frame(socket)
    assert len(payload) == header["columns"] * header["rows"] * 6
    assert header["fluid"] == "oil"


def test_a_change_keeps_the_flow_and_a_bad_one_is_refused(client):
    with client.websocket_connect("/ws") as socket:
        socket.send_json({"type": "load", "script": SCRIPT})
        for _ in range(6):
            before, _ = next_frame(socket)
        socket.send_json({"type": "load", "script": SCRIPT.replace("0.02", "0.03")})
        after = before
        while after["speed"] == before["speed"]:
            after, _ = next_frame(socket)
        assert after["flow_times"] > before["flow_times"] * 0.9
        socket.send_json({"type": "load", "script": "fluid watr"})
        assert "unknown fluid" in next_text(socket)["message"]
        still, _ = next_frame(socket)
        assert still["speed"] == after["speed"]


def test_other_sites_cannot_open_the_socket(client):
    with pytest.raises(Exception), client.websocket_connect("/ws", headers={"origin": "http://evil.example"}):  # noqa: B017
        pass


def test_saved_experiments_can_be_listed_and_deleted(client, saved):
    (row,) = client.get("/api/experiments").json()
    assert row["fluid"] == "oil"
    assert row["script"] == SCRIPT
    assert row["drag_coefficient"] > 0
    assert client.delete(f"/api/experiments/{saved}").status_code == 204
    assert client.get("/api/experiments").json() == []
    assert client.delete(f"/api/experiments/{saved}").status_code == 404


def test_csv_downloads(client, saved):
    results = client.get("/api/export", params={"format": "csv", "experiment": saved})
    assert "attachment" in results.headers["content-disposition"]
    assert results.content.startswith(b"\xef\xbb\xbfid,name")
    assert "'=oil" in results.text
    for content, start in (("forces", "experiment_id,seconds"), ("field", "experiment_id,x_m")):
        text = client.get("/api/export", params={"format": "csv", "content": content, "experiment": saved}).text
        assert text.lstrip("\ufeff").startswith(start)
        assert len(text.splitlines()) > 3


def test_excel_download(client, saved):
    data = client.get("/api/export", params={"format": "xlsx", "experiment": saved}).content
    book = load_workbook(io.BytesIO(data))
    assert book.sheetnames == ["Results", "Forces", "Flow field"]
    values = {row[0].value: row[1].value for row in book["Results"].iter_rows()}
    assert values["fluid"] == "oil"


def test_sql_download_rebuilds_the_tables(client, saved):
    text = client.get("/api/export", params={"format": "sql"}).text
    database = sqlite3.connect(":memory:")
    database.executescript(text)
    assert database.execute("SELECT name, script FROM experiments").fetchone() == ("=oil, 'thick'", SCRIPT)
    assert database.execute("SELECT COUNT(*) FROM field").fetchone()[0] > 100


def test_exports_of_missing_experiments(client):
    assert client.get("/api/export", params={"format": "csv", "experiment": 99}).status_code == 404
    assert client.get("/api/export", params={"format": "pdf"}).status_code == 422
