from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import base64
import os
import shutil
import threading
import time
import uuid

import cv2
from fastapi import Depends, FastAPI, File, Header, HTTPException, Query, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from ultralytics import YOLO

BASE_DIR = Path(__file__).resolve().parent
MODEL_PATH = BASE_DIR / "models" / "greeneye_litter.pt"
PERSON_MODEL_PATH = BASE_DIR / "yolo26n.pt"

MAX_IMAGE_BYTES = int(os.getenv("MAX_IMAGE_BYTES", str(15 * 1024 * 1024)))
MAX_VIDEO_BYTES = int(os.getenv("MAX_VIDEO_BYTES", str(100 * 1024 * 1024)))
AI_SERVICE_API_KEY = os.getenv("AI_SERVICE_API_KEY", "").strip()
VIDEO_SAMPLE_FPS = float(os.getenv("VIDEO_SAMPLE_FPS", "1.5"))
VIDEO_MAX_SAMPLES = int(os.getenv("VIDEO_MAX_SAMPLES", "36"))
JOB_TTL_SECONDS = int(os.getenv("AI_JOB_TTL_SECONDS", "1800"))

ALLOWED_IMAGE_EXTENSIONS = {".jpg", ".jpeg", ".png", ".webp", ".bmp"}
ALLOWED_VIDEO_EXTENSIONS = {".mp4", ".mov", ".avi", ".mkv", ".webm"}

app = FastAPI(
    title="GreenEye AI Service",
    description="YOLO26 litter detection and temporal person-association service",
    version="2.0"
)

cors_origins = [
    origin.strip()
    for origin in os.getenv("CORS_ORIGINS", "").split(",")
    if origin.strip()
]
if cors_origins:
    app.add_middleware(
        CORSMiddleware,
        allow_origins=cors_origins,
        allow_credentials=True,
        allow_methods=["GET", "POST"],
        allow_headers=["*"]
    )

model = None
person_model = None
litter_lock = threading.Lock()
person_lock = threading.Lock()

if os.getenv("GREENEYE_SKIP_MODEL_LOAD") != "1":
    if MODEL_PATH.exists():
        print("Loading GreenEye YOLO model...")
        model = YOLO(str(MODEL_PATH))
        print("GreenEye YOLO model loaded successfully.")
    else:
        print(f"Warning: Litter model not found at {MODEL_PATH}")

    if PERSON_MODEL_PATH.exists():
        print("Loading GreenEye person detection model...")
        person_model = YOLO(str(PERSON_MODEL_PATH))
        print("GreenEye person detection model loaded successfully.")

UPLOAD_DIR = BASE_DIR / "uploads"
UPLOAD_DIR.mkdir(exist_ok=True)

VIDEO_DIR = BASE_DIR / "videos"
VIDEO_DIR.mkdir(exist_ok=True)

job_executor = ThreadPoolExecutor(max_workers=1)
jobs_lock = threading.Lock()
jobs_store = {}


class PayloadTooLargeError(Exception):
    pass


def verify_api_key(x_api_key: str | None = Header(default=None)):
    if not AI_SERVICE_API_KEY:
        return
    if x_api_key != AI_SERVICE_API_KEY:
        raise HTTPException(status_code=401, detail="Invalid or missing AI service API key.")


def save_upload_with_limit(upload: UploadFile, dest_path: Path, max_bytes: int) -> int:
    total = 0
    chunk_size = 1024 * 1024
    try:
        with open(dest_path, "wb") as buffer:
            while True:
                chunk = upload.file.read(chunk_size)
                if not chunk:
                    break
                total += len(chunk)
                if total > max_bytes:
                    raise PayloadTooLargeError(
                        f"Uploaded file exceeds maximum allowed size of {max_bytes // (1024 * 1024)} MB."
                    )
                buffer.write(chunk)
    except Exception:
        if dest_path.exists():
            try:
                dest_path.unlink()
            except Exception:
                pass
        raise
    return total


