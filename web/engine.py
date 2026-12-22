from __future__ import annotations

import asyncio
import json
import struct
from dataclasses import dataclass, field

MAGIC = b"FLB1"
LONGEST_HISTORY = 20000
LARGEST_MESSAGE = 64 * 1024 * 1024


class EngineError(Exception):
    pass


@dataclass(frozen=True)
class Frame:
    header: dict
    payload: bytes

    def pack(self) -> bytes:
        text = json.dumps(self.header).encode()
        text += b" " * (-len(text) % 4)
        return struct.pack("<I", len(text)) + text + self.payload


def one_line(script: str) -> str:
    kept = [line.split("#", 1)[0].strip() for line in script.splitlines()]
    return "; ".join(line for line in kept if line)


async def run_once(engine: str, *arguments: str, script: str | None = None, timeout: float = 20) -> dict | str:
    process = await asyncio.create_subprocess_exec(
        engine,
        *arguments,
        stdin=asyncio.subprocess.PIPE,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
    )
    try:
        out, problems = await asyncio.wait_for(process.communicate((script or "").encode()), timeout)
    except TimeoutError:
        process.kill()
        await process.wait()
        raise EngineError("the engine took too long to answer") from None
    if process.returncode != 0:
        raise EngineError(problems.decode(errors="replace").strip().removeprefix("error: ") or "the engine failed")
    text = out.decode()
    return json.loads(text) if text.startswith("{") else text


@dataclass
class LiveEngine:
    engine: str
    threads: int = 0
    process: asyncio.subprocess.Process | None = None
    script: str = ""
    loads: int = 0
    pending: dict[str, str] = field(default_factory=dict)
    latest: Frame | None = None
    history: list[dict[str, float]] = field(default_factory=list)

    async def start(self) -> None:
        options = ["--threads", str(self.threads)] if self.threads else []
        self.process = await asyncio.create_subprocess_exec(
            self.engine,
            "stream",
            *options,
            stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE,
        )

    async def send(self, line: str) -> None:
        if self.process is None or self.process.stdin is None or self.process.returncode is not None:
            raise EngineError("the engine is not running")
        self.process.stdin.write(line.encode() + b"\n")
        await self.process.stdin.drain()

    async def load(self, script: str, restart: bool) -> None:
        self.loads += 1
        self.pending[str(self.loads)] = script
        await self.send(f"{'restart' if restart else 'load'} {self.loads} {one_line(script)}")

    async def read(self) -> Frame:
        if self.process is None or self.process.stdout is None:
            raise EngineError("the engine is not running")
        try:
            start = await self.process.stdout.readexactly(12)
            magic, header_size, payload_size = struct.unpack("<4sII", start)
            if magic != MAGIC or header_size + payload_size > LARGEST_MESSAGE:
                raise EngineError("the engine sent something unexpected")
            header = json.loads(await self.process.stdout.readexactly(header_size))
            payload = await self.process.stdout.readexactly(payload_size)
        except asyncio.IncompleteReadError:
            raise EngineError("the engine stopped") from None
        frame = Frame(header, payload)
        if header.get("type") == "frame":
            self.remember(frame)
        return frame

    def remember(self, frame: Frame) -> None:
        if frame.header["tag"] in self.pending:
            self.script = self.pending[frame.header["tag"]]
            self.pending = {key: it for key, it in self.pending.items() if int(key) > int(frame.header["tag"])}
            self.history.clear()
        self.latest = frame
        if "drag_now" in frame.header:
            if len(self.history) >= LONGEST_HISTORY:
                del self.history[: LONGEST_HISTORY // 2]
            self.history.append(
                {
                    "seconds": frame.header["seconds"],
                    "drag_coefficient": frame.header["drag_now"],
                    "lift_coefficient": frame.header["lift_now"],
                }
            )

    def kill(self) -> None:
        if self.process is not None and self.process.returncode is None:
            self.process.kill()

    async def gone(self) -> None:
        if self.process is not None:
            await self.process.wait()
