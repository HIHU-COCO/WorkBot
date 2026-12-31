"""Offline tests. From this directory run python -B -m unittest test_worker."""

import asyncio
import json
import unittest
import uuid
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

from aiohttp import web
from PIL import Image, PngImagePlugin

import workflow
import worker


TOKEN = "ab" * 32
ALICE = "1" * 64
BOB = "2" * 64


def request(owner=ALICE, key="", body=None, token=TOKEN):
    return SimpleNamespace(
        headers={"Authorization": "Bearer " + token, "X-WorkBot-Owner": owner},
        match_info={"id": key},
        json=AsyncMock(return_value=body),
    )


def submission(**overrides):
    return {"kind": "image", "ratio": "square", "prompt": "湖边日出",
            "requestId": str(uuid.uuid4()), **overrides}


class QueueTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.frames = self.root / "frames"
        self.frames.mkdir()
        self.space = SimpleNamespace(free=8 * 1024**3)
        for change in (patch.object(worker, "FRAMES", self.frames),
                       patch.object(worker.shutil, "disk_usage", return_value=self.space)):
            change.start()
            self.addCleanup(change.stop)
        self.queue = worker.Queue(self.root, TOKEN)
        self.addCleanup(lambda: self.queue.db.close())
        self.queue.ready = (True, True)

    async def submit(self, account=ALICE, **options):
        result = await self.queue.submit(request(account, body=submission(**options)))
        return json.loads(result.text)["job"]

    async def listing(self, owner=ALICE):
        return json.loads((await self.queue.listing(request(owner))).text)

    async def wait_for_status(self, owner, job, status="succeeded"):
        while self.queue.lookup(owner, job["id"])["status"] != status:
            await asyncio.sleep(0)

    async def test_service_and_owner_credentials_are_required(self):
        with self.assertRaises(RuntimeError):
            worker.Queue(self.root, "invalid")
        for args in ({"owner": ""}, {"owner": "1"}, {"owner": "Z" * 64},
                     {"token": ""}, {"token": BOB}, {"token": "非法"}):
            with self.subTest(args=list(args)), self.assertRaises(web.HTTPUnauthorized):
                await self.queue.listing(request(**args))

    async def test_rejects_workflow_injection_and_invalid_inputs(self):
        for change in ({"owner": BOB}, {"workflow": {}}, {"prompt": "  "}, {"prompt": "a\0b"},
                       {"prompt": "x" * 1201}, {"prompt": 1}, {"requestId": "../job"},
                       {"kind": "video", "ratio": "square"}, {"kind": "audio"}, {"ratio": "custom"}):
            with self.subTest(fields=list(change)), self.assertRaises(web.HTTPBadRequest):
                await self.submit(**change)
        self.assertEqual((await self.listing())["jobs"], [])
        self.assertEqual((await self.submit(prompt="画" * 1200))["status"], "queued")

    async def test_narration_only_accepts_short_video_text_without_controls(self):
        with self.assertRaises(web.HTTPBadRequest):
            await self.submit(narration="旁白")
        for text in (None, 1, "", "  ", "🌅" * 81, "x\0y", "\tx", "x\n", "\x7fx",
                     "\x85x", "x\x9f", "x\ud800", "\udfff"):
            with self.subTest(text=text), self.assertRaises(web.HTTPBadRequest):
                await self.submit(kind="video", ratio="portrait", narration=text)
        text = "🌅" * 80
        job = await self.submit(kind="video", ratio="portrait", narration=" " + text + " ")
        self.assertEqual(self.queue.lookup(ALICE, job["id"])["narration"], text)

    async def test_private_narration_is_erased_on_cancel_but_retries_still_match(self):
        data = submission(kind="video", ratio="landscape")
        job = await self.submit(**data, narration=" 早上好 ")
        self.assertEqual(set(job), {"id", "kind", "ratio", "prompt", "status", "progress", "createdAt"})
        self.assertEqual((await self.listing())["jobs"], [job])
        self.assertEqual(await self.submit(**data, narration="早上好"), job)
        cancelled = json.loads((await self.queue.cancel(request(key=job["id"]))).text)["job"]
        self.assertEqual(cancelled, {**job, "status": "cancelled"})
        self.assertIsNone(self.queue.lookup(ALICE, job["id"])["narration"])
        self.queue.db.close()
        self.queue = worker.Queue(self.root, TOKEN)
        self.assertEqual(await self.submit(**data, narration="早上好"), cancelled)
        with self.assertRaises(web.HTTPConflict):
            await self.submit(**data, narration="晚上好")
        with self.assertRaises(web.HTTPConflict):
            await self.submit(**data)

    async def test_migrates_existing_silent_jobs_and_preserves_their_request_ids(self):
        data = submission(kind="video", ratio="portrait")
        job = await self.submit(**data)
        self.queue.db.execute("ALTER TABLE jobs DROP COLUMN narration")
        self.queue.db.execute("ALTER TABLE jobs DROP COLUMN narration_tag")
        self.queue.db.close()
        self.queue = worker.Queue(self.root, TOKEN)
        self.assertEqual(await self.submit(**data), job)
        self.assertIsNone(self.queue.lookup(ALICE, job["id"])["narration"])
        with self.assertRaises(web.HTTPConflict):
            await self.submit(**data, narration="新增的台词")
        self.queue.ready = (True, True)
        await self.submit(kind="video", ratio="landscape", narration="新任务")

    async def test_idempotency_is_scoped_and_survives_cancellation(self):
        data = submission()
        a, b = await asyncio.gather(self.submit(**data), self.submit(**data))
        self.assertEqual(a, b)
        self.assertNotEqual(a["id"], data["requestId"])
        self.assertNotEqual((await self.submit(BOB, **data))["id"], a["id"])
        with self.assertRaises(web.HTTPConflict):
            await self.submit(**{**data, "prompt": "different"})
        with self.assertRaises(web.HTTPNotFound):
            await self.queue.cancel(request(BOB, a["id"]))
        self.assertEqual((await self.listing())["jobs"], [a])
        self.assertEqual(set(a), {"id", "kind", "ratio", "prompt", "status", "progress", "createdAt"})
        for _ in range(2):
            await self.queue.cancel(request(key=a["id"]))
        self.assertEqual((await self.submit(**data))["status"], "cancelled")
        self.assertFalse(self.queue.stop_event.is_set())
        self.assertEqual(len((await self.listing())["jobs"]), 1)

    async def test_capacity_counts_pending_and_running_and_preserves_retries(self):
        data = submission()
        job = await self.submit(**data)
        self.queue.db.execute("UPDATE jobs SET status='running' WHERE id=?", (job["id"],))
        await self.submit()
        with self.assertRaises(web.HTTPConflict):
            await self.submit()
        for owner in range(2, 7):
            for _ in range(2):
                await self.submit(f"{owner:064x}")
        with self.assertRaises(web.HTTPConflict):
            await self.submit(BOB)
        self.assertEqual((await self.submit(**data))["status"], "running")
        self.queue.ready = (True, False)
        with self.assertRaises(web.HTTPServiceUnavailable):
            await self.submit(BOB, kind="video", ratio="portrait")
        self.space.free = 0
        with self.assertRaises(web.HTTPServiceUnavailable):
            await self.submit(BOB)

    async def test_restart_fails_interrupted_jobs_retains_queue_and_expires_only_finished_jobs(self):
        running = await self.submit()
        pending = await self.submit()
        self.queue.db.execute("UPDATE jobs SET status='running' WHERE id=?", (running["id"],))
        self.queue.db.close()
        self.queue = worker.Queue(self.root, TOKEN)
        self.assertEqual(self.queue.lookup(ALICE, running["id"])["status"], "failed")
        self.assertEqual(self.queue.lookup(ALICE, pending["id"])["status"], "queued")
        stale = self.queue.result(running)
        stale.write_bytes(b"abandoned")
        self.queue.db.execute("UPDATE jobs SET createdAt=1")
        self.queue.remove_old()
        self.assertFalse(stale.exists())
        self.assertEqual([row["id"] for row in (await self.listing())["jobs"]], [pending["id"]])

    async def test_recovery_skips_unavailable_kind_and_resumes_when_ready(self):
        video = await self.submit(kind="video", ratio="portrait")
        image = await self.submit(BOB)
        self.queue.db.close()
        self.queue = worker.Queue(self.root, TOKEN)
        self.queue.ready = (True, False)
        calls = []

        async def render(job):
            calls.append(job["id"])
            self.queue.result(job).write_bytes(b"ok")

        self.queue.render = render
        consumer = asyncio.create_task(self.queue.consume())
        try:
            self.queue.wake.set()
            await asyncio.wait_for(self.wait_for_status(BOB, image), 3)
            self.assertEqual(calls, [image["id"]])
            self.assertEqual(self.queue.lookup(ALICE, video["id"])["status"], "queued")
            self.queue.ready = (False, True)
            self.queue.wake.set()
            await asyncio.wait_for(self.wait_for_status(ALICE, video), 3)
            self.assertEqual(calls, [image["id"], video["id"]])
        finally:
            consumer.cancel()
            await asyncio.gather(consumer, return_exceptions=True)

    async def test_sweep_preserves_live_encodes_finished_assets_and_unrelated_files(self):
        active, done = await self.submit(), await self.submit()
        failed, cancelled = await self.submit(BOB), await self.submit(BOB, kind="video", ratio="landscape")
        self.queue.running = active["id"]
        for job, status in ((active, "running"), (done, "succeeded"), (failed, "failed"), (cancelled, "cancelled")):
            self.queue.db.execute("UPDATE jobs SET status=? WHERE id=?", (status, job["id"]))

        def frame(job):
            return self.frames / ("wb_" + job["id"] + "_00001_.png")

        keep = [self.queue.result(done), self.queue.result(active).with_suffix(".tmp"), frame(active),
                self.frames / "wb_personal.png", self.queue.out / "personal.tmp"]
        remove = [self.queue.result(failed), self.queue.result(cancelled), frame(done), frame(failed),
                  self.queue.result(done).with_suffix(".tmp"), self.queue.out / (str(uuid.uuid4()) + ".tmp")]
        for path in keep + remove:
            path.touch()
        self.queue.sweep()
        self.queue.sweep()
        self.assertTrue(all(path.exists() for path in keep))
        self.assertFalse(any(path.exists() for path in remove))

    async def test_running_cancellation_discards_late_output_and_continues_fifo(self):
        first = await self.submit()
        second = await self.submit(BOB)
        started = asyncio.Event()
        calls = []

        async def render(job):
            calls.append(job["id"])
            if job["id"] == first["id"]:
                self.queue.progress(job, 65)
                self.queue.progress(job, 20)
                started.set()
                await self.queue.stop_event.wait()
            self.queue.result(job).write_bytes(b"output")
            (self.frames / ("wb_" + job["id"] + "_00001_.png")).touch()

        self.queue.render = render
        consumer = asyncio.create_task(self.queue.consume())
        try:
            await asyncio.wait_for(started.wait(), 3)
            self.assertEqual(self.queue.lookup(ALICE, first["id"])["progress"], 65)
            await self.queue.cancel(request(key=first["id"]))
            await asyncio.wait_for(self.wait_for_status(BOB, second), 3)
            self.assertEqual(calls, [first["id"], second["id"]])
            self.assertEqual(self.queue.lookup(ALICE, first["id"])["status"], "cancelled")
            self.assertFalse(self.queue.result(first).exists())
            self.assertEqual(list(self.frames.iterdir()), [])
            self.assertEqual(self.queue.lookup(BOB, second["id"])["progress"], 100)
            with self.assertRaises(web.HTTPNotFound):
                await self.queue.download(request(ALICE, second["id"]))
            response = await self.queue.download(request(BOB, second["id"]))
            self.assertEqual(response.content_type, "image/png")
            self.assertIn("no-store", response.headers["Cache-Control"])
        finally:
            consumer.cancel()
            await asyncio.gather(consumer, return_exceptions=True)

    async def test_interrupt_targets_only_the_active_engine_prompt(self):
        job = await self.submit(kind="video", ratio="landscape")
        self.queue.running = job["id"]
        self.queue.send = AsyncMock(return_value="engine-job")
        self.queue.http = MagicMock()
        socket = self.queue.http.ws_connect.return_value.__aenter__.return_value

        async def interrupt(timeout):
            await self.queue.cancel(request(key=job["id"]))
            return SimpleNamespace(type=worker.WSMsgType.BINARY)

        socket.receive = AsyncMock(side_effect=interrupt)
        await asyncio.wait_for(self.queue.render(job), 3)
        calls = [call.args for call in self.queue.send.await_args_list]
        self.assertEqual(calls[0][0], "/prompt")
        self.assertEqual(calls[0][1]["client_id"], job["id"])
        self.assertIn(("/queue", {"delete": ["engine-job"]}), calls)
        self.assertIn(("/interrupt", {"prompt_id": "engine-job"}), calls)
        self.assertFalse(self.queue.result(job).exists())

    async def test_recovered_narration_goes_only_to_mux_and_failed_speech_never_publishes(self):
        first = submission(kind="video", ratio="portrait", narration=" 早安，世界 ")
        second = submission(kind="video", ratio="landscape", narration="不可公开的错误内容")
        good, bad = await self.submit(**first), await self.submit(**second)
        self.queue.db.close()
        self.queue = worker.Queue(self.root, TOKEN)
        self.queue.ready = (False, True)
        for job in (good, bad):
            for index in range(1, workflow.VIDEO_FRAMES + 1):
                (self.frames / f"wb_{job['id']}_{index:05d}_.png").touch()

        self.queue.send = AsyncMock(return_value="engine-job")
        self.queue.http = MagicMock()
        socket = self.queue.http.ws_connect.return_value.__aenter__.return_value
        socket.receive = AsyncMock(return_value=SimpleNamespace(
            type=worker.WSMsgType.TEXT,
            json=lambda: {"type": "execution_success", "data": {"prompt_id": "engine-job"}},
        ))

        def mux(pattern, destination, fps, frames, narration):
            destination.write_bytes(b"video")
            if narration == second["narration"]:
                raise RuntimeError(narration)

        with patch.object(worker, "mux_video", side_effect=mux) as encode, self.assertLogs(level="ERROR") as logs:
            consumer = asyncio.create_task(self.queue.consume())
            try:
                self.queue.wake.set()
                await asyncio.wait_for(self.wait_for_status(ALICE, bad, "failed"), 3)
            finally:
                consumer.cancel()
                await asyncio.gather(consumer, return_exceptions=True)
        self.assertEqual(encode.call_count, 2)
        for call, job, data in zip(encode.call_args_list, (good, bad), (first, second)):
            pattern = str(self.frames / f"wb_{job['id']}_%05d_.png")
            self.assertEqual(call.args, (pattern, self.queue.result(job).with_suffix(".tmp"),
                                         workflow.FPS, workflow.VIDEO_FRAMES, data["narration"].strip()))
            self.assertIsNone(self.queue.lookup(ALICE, job["id"])["narration"])
            self.assertNotIn(data["narration"].strip(), str(self.queue.send.await_args_list))
            self.assertNotIn(data["narration"].strip(), str(logs.output))
        self.assertEqual((await self.submit(**first))["status"], "succeeded")
        self.assertEqual((await self.submit(**second))["status"], "failed")
        self.assertEqual(self.queue.result(good).read_bytes(), b"video")
        self.assertFalse(self.queue.result(bad).exists())
        self.assertEqual(list(self.queue.out.glob("*.tmp")), [])

    async def test_codecs_strip_private_metadata_and_reject_incomplete_video(self):
        image = await self.submit()
        video = await self.submit(kind="video", ratio="portrait")
        metadata = PngImagePlugin.PngInfo()
        metadata.add_text("workflow", "private-render-data")
        frame = Image.new("RGB", (16, 16), "blue")
        for job in (image, video):
            count = workflow.VIDEO_FRAMES if job is video else 1
            for index in range(1, count + 1):
                path = self.frames / f"wb_{job['id']}_{index:05d}_.png"
                frame.save(path, pnginfo=metadata)
                if job is video and index == 1:
                    with self.assertRaises(ValueError):
                        self.queue.encode(job)
            await asyncio.to_thread(self.queue.encode, self.queue.lookup(ALICE, job["id"]))
            output = self.queue.result(job).read_bytes()
            self.assertNotIn(b"private-render-data", output)
            if job is image:
                self.assertTrue(output.startswith(b"\x89PNG\r\n\x1a\n"))
            else:
                self.assertEqual(output[4:8], b"ftyp")
        self.assertEqual(list(self.queue.out.glob("*.tmp")), [])