def extract_litter_detections(result) -> list[dict]:
    detections = []
    if result.boxes is not None:
        for box in result.boxes:
            confidence = float(box.conf[0])
            class_id = int(box.cls[0])
            coordinates = box.xyxy[0].cpu().tolist()
            detections.append({
                "class": result.names[class_id],
                "confidence": round(confidence, 3),
                "box": {
                    "x1": round(coordinates[0], 2),
                    "y1": round(coordinates[1], 2),
                    "x2": round(coordinates[2], 2),
                    "y2": round(coordinates[3], 2)
                }
            })
    return detections


def detect_persons(frame, track: bool = False) -> list[dict]:
    if person_model is None:
        return []

    with person_lock:
        results = None
        if track and hasattr(person_model, "track"):
            try:
                results = person_model.track(
                    frame,
                    conf=0.35,
                    imgsz=416,
                    classes=[0],
                    persist=True,
                    tracker="bytetrack.yaml",
                    verbose=False
                )
            except Exception:
                results = None

        if results is None:
            results = person_model(
                frame,
                conf=0.35,
                imgsz=416,
                classes=[0],
                verbose=False
            )

    boxes_out = []
    res = results[0]
    if res.boxes is not None:
        for box in res.boxes:
            coords = box.xyxy[0].cpu().tolist()
            track_id = None
            if getattr(box, "id", None) is not None:
                try:
                    track_id = int(box.id[0])
                except Exception:
                    track_id = None

            entry = {
                "class": "person",
                "confidence": round(float(box.conf[0]), 3),
                "box": {
                    "x1": round(coords[0], 2),
                    "y1": round(coords[1], 2),
                    "x2": round(coords[2], 2),
                    "y2": round(coords[3], 2)
                }
            }
            if track_id is not None:
                entry["trackId"] = track_id
            boxes_out.append(entry)
    return boxes_out


def boxes_iou(box_a: dict, box_b: dict) -> float:
    ax1, ay1, ax2, ay2 = box_a["x1"], box_a["y1"], box_a["x2"], box_a["y2"]
    bx1, by1, bx2, by2 = box_b["x1"], box_b["y1"], box_b["x2"], box_b["y2"]
    ix1 = max(ax1, bx1)
    iy1 = max(ay1, by1)
    ix2 = min(ax2, bx2)
    iy2 = min(ay2, by2)
    iw = max(0.0, ix2 - ix1)
    ih = max(0.0, iy2 - iy1)
    inter = iw * ih
    if inter <= 0:
        return 0.0
    area_a = max(0.0, ax2 - ax1) * max(0.0, ay2 - ay1)
    area_b = max(0.0, bx2 - bx1) * max(0.0, by2 - by1)
    union = area_a + area_b - inter
    return inter / union if union > 0 else 0.0


def has_new_unmatched_litter(current_detections: list[dict], baseline_detections: list[dict], iou_threshold: float = 0.25) -> bool:
    if not baseline_detections:
        return bool(current_detections)
    for det in current_detections:
        cur_box = det["box"]
        matches_baseline = any(
            boxes_iou(cur_box, base["box"]) >= iou_threshold
            for base in baseline_detections
        )
        if not matches_baseline:
            return True
    return False


def compute_spatial_association(litter_boxes: list[dict], person_boxes: list[dict]):
    if not litter_boxes or not person_boxes:
        return False, None

    min_dist = None
    nearby = False
    for lb in litter_boxes:
        lbox = lb["box"]
        lcx = (lbox["x1"] + lbox["x2"]) / 2.0
        lcy = (lbox["y1"] + lbox["y2"]) / 2.0
        ldiag = ((lbox["x2"] - lbox["x1"]) ** 2 + (lbox["y2"] - lbox["y1"]) ** 2) ** 0.5

        for pb in person_boxes:
            pbox = pb["box"]
            overlap_x = not (lbox["x2"] < pbox["x1"] or pbox["x2"] < lbox["x1"])
            overlap_y = not (lbox["y2"] < pbox["y1"] or pbox["y2"] < pbox["y1"])
            pcx = (pbox["x1"] + pbox["x2"]) / 2.0
            pcy = (pbox["y1"] + pbox["y2"]) / 2.0
            dist = ((lcx - pcx) ** 2 + (lcy - pcy) ** 2) ** 0.5
            if min_dist is None or dist < min_dist:
                min_dist = dist
            if (overlap_x and overlap_y) or dist <= max(150.0, ldiag * 1.5):
                nearby = True

    return nearby, round(min_dist, 1) if min_dist is not None else None


