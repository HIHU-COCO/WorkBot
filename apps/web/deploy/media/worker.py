"""Single-consumer render queue for a private, dedicated ComfyUI instance."""
import asyncio
import contextlib
import hmac
import json
import logging
import os
import re
import shutil
import sqlite3
import time
import uuid
from pathlib import Path

from aiohttp import ClientSession, ClientTimeout, web, WSMsgType
from PIL import Image

from narration import mux_video
from workflow import FPS, VIDEO_FRAMES, IMAGE_SIZES, VIDEO_SIZES, available, graph
from translate import for_image

PREFIX = "/api/workbot/media/jobs"
ENGINE = "http://127.0.0.1:14322"
MODELS = Path("/opt/workbot-media/models")
HOME = Path("/var/lib/workbot-jobs")
FRAMES = Path("/var/lib/workbot-media/frames")
MAX_SIZE = 24 * 1024 * 1024
ID = re.compile(r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}")
HEX = re.compile(r"[a-f0-9]{64}")


def now():
    return int(time.time() * 1000)


def job_info(row):
    return {k: row[k] for k in ("id", "prompt", "kind", "ratio", "createdAt", "status", "progress")}


def validate(data):
    if not isinstance(data, dict) or set(data) - {"narration"} != {"kind", "ratio", "prompt", "requestId"}:
        raise web.HTTPBadRequest()
    if not all(isinstance(v, str) for v in data.values()):
        raise web.HTTPBadRequest()
    kind = data["kind"]
    sizes = IMAGE_SIZES if kind == "image" else VIDEO_SIZES
    prompt = data["prompt"].strip()
    if (kind not in ("image", "video") or data["ratio"] not in sizes or not ID.fullmatch(data["requestId"])
            or not 0 < len(prompt) <= 1200 or re.search(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\ud800-\udfff]", prompt)):
        raise web.HTTPBadRequest()
    narration = data.get("narration")
    if narration is not None:
        if kind != "video" or re.search(r"[\x00-\x1f\x7f-\x9f\ud800-\udfff]", narration):
            raise web.HTTPBadRequest()
        narration = narration.strip()
        if not 0 < len(narration) <= 80:
            raise web.HTTPBadRequest()
    return kind, data["ratio"], prompt, data["requestId"], narration


class Queue:
    def __init__(self, root, token):
        if not HEX.fullmatch(token):
            raise RuntimeError("Missing media credential")
        self.secret = "Bearer " + token
        self.out = root / "finished"
        self.out.mkdir(mode=0o700, exist_ok=True)
        self.db = sqlite3.connect(root / "jobs.sqlite", isolation_level=None)
        self.db.row_factory = sqlite3.Row
        self.db.executescript("""
            PRAGMA secure_delete=ON;
            CREATE TABLE IF NOT EXISTS jobs(
                id TEXT PRIMARY KEY, owner TEXT NOT NULL, nonce TEXT NOT NULL,
                kind TEXT NOT NULL, ratio TEXT NOT NULL, prompt TEXT NOT NULL,
                status TEXT NOT NULL, progress INTEGER DEFAULT 0, createdAt INTEGER NOT NULL,
                narration TEXT, narration_tag BLOB,
                UNIQUE(owner, nonce)
            );
            CREATE INDEX IF NOT EXISTS by_owner ON jobs(owner,createdAt);
            CREATE INDEX IF NOT EXISTS by_status ON jobs(status,createdAt);
        """)
        columns = {row["name"] for row in self.db.execute("PRAGMA table_info(jobs)")}
        if "narration" not in columns:
            self.db.execute("ALTER TABLE jobs ADD COLUMN narration TEXT")
        if "narration_tag" not in columns:
            self.db.execute("ALTER TABLE jobs ADD COLUMN narration_tag BLOB")
        self.db.execute("UPDATE jobs SET status='failed', narration=NULL WHERE status='running'")
        self.ready = (False, False)
        self.wake = asyncio.Event()
        self.running = None
        self.stop_event = asyncio.Event()

    def owner(self, req):
        header = req.headers.get("Authorization", "")
        owner = req.headers.get("X-WorkBot-Owner", "")
        if (not header.isascii() or not hmac.compare_digest(header, self.secret)
                or not HEX.fullmatch(owner)):
            raise web.HTTPUnauthorized()
        return owner

    def lookup(self, owner, key):
        row = self.db.execute("SELECT * FROM jobs WHERE owner=? AND id=?", (owner, key)).fetchone()
        if not row:
            raise web.HTTPNotFound()
        return row

    def result(self, row):
        return self.out / (row["id"] + (".png" if row["kind"] == "image" else ".mp4"))

    async def listing(self, req):
        rows = self.db.execute("SELECT * FROM jobs WHERE owner=? "
                               "ORDER BY status IN ('running','queued') DESC, createdAt DESC, rowid DESC LIMIT 12",
                               (self.owner(req),))
        return web.json_response({"images": self.ready[0], "videos": self.ready[1],
                                  "jobs": [job_info(row) for row in rows]})

    async def submit(self, req):
        owner = self.owner(req)
        try:
            kind, ratio, prompt, nonce, narration = validate(await req.json())
        except (ValueError, UnicodeError, RecursionError):
            raise web.HTTPBadRequest() from None
        # Only queued jobs need the text. Retain a scoped tag to check later retries.
        tag = None
        if narration is not None:
            message = f"narration-v1:{owner}:{nonce}:{narration}".encode()
            tag = hmac.digest(self.secret.encode("ascii"), message, "sha256")
        prev = self.db.execute("SELECT * FROM jobs WHERE owner=? AND nonce=?", (owner, nonce)).fetchone()
        if prev:
            if (prev["kind"], prev["ratio"], prev["prompt"], prev["narration_tag"]) != (kind, ratio, prompt, tag):
                raise web.HTTPConflict()
            return web.json_response({"job": job_info(prev)})
        if not self.ready[int(kind == "video")] or shutil.disk_usage(self.out).free < 4 * 1024**3:
            raise web.HTTPServiceUnavailable()
        active = self.db.execute("SELECT owner FROM jobs WHERE status IN ('queued','running')").fetchall()
        if len(active) >= 12 or sum(r["owner"] == owner for r in active) >= 2:
            raise web.HTTPConflict()
        key = str(uuid.uuid4())
        self.db.execute("""INSERT INTO jobs(id,owner,nonce,kind,ratio,prompt,status,createdAt,narration,narration_tag)
                           VALUES(?,?,?,?,?,?,'queued',?,?,?)""",
                        (key, owner, nonce, kind, ratio, prompt, now(), narration, tag))
        self.wake.set()
        return web.json_response({"job": job_info(self.lookup(owner, key))})

    async def cancel(self, req):
        owner, key = self.owner(req), req.match_info["id"]
        row = self.lookup(owner, key)
        if row["status"] in ("queued", "running"):
            self.db.execute("UPDATE jobs SET status='cancelled',narration=NULL WHERE id=?", (key,))
            if self.running == key:
                self.stop_event.set()
        return web.json_response({"job": job_info(self.lookup(owner, key))})

    async def download(self, req):
        row = self.lookup(self.owner(req), req.match_info["id"])
        path = self.result(row)
        if row["status"] != "succeeded" or not path.is_file() or path.stat().st_size > MAX_SIZE:
            raise web.HTTPNotFound()
        return web.FileResponse(path, headers={"Content-Type": "image/png" if row["kind"] == "image" else "video/mp4",
                                              "Cache-Control": "private, no-store"})

    def progress(self, job, value):
        self.db.execute("UPDATE jobs SET progress=max(progress,?) WHERE id=? AND status='running'",
                        (value, job["id"]))

    def remove_old(self):
        cutoff = now() - 7 * 86400000
        for row in self.db.execute("SELECT * FROM jobs WHERE createdAt<? AND status NOT IN ('queued','running')",
                                   (cutoff,)).fetchall():
            self.result(row).unlink(missing_ok=True)
            self.db.execute("DELETE FROM jobs WHERE id=?", (row["id"],))

    def sweep(self):
        # A crash can leave frames, partial encodes or results which never reached "succeeded".
        for directory, pattern in [(FRAMES, "wb_*.png"), (self.out, "*")]:
            for path in directory.glob(pattern):
                match = re.fullmatch(r"wb_([0-9a-f-]{36})_[0-9]+_\.png", path.name) if directory == FRAMES else None
                key = match[1] if match else path.stem
                if key == self.running or not ID.fullmatch(key) or not path.is_file():
                    continue
                row = self.db.execute("SELECT status FROM jobs WHERE id=?", (key,)).fetchone()
                if match or path.suffix == ".tmp" or (
                    path.suffix in (".png", ".mp4") and row and row["status"] in ("cancelled", "failed")
                ):
                    path.unlink(missing_ok=True)

    async def monitor(self):
        cleanup_at = 0
        while True:
            try:
                async with self.http.get(ENGINE + "/system_stats") as res:
                    self.ready = available(MODELS) if res.status == 200 else (False, False)
            except Exception:
                self.ready = (False, False)
            if time.monotonic() >= cleanup_at:
                try:
                    self.remove_old()
                    self.sweep()
                except OSError as exc:
                    logging.error("Media cleanup failed: %s", type(exc).__name__)
                cleanup_at = time.monotonic() + 300
            if any(self.ready):
                self.wake.set()
            await asyncio.sleep(8)

    async def consume(self):
        while True:
            await self.wake.wait()
            self.wake.clear()
            if not any(self.ready):
                continue
            job = self.db.execute(
                "SELECT * FROM jobs WHERE status='queued' AND ((kind='image' AND ?) OR (kind='video' AND ?)) "
                "ORDER BY createdAt, rowid LIMIT 1", self.ready,
            ).fetchone()
            if not job:
                continue
            key = job["id"]
            self.running = key
            self.stop_event.clear()
            self.db.execute("UPDATE jobs SET status='running',progress=1,narration=NULL WHERE id=?", (key,))
            try:
                await asyncio.wait_for(self.render(job), 1800)
                if self.stop_event.is_set():
                    self.result(job).unlink(missing_ok=True)
                else:
                    self.db.execute("UPDATE jobs SET status='succeeded',progress=100 WHERE id=?", (key,))
            except (Exception, asyncio.CancelledError) as err:
                self.db.execute("UPDATE jobs SET status='failed' WHERE id=? AND status='running'", (key,))
                self.result(job).unlink(missing_ok=True)
                if isinstance(err, asyncio.CancelledError):
                    raise
                logging.error("Render failed (%s, %s)", job["kind"], type(err).__name__)
            finally:
                self.running = None
                self.wake.set()
                for frame in FRAMES.glob("wb_" + key + "_*.png"):
                    frame.unlink(missing_ok=True)

    async def send(self, path, body):
        async with self.http.post(ENGINE + path, json=body) as res:
            res.raise_for_status()
            if path == "/prompt":
                return (await res.json())["prompt_id"]

    async def render(self, job):
        prompt = job["prompt"]
        if job["kind"] == "image":
            prompt = await asyncio.to_thread(for_image, prompt, MODELS / "translate")
        if self.stop_event.is_set():
            return
        self.progress(job, 4)
        key = job["id"]
        async with self.http.ws_connect(ENGINE + "/ws?clientId=" + key) as ws:
            pid = await self.send("/prompt", {"prompt": graph(job_info(job), prompt), "client_id": key})
            completed = False
            try:
                while not self.stop_event.is_set():
                    try:
                        event = await ws.receive(timeout=1)
                    except asyncio.TimeoutError:
                        continue
                    if event.type == WSMsgType.BINARY:
                        continue
                    if event.type != WSMsgType.TEXT:
                        raise ConnectionError()
                    payload = event.json()
                    data = payload["data"]
                    if not isinstance(data, dict) or data.get("prompt_id") != pid:
                        continue
                    name = payload["type"]
                    if name == "progress" and data.get("max"):
                        self.progress(job, min(90, 10 + int(80 * data["value"] / data["max"])))
                    if name in ("execution_error", "execution_interrupted"):
                        code = re.sub(r"[^A-Za-z0-9_.]", "", str(data.get("exception_type", "")))[:75]
                        logging.warning("Comfy node %s failed: %s", data.get("node_id"), code)
                        raise RuntimeError("inference failed")
                    if name == "execution_success" or (name == "executing" and data.get("node") is None):
                        completed = True
                        break
            finally:
                if not completed:
                    for path, body in [("/queue", {"delete": [pid]}), ("/interrupt", {"prompt_id": pid})]:
                        with contextlib.suppress(Exception):
                            await self.send(path, body)
                # This instance serves only this queue. Drop the workflow, even on errors.
                with contextlib.suppress(Exception):
                    await self.send("/history", {"delete": [pid]})
        if self.stop_event.is_set():
            return
        self.progress(job, 94)
        await asyncio.to_thread(self.encode, job)

    def encode(self, job):
        frames = sorted(FRAMES.glob("wb_" + job["id"] + "_*.png"))
        video = job["kind"] == "video"
        if len(frames) != (VIDEO_FRAMES if video else 1):
            raise ValueError("render did not produce the expected frames")
        dest = self.result(job)
        temp = dest.with_suffix(".tmp")
        try:
            if video:
                pattern = str(FRAMES / ("wb_" + job["id"] + "_%05d_.png"))
                mux_video(pattern, temp, FPS, VIDEO_FRAMES, job["narration"])
            else:
                with Image.open(frames[0]) as im:
                    pixels = im.convert("RGB")
                    pixels.info.clear()
                    pixels.save(temp, "PNG")
            if not 0 < temp.stat().st_size <= MAX_SIZE:
                raise ValueError("invalid output size")
            temp.replace(dest)
        finally:
            temp.unlink(missing_ok=True)

    async def lifecycle(self, _app):
        async with ClientSession(timeout=ClientTimeout(total=12)) as self.http:
            tasks = [asyncio.create_task(self.monitor()), asyncio.create_task(self.consume())]
            try:
                yield
            finally:
                for task in tasks:
                    task.cancel()
                await asyncio.gather(*tasks, return_exceptions=True)
                self.db.close()


def application(queue):
    app = web.Application(client_max_size=16 * 1024)
    app.router.add_get(PREFIX, queue.listing)
    app.router.add_post(PREFIX, queue.submit)
    app.router.add_post(PREFIX + "/{id}/cancel", queue.cancel)
    app.router.add_get(PREFIX + "/{id}/file", queue.download)
    app.cleanup_ctx.append(queue.lifecycle)
    return app


if __name__ == "__main__":
    web.run_app(application(Queue(HOME, os.environ["WORKBOT_MEDIA_TOKEN"])),
                host="127.0.0.1", port=14321, access_log=None)
