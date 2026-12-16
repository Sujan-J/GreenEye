import io
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import cv2
import numpy as np
from fastapi import HTTPException, UploadFile

os.environ["GREENEYE_SKIP_MODEL_LOAD"] = "1"
AI_DIR = Path(__file__).resolve().parents[1]
if str(AI_DIR) not in sys.path:
    sys.path.insert(0, str(AI_DIR))

import api  # noqa: E402


class FakeTensor:
    def __init__(self, data):
        self._data = data

    def cpu(self):
        return self

    def tolist(self):
        return self._data

    def __getitem__(self, idx):
        return self._data[idx]


class FakeBox:
    def __init__(self, coords, conf=0.85, cls_id=0, track_id=None):
        self.xyxy = [FakeTensor(coords)]
        self.conf = [conf]
        self.cls = [cls_id]
        self.id = [track_id] if track_id is not None else None


class FakeResult:
    def __init__(self, boxes, names=None):
        self.boxes = boxes
        self.names = names or {0: "litter"}


class FakeModel:
    def __init__(self, frame_outputs):
        self.frame_outputs = list(frame_outputs)
        self.call_idx = 0

    def __call__(self, *args, **kwargs):
        idx = min(self.call_idx, len(self.frame_outputs) - 1)
        self.call_idx += 1
        return [self.frame_outputs[idx]]


class FakePersonModel:
    def __init__(self, boxes):
        self.boxes = boxes
        self.predictor = None

    def track(self, *args, **kwargs):
        return [FakeResult(self.boxes, names={0: "person"})]

    def __call__(self, *args, **kwargs):
        return [FakeResult(self.boxes, names={0: "person"})]


def write_synthetic_video(path: Path, frames_count: int = 16, width: int = 320, height: int = 240, fps: int = 8):
    fourcc = cv2.VideoWriter_fourcc(*"mp4v")
    writer = cv2.VideoWriter(str(path), fourcc, fps, (width, height))
    assert writer.isOpened(), "Failed to create synthetic test video"
    for i in range(frames_count):
        frame = np.zeros((height, width, 3), dtype=np.uint8)
        frame[:, :] = (40, 100 + (i * 5) % 100, 40)
        writer.write(frame)
    writer.release()


class AiServiceTests(unittest.TestCase):
    def test_sample_frame_indices_scales_with_duration(self):
        short_indices = api.compute_sample_frame_indices(total_frames=25, fps=25.0)
        self.assertEqual(len(short_indices), 12)
        self.assertEqual(short_indices[0], 0)
        self.assertEqual(short_indices[-1], 24)

        longer_indices = api.compute_sample_frame_indices(total_frames=500, fps=25.0, sample_fps=1.5, max_samples=36)
        self.assertEqual(len(longer_indices), 30)
        self.assertEqual(longer_indices[-1], 499)

    def test_spatial_association_and_face_crops(self):
        litter = [{"class": "litter", "confidence": 0.9, "box": {"x1": 100, "y1": 100, "x2": 130, "y2": 130}}]
        close_person = [{"class": "person", "confidence": 0.88, "trackId": 7, "box": {"x1": 90, "y1": 40, "x2": 160, "y2": 200}}]
        far_person = [{"class": "person", "confidence": 0.88, "box": {"x1": 500, "y1": 500, "x2": 560, "y2": 620}}]

        nearby, dist = api.compute_spatial_association(litter, close_person)
        self.assertTrue(nearby)
        self.assertIsNotNone(dist)

        far_nearby, _ = api.compute_spatial_association(litter, far_person)
        self.assertFalse(far_nearby)

        frame = np.full((240, 320, 3), 128, dtype=np.uint8)
        crops = api.extract_face_candidate_crops(frame, close_person)
        self.assertEqual(len(crops), 1)
        self.assertGreater(len(crops[0]), 20)

    def test_verify_api_key(self):
        with patch.object(api, "AI_SERVICE_API_KEY", "top-secret"):
            api.verify_api_key("top-secret")
            with self.assertRaises(HTTPException) as ctx:
                api.verify_api_key("wrong")
            self.assertEqual(ctx.exception.status_code, 401)

    def test_save_upload_with_limit_rejects_oversized_file(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            dest = Path(tmpdir) / "big.jpg"
            upload = UploadFile(filename="big.jpg", file=io.BytesIO(b"x" * 2048))
            with self.assertRaises(api.PayloadTooLargeError):
                api.save_upload_with_limit(upload, dest, max_bytes=1024)
            self.assertFalse(dest.exists())

    def test_video_baseline_event_vs_preexisting_litter(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            vid_path = Path(tmpdir) / "sample.mp4"
            write_synthetic_video(vid_path, frames_count=12, fps=6)

            # Case 1: Clear baseline (first 4 samples empty) followed by persistent litter + tracked person
            clear_then_litter = [FakeResult([]) for _ in range(4)] + [
                FakeResult([FakeBox([100, 110, 140, 150], conf=0.82)]) for _ in range(8)
            ]
            fake_litter_model = FakeModel(clear_then_litter)
            fake_person_model = FakePersonModel([FakeBox([80, 40, 170, 220], conf=0.91, track_id=3)])

            with patch.object(api, "model", fake_litter_model), patch.object(api, "person_model", fake_person_model):
                res = api.analyze_video_file(vid_path, require_baseline=True)

            self.assertTrue(res["eventDetected"])
            self.assertTrue(res["litterDetected"])
            self.assertTrue(res["personDetected"])
            self.assertTrue(res["personNearby"])
            self.assertEqual(res["trackedPersonIds"], [3])
            self.assertEqual(len(res["faceCandidateCropsBase64"]), 1)
            self.assertIsNotNone(res["evidenceImageBase64"])

            # Case 2: Pre-existing stationary litter at same box -> litterDetected=True, eventDetected=False
            always_litter = [FakeResult([FakeBox([100, 110, 140, 150], conf=0.80)]) for _ in range(12)]
            with patch.object(api, "model", FakeModel(always_litter)), patch.object(api, "person_model", None):
                res2 = api.analyze_video_file(vid_path, require_baseline=True)

            self.assertTrue(res2["litterDetected"])
            self.assertFalse(res2["eventDetected"])
            self.assertIn("already visible", res2["eventReason"])

            # Case 3: Litter held/seen in frame 0 then dropped at a new spatial position -> eventDetected=True
            shifted_litter = [FakeResult([FakeBox([20, 20, 60, 60], conf=0.75)]) for _ in range(4)] + [
                FakeResult([FakeBox([180, 160, 220, 200], conf=0.85)]) for _ in range(8)
            ]
            with patch.object(api, "model", FakeModel(shifted_litter)), patch.object(api, "person_model", None):
                res3 = api.analyze_video_file(vid_path, require_baseline=True)

            self.assertTrue(res3["eventDetected"])

            # Case 4: Mid-incident clip with require_baseline=False -> eventDetected=True
            with patch.object(api, "model", FakeModel(always_litter)), patch.object(api, "person_model", None):
                res4 = api.analyze_video_file(vid_path, require_baseline=False)

            self.assertTrue(res4["eventDetected"])


if __name__ == "__main__":
    unittest.main()