def extract_face_candidate_crops(frame, person_boxes: list[dict], max_crops: int = 2) -> list[str]:
    if frame is None or not person_boxes:
        return []

    h, w = frame.shape[:2]
    crops_b64 = []
    sorted_persons = sorted(person_boxes, key=lambda p: p.get("confidence", 0), reverse=True)

    for person in sorted_persons[:max_crops]:
        b = person["box"]
        x1 = max(0, int(b["x1"]) - 15)
        x2 = min(w, int(b["x2"]) + 15)
        y1 = max(0, int(b["y1"]) - 15)
        # Focus on upper 65% of person box so face-api.js gets a crisp head/torso crop
        box_h = max(1, int(b["y2"]) - int(b["y1"]))
        y2 = min(h, int(b["y1"]) + int(box_h * 0.65) + 15)
        if x2 <= x1 or y2 <= y1:
            continue

        crop = frame[y1:y2, x1:x2]
        if crop.size == 0:
            continue
        ok, buf = cv2.imencode(".jpg", crop)
        if ok:
            crops_b64.append(base64.b64encode(buf).decode("utf-8"))

    return crops_b64


def annotate_evidence_frame(frame, litter_boxes, person_boxes):
    annotated = frame.copy()

    for p in person_boxes:
        b = p["box"]
        x1, y1, x2, y2 = int(b["x1"]), int(b["y1"]), int(b["x2"]), int(b["y2"])
        label = f"person"
        if "trackId" in p:
            label += f" #{p['trackId']}"
        label += f" {p['confidence']:.2f}"
        cv2.rectangle(annotated, (x1, y1), (x2, y2), (255, 165, 0), 2)
        cv2.putText(
            annotated,
            label,
            (x1, max(20, y1 - 8)),
            cv2.FONT_HERSHEY_SIMPLEX,
            0.55,
            (255, 165, 0),
            2
        )

    for det in litter_boxes:
        b = det["box"]
        x1, y1, x2, y2 = int(b["x1"]), int(b["y1"]), int(b["x2"]), int(b["y2"])
        cv2.rectangle(annotated, (x1, y1), (x2, y2), (0, 0, 255), 2)
        cv2.putText(
            annotated,
            f"{det['class']} {det['confidence']:.2f}",
            (x1, max(20, y1 - 8)),
            cv2.FONT_HERSHEY_SIMPLEX,
            0.55,
            (0, 0, 255),
            2
        )

    return annotated


def compute_sample_frame_indices(
    total_frames: int,
    fps: float,
    sample_fps: float = VIDEO_SAMPLE_FPS,
    max_samples: int = VIDEO_MAX_SAMPLES
) -> list[int]:
    safe_fps = fps if fps and fps > 0 else 25.0
    if total_frames > 0:
        duration = total_frames / safe_fps
        desired = max(12, int(round(duration * sample_fps)))
        sample_count = max(1, min(total_frames, max_samples, desired))
        if sample_count == 1:
            return [0]
        return [
            int(i * (total_frames - 1) / (sample_count - 1))
            for i in range(sample_count)
        ]

    step = max(1, int(round(safe_fps / max(0.5, sample_fps))))
    return [i * step for i in range(min(max_samples, 18))]


