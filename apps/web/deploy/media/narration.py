"""Encode a silent video or a narrated video using the deployment's fixed speech endpoint."""
import http.client
import json
import os
import ssl
import subprocess
from pathlib import Path
from urllib.parse import urlsplit

from imageio_ffmpeg import get_ffmpeg_exe

RATE = 24000
MAX_MP3 = 2 * 1024 * 1024
MAX_SECONDS = 30


def speech(text: str) -> bytes:
    # No URL, credentials, voice or model overrides from chat or the render workflow.
    url = urlsplit(os.environ["WORKBOT_TTS_ORIGIN"])
    if (url.scheme != "https" or not url.hostname or url.username is not None
            or url.path not in ("", "/") or url.query or url.fragment):
        raise ValueError("invalid speech origin")
    directory = Path(os.environ["CREDENTIALS_DIRECTORY"])
    key = (directory / "tts").read_text().strip()
    if not key:
        raise RuntimeError("missing speech credential")
    ctx = ssl.create_default_context(cafile=os.environ.get("WORKBOT_TTS_CA"))
    client = http.client.HTTPSConnection(url.hostname, url.port, timeout=45, context=ctx)
    try:
        body = json.dumps({"model": "melo-tts-zh-en", "voice": "melo-zh", "input": text,
                           "response_format": "mp3", "speed": 1}).encode()
        client.request("POST", "/v1/audio/speech", body, {
            "Content-Type": "application/json", "Authorization": "Bearer " + key,
        })
        with client.getresponse() as res:
            if res.status != 200 or res.headers.get_content_type() != "audio/mpeg":
                raise RuntimeError("speech synthesis failed")
            data = res.read(MAX_MP3 + 1)
            if not 0 < len(data) <= MAX_MP3:
                raise RuntimeError("invalid speech size")
            return data
    finally:
        client.close()


def decode(mp3: bytes) -> bytes:
    # Only decode the expected audio format. Keep audio off disk and cap decoded length.
    result = subprocess.run([
        get_ffmpeg_exe(), "-nostdin", "-v", "error", "-xerror", "-protocol_whitelist", "pipe",
        "-f", "mp3", "-i", "pipe:0", "-t", str(MAX_SECONDS + 1), "-ac", "1",
        "-ar", str(RATE), "-f", "s16le", "pipe:1",
    ], input=mp3, capture_output=True, check=True, timeout=15)
    pcm = result.stdout
    if not 0 < len(pcm) <= 2 * RATE * MAX_SECONDS or not any(pcm):
        raise ValueError("invalid speech samples")
    return pcm


def mux_video(pattern: str, destination: Path, fps: int, frames: int, narration: str | None):
    pcm = decode(speech(narration)) if narration else None
    # Keep every frame and the entire sentence. Stretch the shot for a longer line,
    # or pad shorter speech with silence. No looping and no cut-off last syllable.
    audio = ["-an"]
    rate = str(fps)
    if pcm is not None:
        samples = len(pcm) // 2
        duration = max(samples / RATE, frames / fps)
        if samples * fps > frames * RATE:
            rate = f"{frames * RATE}/{samples}"
        audio = [
            "-f", "s16le", "-ar", str(RATE), "-ac", "1", "-i", "pipe:0",
            "-map", "0:v:0", "-map", "1:a:0", "-c:a", "aac", "-b:a", "96k",
            "-af", f"apad,atrim=duration={duration:.6f}",
        ]
    subprocess.run([
        get_ffmpeg_exe(), "-nostdin", "-v", "error", "-y", "-framerate", rate,
        "-start_number", "1", "-i", pattern, *audio, "-map_metadata", "-1",
        "-c:v", "libx264", "-threads", "4", "-crf", "19", "-pix_fmt", "yuv420p",
        "-movflags", "+faststart", "-f", "mp4", str(destination),
    ], input=pcm, capture_output=True, check=True, timeout=100)
