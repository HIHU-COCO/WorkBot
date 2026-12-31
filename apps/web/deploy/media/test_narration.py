import json
import tempfile
import unittest
from email.message import Message
from pathlib import Path
from unittest.mock import patch, MagicMock

from PIL import Image
import narration


class NarrationTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.out = self.root / "movie.tmp"
        self.pattern = str(self.root / "%05d.png")
        self.text = "这是一段测试旁白"
        for i in range(1, 5):
            Image.new("RGB", (32, 32), (i * 45, 70, 100)).save(self.pattern % i)

    def test_video_without_narration_never_contacts_speech_service(self):
        with patch("narration.speech") as tts:
            narration.mux_video(self.pattern, self.out, 4, 4, None)
        tts.assert_not_called()
        self.assertIn(b"avc1", self.out.read_bytes())
        self.assertNotIn(b"mp4a", self.out.read_bytes())

    def test_short_and_long_speech_encoded_without_cutting_the_last_word(self):
        for length in (0.5, 1.3):
            samples = int(narration.RATE * length)
            with patch("narration.speech", return_value=b"test") as tts, \
                    patch("narration.decode", return_value=b"\x34\x12" * samples):
                narration.mux_video(self.pattern, self.out, 4, 4, self.text)
                tts.assert_called_once_with(self.text)
            contents = self.out.read_bytes()
            self.assertIn(b"mp4a", contents)
            self.assertNotIn(self.text.encode(), contents)
            header = contents.index(b"mvhd")
            timebase = int.from_bytes(contents[header+16:header+20], "big")
            duration = int.from_bytes(contents[header+20:header+24], "big") / timebase
            self.assertAlmostEqual(duration, max(1, length), delta=0.05)

    def test_bad_audio_fails_before_encoding(self):
        with patch("narration.speech", return_value=b"bad"):
            with self.assertRaises(narration.subprocess.CalledProcessError):
                narration.mux_video(self.pattern, self.out, 4, 4, self.text)
        self.assertFalse(self.out.exists())

    @patch("narration.http.client.HTTPSConnection")
    def test_uses_fixed_model_and_rejects_redirects_and_invalid_data(self, connect):
        response = MagicMock(status=200, headers=Message())
        response.headers["Content-Type"] = "audio/mpeg"
        response.read.return_value = b"mp3"
        client = connect.return_value
        client.getresponse.return_value.__enter__.return_value = response
        (self.root / "tts").write_text("fixture")
        with patch.dict(narration.os.environ, {"WORKBOT_TTS_ORIGIN": "https://speech.example.invalid",
                                               "CREDENTIALS_DIRECTORY": str(self.root), "WORKBOT_TTS_CA": ""}):
            self.assertEqual(narration.speech(self.text), b"mp3")
            method, path, payload, headers = client.request.call_args.args
            self.assertEqual((method, path), ("POST", "/v1/audio/speech"))
            self.assertEqual(json.loads(payload), {"input": self.text, "voice": "melo-zh",
                             "model": "melo-tts-zh-en", "response_format": "mp3", "speed": 1})
            self.assertEqual(headers["Authorization"], "Bearer fixture")
            for status, mime, data in [(302, "audio/mpeg", b"x"), (200, "text/html", b"x"),
                                       (200, "audio/mpeg", b""), (200, "audio/mpeg", b"x" * (narration.MAX_MP3 + 1))]:
                response.status = status
                response.headers.replace_header("Content-Type", mime)
                response.read.return_value = data
                with self.assertRaises(RuntimeError):
                    narration.speech(self.text)
                client.close.assert_called()

    def test_https_only(self):
        for origin in ["http://speech.example.invalid", "https://speech.example.invalid/e", "https://x@y"]:
            with patch.dict(narration.os.environ, WORKBOT_TTS_ORIGIN=origin):
                with self.assertRaises(ValueError):
                    narration.speech(self.text)