def analyze_video_file(
    video_path: Path,
    require_baseline: bool = True,
    sample_fps: float = VIDEO_SAMPLE_FPS,
    max_samples: int = VIDEO_MAX_SAMPLES
) -> dict:
    if model is None:
        raise RuntimeError("GreenEye litter detection model is not loaded.")

    video = cv2.VideoCapture(str(video_path))
    if not video.isOpened():
        raise ValueError("Unable to open video file")

    try:
        fps = video.get(cv2.CAP_PROP_FPS) or 25.0
        total_frames = int(video.get(cv2.CAP_PROP_FRAME_COUNT))
        duration = total_frames / fps if total_frames > 0 else 0.0

        frame_indices = compute_sample_frame_indices(
            total_frames=total_frames,
            fps=fps,
            sample_fps=sample_fps,
            max_samples=max_samples
        )

        best_confidence = 0.0
        best_detections = []
        best_frame = None
        best_at_seconds = None
        first_detected_at_seconds = None
        first_event_frame = None

        saw_clear_baseline = False
        litter_seen_yet = False
        initial_frame_detections = None
        new_litter_event = False
        frame_had_litter = []
        evidence_image_base64 = None

        for idx_pos, frame_index in enumerate(frame_indices):
            video.set(cv2.CAP_PROP_POS_FRAMES, frame_index)
            success, frame = video.read()
            if not success:
                continue

            with litter_lock:
                results = model(
                    frame,
                    conf=0.25,
                    imgsz=416,
                    verbose=False
                )

            detections = extract_litter_detections(results[0])

            if idx_pos == 0:
                initial_frame_detections = detections

            if not detections:
                frame_had_litter.append(False)
                if not litter_seen_yet:
                    saw_clear_baseline = True
                continue

            frame_had_litter.append(True)
            litter_seen_yet = True

            # Trigger new litter event if either:
            # 1) we saw a clear baseline frame before litter appeared, OR
            # 2) litter appears at a new spatial position not matching frame-0 detections
            #    (e.g. person was holding/carrying an item in frame 0 and dropped it elsewhere).
            new_spatial_litter = (
                idx_pos > 0
                and initial_frame_detections is not None
                and has_new_unmatched_litter(detections, initial_frame_detections)
            )

            if (saw_clear_baseline or new_spatial_litter) and not new_litter_event:
                new_litter_event = True
                first_detected_at_seconds = round(frame_index / fps, 1)
                first_event_frame = frame.copy()

            highest = max(item["confidence"] for item in detections)
            if highest > best_confidence:
                best_confidence = highest
                best_detections = detections
                best_frame = frame.copy()
                best_at_seconds = round(frame_index / fps, 1)
    finally:
        video.release()

    litter_detected = len(best_detections) > 0
    litter_persisted = bool(frame_had_litter) and any(frame_had_litter[-2:])

    event_detected = (
        litter_detected
        and (new_litter_event or not require_baseline)
        and litter_persisted
    )

    detected_at_seconds = (
        first_detected_at_seconds if event_detected else best_at_seconds
    )

    person_boxes = []
    first_persons = []
    person_nearby = False
    spatial_distance_px = None
    temporal_person_frames = 0
    tracked_person_ids = set()
    face_candidate_crops = []

    if best_frame is not None:
        with person_lock:
            predictor = getattr(person_model, "predictor", None) if person_model is not None else None
            trackers = getattr(predictor, "trackers", None) if predictor is not None else None
            if trackers:
                for tracker in trackers:
                    if hasattr(tracker, "reset"):
                        tracker.reset()

        if first_event_frame is not None:
            first_persons = detect_persons(first_event_frame, track=True)
            if first_persons:
                temporal_person_frames += 1
                for p in first_persons:
                    if "trackId" in p:
                        tracked_person_ids.add(p["trackId"])

        person_boxes = detect_persons(best_frame, track=True)
        if person_boxes:
            temporal_person_frames += 1
            for p in person_boxes:
                if "trackId" in p:
                    tracked_person_ids.add(p["trackId"])
        elif first_persons:
            person_boxes = first_persons

        person_nearby, spatial_distance_px = compute_spatial_association(
            best_detections,
            person_boxes
        )

        # Prefer cropping from the first event frame if a person was closer/visible at drop time
        crop_source_frame = first_event_frame if (first_event_frame is not None and first_persons) else best_frame
        crop_source_boxes = first_persons if (first_event_frame is not None and first_persons) else person_boxes
        face_candidate_crops = extract_face_candidate_crops(crop_source_frame, crop_source_boxes)

        annotated_frame = annotate_evidence_frame(
            best_frame,
            best_detections,
            person_boxes
        )
        image_ok, image_buffer = cv2.imencode(".jpg", annotated_frame)
        if image_ok:
            evidence_image_base64 = base64.b64encode(image_buffer).decode("utf-8")

    if event_detected:
        if person_nearby:
            event_reason = "New litter appeared after a clear baseline with a person nearby (requires admin identity review)."
        elif person_boxes:
            event_reason = "New litter appeared after a clear baseline; person detected in frame without close spatial proximity."
        else:
            event_reason = "New litter appeared after a clear baseline."
    elif litter_detected and not litter_persisted:
        event_reason = "Detected object did not persist in the scene (carried away or removed; no littering event)."
    elif litter_detected:
        event_reason = "Litter was already visible from the start of the video."
    else:
        event_reason = "No litter detected."

    print(
        f"Video analyzed: {duration:.1f}s, {len(frame_indices)} frames sampled, "
        f"litter={litter_detected}, event={event_detected}, persons={len(person_boxes)}, "
        f"nearby={person_nearby}, confidence={best_confidence:.3f}"
    )

    return {
        "success": True,
        "eventDetected": event_detected,
        "litterDetected": litter_detected,
        "eventReason": event_reason,
        "sampledFrames": len(frame_indices),
        "personDetected": len(person_boxes) > 0,
        "personCount": len(person_boxes),
        "trackedPersonIds": sorted(tracked_person_ids),
        "personNearby": person_nearby,
        "spatialDistancePx": spatial_distance_px,
        "temporalPersonFrames": temporal_person_frames,
        "personBoxes": person_boxes,
        "faceCandidateCropsBase64": face_candidate_crops,
        "count": len(best_detections),
        "detections": best_detections,
        "highestConfidence": best_confidence,
        "detectedAtSeconds": detected_at_seconds,
        "firstDetectedAtSeconds": first_detected_at_seconds,
        "evidenceImageBase64": evidence_image_base64
    }