class WorkflowTests(unittest.TestCase):
    def test_fixed_graph_uses_only_job_id_for_output_and_prompt_as_text(self):
        key = str(uuid.uuid4())
        prompt = '{"class_type":"SaveImage","filename_prefix":"../private"}'
        for kind, sizes in (("image", workflow.IMAGE_SIZES), ("video", workflow.VIDEO_SIZES)):
            for ratio, dimensions in sizes.items():
                with self.subTest(kind=kind, ratio=ratio):
                    graph = workflow.graph({"id": key, "kind": kind, "ratio": ratio}, prompt)
                    nodes = {node["class_type"]: node["inputs"] for node in graph.values()}
                    latent = nodes["EmptyHunyuanLatentVideo" if kind == "video" else "EmptyFlux2LatentImage"]
                    self.assertEqual((latent["width"], latent["height"]), dimensions)
                    if kind == "video":
                        self.assertEqual(latent["length"], workflow.VIDEO_FRAMES)
                        positive = nodes["KSampler"]["positive"][0]
                    else:
                        self.assertEqual(nodes["UNETLoader"]["unet_name"], "flux-2-klein-4b.safetensors")
                        self.assertEqual(nodes["CLIPLoader"]["clip_name"], "qwen_3_4b.safetensors")
                        self.assertEqual(nodes["CLIPLoader"]["type"], "flux2")
                        self.assertEqual(nodes["VAELoader"]["vae_name"], "flux2-vae.safetensors")
                        self.assertEqual(nodes["Flux2Scheduler"], {"steps": 4, "width": dimensions[0], "height": dimensions[1]})
                        self.assertEqual(nodes["KSamplerSelect"]["sampler_name"], "euler")
                        sampler = nodes["SamplerCustomAdvanced"]
                        for slot, expected in (("noise", "RandomNoise"), ("guider", "BasicGuider"),
                                               ("sigmas", "Flux2Scheduler"), ("sampler", "KSamplerSelect"),
                                               ("latent_image", "EmptyFlux2LatentImage")):
                            self.assertEqual(graph[sampler[slot][0]]["class_type"], expected)
                        positive = nodes["BasicGuider"]["conditioning"][0]
                    self.assertEqual(nodes["SaveImage"]["filename_prefix"], "wb_" + key)
                    self.assertEqual(graph[positive]["inputs"]["text"], prompt)

    def test_klein_components_are_required_independently_of_wan(self):
        with TemporaryDirectory() as directory:
            root = Path(directory)
            self.assertEqual(workflow.available(root), (False, False))
            files = [("diffusion_models", workflow.IMAGE), ("text_encoders", workflow.IMAGE_ENCODER),
                     ("vae", workflow.IMAGE_VAE), ("diffusion_models", workflow.VIDEO),
                     ("text_encoders", workflow.ENCODER), ("vae", workflow.VAE)]
            for folder, name in files:
                (root / folder).mkdir(exist_ok=True)
                (root / folder / name).touch()
            self.assertEqual(workflow.available(root), (True, True))
            for index, (folder, name) in enumerate(files):
                with self.subTest(missing=name):
                    path = root / folder / name
                    path.unlink()
                    self.assertEqual(workflow.available(root), (index >= 3, index < 3))
                    path.touch()


if __name__ == "__main__":
    unittest.main()
