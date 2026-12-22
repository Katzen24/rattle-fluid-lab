from __future__ import annotations

import asyncio
import contextlib
import re
from pathlib import Path
from typing import Literal

from fastapi import FastAPI, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse, PlainTextResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from web.config import Settings, load_settings
from web.engine import EngineError, LiveEngine, run_once
from web.export import MEDIA, export
from web.store import Store

STATIC = Path(__file__).resolve().parent / "static"
LONGEST_SCRIPT = 100_000


class ScriptBody(BaseModel):
    script: str = Field(max_length=LONGEST_SCRIPT)


def slug(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")[:60] or "experiment"


class Session:
    def __init__(self, socket: WebSocket, live: LiveEngine, store: Store) -> None:
        self.socket = socket
        self.live = live
        self.store = store
        self.fresh = asyncio.Event()
        self.sending = asyncio.Lock()

    async def say(self, message: dict) -> None:
        async with self.sending:
            await self.socket.send_json(message)

    async def collect(self) -> None:
        while True:
            frame = await self.live.read()
            if frame.header.get("type") == "error":
                await self.say(frame.header)
            else:
                self.fresh.set()

    async def forward(self) -> None:
        while True:
            await self.fresh.wait()
            self.fresh.clear()
            frame = self.live.latest
            if frame is not None:
                async with self.sending:
                    await self.socket.send_bytes(frame.pack())

    async def listen(self) -> None:
        while True:
            message = await self.socket.receive_json()
            kind = message.get("type")
            if kind in ("load", "restart"):
                script = str(message.get("script", ""))[:LONGEST_SCRIPT]
                await self.live.load(script, restart=kind == "restart")
            elif kind in ("pause", "resume"):
                await self.live.send(kind)
            elif kind == "save":
                await self.save(str(message.get("name", "")).strip()[:120])

    async def save(self, name: str) -> None:
        frame = self.live.latest
        if frame is None:
            await self.say({"type": "error", "message": "there is nothing to save yet"})
            return
        script, history = self.live.script, list(self.live.history)
        title = name or f"{frame.header['fluid']} at {frame.header['speed']:g} m/s"
        identity = await asyncio.to_thread(self.store.save, title, script, frame, history)
        await self.say({"type": "saved", "id": identity, "name": title})


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or load_settings()
    store = Store(settings.database)
    app = FastAPI(title="Rattle Fluid Lab")
    sessions: set[Session] = set()

    @app.middleware("http")
    async def no_stale_pages(request, call_next):
        response = await call_next(request)
        response.headers["Cache-Control"] = "no-cache"
        return response

    @app.exception_handler(EngineError)
    async def engine_failed(request, error: EngineError):
        return Response(content=str(error), status_code=422, media_type="text/plain")

    @app.get("/")
    def index() -> FileResponse:
        return FileResponse(STATIC / "index.html")

    @app.get("/api/health")
    async def health() -> dict:
        await run_once(settings.engine, "catalog")
        return {"status": "ok"}

    @app.get("/api/catalog")
    async def catalog() -> dict:
        return await run_once(settings.engine, "catalog")

    @app.get("/api/spec", response_class=PlainTextResponse)
    async def spec() -> str:
        return await run_once(settings.engine, "spec")

    @app.post("/api/check")
    async def check(body: ScriptBody) -> dict:
        return await run_once(settings.engine, "check", "-", script=body.script)

    @app.get("/api/experiments")
    def experiments() -> list[dict]:
        return store.experiments()

    @app.delete("/api/experiments/{identity}", status_code=204)
    def delete(identity: int) -> None:
        if not store.delete(identity):
            raise HTTPException(404, "no such experiment")

    @app.get("/api/export")
    def export_data(
        format: Literal["csv", "xlsx", "sql"],
        content: Literal["results", "forces", "field"] = "results",
        experiment: int | None = None,
    ) -> Response:
        name = "all-experiments"
        if experiment is not None:
            found = [it for it in store.experiments() if it["id"] == experiment]
            if not found:
                raise HTTPException(404, "no such experiment")
            name = f"{experiment}-{slug(found[0]['name'])}"
        if format == "csv":
            name += f"-{content}"
        data = export(store, format, content, experiment)
        headers = {"Content-Disposition": f'attachment; filename="{name}.{format}"'}
        return Response(data, media_type=MEDIA[format], headers=headers)

    @app.websocket("/ws")
    async def live(socket: WebSocket) -> None:
        origin = socket.headers.get("origin")
        if origin and origin.split("://", 1)[-1] != socket.headers.get("host"):
            await socket.close(code=1008)
            return
        await socket.accept()
        if len(sessions) >= settings.max_sessions:
            await socket.send_json({"type": "error", "message": "too many open pages; close one and reload"})
            await socket.close()
            return
        session = Session(socket, LiveEngine(settings.engine, settings.threads), store)
        sessions.add(session)
        tasks: list[asyncio.Task] = []
        try:
            await session.live.start()
            tasks = [asyncio.create_task(it()) for it in (session.collect, session.forward, session.listen)]
            done, _ = await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
            for task in done:
                task.result()
        except WebSocketDisconnect:
            pass
        except (EngineError, OSError) as error:
            with contextlib.suppress(Exception):
                await session.say({"type": "error", "message": f"{error}"})
        finally:
            sessions.discard(session)
            session.live.kill()
            for task in tasks:
                task.cancel()
            await asyncio.wait([*tasks, asyncio.create_task(session.live.gone())])

    app.mount("/static", StaticFiles(directory=STATIC), name="static")
    return app