def prune_expired_jobs():
    now = time.time()
    with jobs_lock:
        expired = [
            jid for jid, job in jobs_store.items()
            if now - job.get("updatedAt", now) > JOB_TTL_SECONDS
        ]
        for jid in expired:
            jobs_store.pop(jid, None)


def run_video_job(job_id: str, video_path: Path, require_baseline: bool, sample_fps: float, max_samples: int):
    with jobs_lock:
        if job_id in jobs_store:
            jobs_store[job_id]["status"] = "processing"
            jobs_store[job_id]["updatedAt"] = time.time()
    try:
        result = analyze_video_file(
            video_path,
            require_baseline=require_baseline,
            sample_fps=sample_fps,
            max_samples=max_samples
        )
        with jobs_lock:
            jobs_store[job_id] = {
                "jobId": job_id,
                "status": "completed",
                "result": result,
                "updatedAt": time.time()
            }
    except Exception as exc:
        with jobs_lock:
            jobs_store[job_id] = {
                "jobId": job_id,
                "status": "failed",
                "error": str(exc),
                "updatedAt": time.time()
            }
    finally:
        if video_path.exists():
            try:
                video_path.unlink()
            except Exception:
                pass


@app.get("/health")
def health():
    return {
        "ok": model is not None,
        "service": "GreenEye AI",
        "version": "2.0",
        "model": "YOLO26n",
        "modelLoaded": model is not None,
        "personModelLoaded": person_model is not None,
        "classes": ["litter"],
        "limits": {
            "maxImageBytes": MAX_IMAGE_BYTES,
            "maxVideoBytes": MAX_VIDEO_BYTES,
            "videoSampleFps": VIDEO_SAMPLE_FPS,
            "videoMaxSamples": VIDEO_MAX_SAMPLES
        }
    }


@app.post("/detect", dependencies=[Depends(verify_api_key)])
def detect_litter(file: UploadFile = File(...)):
    if model is None:
        return JSONResponse(status_code=503, content={"success": False, "message": "AI model is not loaded."})

    image_path = None
    try:
        raw_suffix = Path(file.filename or "").suffix.lower()
        extension = raw_suffix if raw_suffix in ALLOWED_IMAGE_EXTENSIONS else ".jpg"
        image_path = UPLOAD_DIR / f"{uuid.uuid4()}{extension}"

        save_upload_with_limit(file, image_path, MAX_IMAGE_BYTES)

        with litter_lock:
            results = model(
                str(image_path),
                conf=0.40,
                imgsz=416,
                verbose=False
            )

        detections = extract_litter_detections(results[0])
        return {
            "success": True,
            "litterDetected": len(detections) > 0,
            "count": len(detections),
            "detections": detections
        }
    except PayloadTooLargeError as e:
        return JSONResponse(status_code=413, content={"success": False, "message": str(e)})
    except Exception as e:
        return JSONResponse(status_code=500, content={"success": False, "message": str(e)})
    finally:
        if image_path is not None and image_path.exists():
            try:
                image_path.unlink()
            except Exception:
                pass


@app.post("/detect-video", dependencies=[Depends(verify_api_key)])
def detect_litter_video(
    file: UploadFile = File(...),
    require_baseline: bool = True,
    sample_fps: float = Query(default=VIDEO_SAMPLE_FPS, ge=0.5, le=5.0),
    max_samples: int = Query(default=VIDEO_MAX_SAMPLES, ge=4, le=60)
):
    if model is None:
        return JSONResponse(status_code=503, content={"success": False, "message": "AI model is not loaded."})

    video_path = None
    try:
        raw_suffix = Path(file.filename or "").suffix.lower()
        extension = raw_suffix if raw_suffix in ALLOWED_VIDEO_EXTENSIONS else ".mp4"
        video_path = VIDEO_DIR / f"{uuid.uuid4()}{extension}"

        save_upload_with_limit(file, video_path, MAX_VIDEO_BYTES)
        return analyze_video_file(
            video_path,
            require_baseline=require_baseline,
            sample_fps=sample_fps,
            max_samples=max_samples
        )
    except PayloadTooLargeError as e:
        return JSONResponse(status_code=413, content={"success": False, "message": str(e)})
    except ValueError as e:
        return JSONResponse(status_code=400, content={"success": False, "message": str(e)})
    except Exception as e:
        print("Video detection error:", str(e))
        return JSONResponse(status_code=500, content={"success": False, "message": str(e)})
    finally:
        if video_path is not None and video_path.exists():
            try:
                video_path.unlink()
            except Exception:
                pass


@app.post("/jobs/detect-video", status_code=202, dependencies=[Depends(verify_api_key)])
def enqueue_detect_video_job(
    file: UploadFile = File(...),
    require_baseline: bool = True,
    sample_fps: float = Query(default=VIDEO_SAMPLE_FPS, ge=0.5, le=5.0),
    max_samples: int = Query(default=VIDEO_MAX_SAMPLES, ge=4, le=60)
):
    if model is None:
        return JSONResponse(status_code=503, content={"success": False, "message": "AI model is not loaded."})

    prune_expired_jobs()
    raw_suffix = Path(file.filename or "").suffix.lower()
    extension = raw_suffix if raw_suffix in ALLOWED_VIDEO_EXTENSIONS else ".mp4"
    job_id = str(uuid.uuid4())
    video_path = VIDEO_DIR / f"{job_id}{extension}"

    try:
        save_upload_with_limit(file, video_path, MAX_VIDEO_BYTES)
    except PayloadTooLargeError as e:
        return JSONResponse(status_code=413, content={"success": False, "message": str(e)})

    with jobs_lock:
        jobs_store[job_id] = {
            "jobId": job_id,
            "status": "queued",
            "updatedAt": time.time()
        }

    job_executor.submit(run_video_job, job_id, video_path, require_baseline, sample_fps, max_samples)
    return {"success": True, "jobId": job_id, "status": "queued"}


@app.get("/jobs/{job_id}", dependencies=[Depends(verify_api_key)])
def get_video_job_status(job_id: str):
    prune_expired_jobs()
    with jobs_lock:
        job = jobs_store.get(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Job not found or expired.")
    return {"success": True, **job}
