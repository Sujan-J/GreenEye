import threading
from fastapi import FastAPI, UploadFile, File
from fastapi.responses import JSONResponse
from ultralytics import YOLO
from pathlib import Path
import shutil
import uuid
import base64
import cv2


# ============================================================
# LINE 1-8: Create FastAPI application
# ============================================================

app = FastAPI(
    title="GreenEye AI Service",
    description="YOLO26 litter detection service",
    version="1.0"
)


# ============================================================
# LINE 11-18: Load trained GreenEye model
# ============================================================

BASE_DIR = Path(__file__).resolve().parent
MODEL_PATH = BASE_DIR / "models" / "greeneye_litter.pt"
PERSON_MODEL_PATH = BASE_DIR / "yolo26n.pt"

print("Loading GreenEye YOLO model...")

model = YOLO(str(MODEL_PATH))

print("GreenEye YOLO model loaded successfully.")

person_model = None
inference_lock = threading.Lock()
if PERSON_MODEL_PATH.exists():
    print("Loading GreenEye person detection model...")
    person_model = YOLO(str(PERSON_MODEL_PATH))
    print("GreenEye person detection model loaded successfully.")


def detect_persons(frame):
    if person_model is None:
        return []

    with inference_lock:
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
            boxes_out.append({
                "class": "person",
                "confidence": round(float(box.conf[0]), 3),
                "box": {
                    "x1": round(coords[0], 2),
                    "y1": round(coords[1], 2),
                    "x2": round(coords[2], 2),
                    "y2": round(coords[3], 2)
                }
            })
    return boxes_out


def compute_spatial_association(litter_boxes, person_boxes):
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
            # Check box overlap or proximity within 1.5x litter diagonal (min 150px)
            overlap_x = not (lbox["x2"] < pbox["x1"] or pbox["x2"] < lbox["x1"])
            overlap_y = not (lbox["y2"] < pbox["y1"] or pbox["y2"] < lbox["y1"])
            pcx = (pbox["x1"] + pbox["x2"]) / 2.0
            pcy = (pbox["y1"] + pbox["y2"]) / 2.0
            dist = ((lcx - pcx) ** 2 + (lcy - pcy) ** 2) ** 0.5
            if min_dist is None or dist < min_dist:
                min_dist = dist
            if (overlap_x and overlap_y) or dist <= max(150.0, ldiag * 1.5):
                nearby = True

    return nearby, round(min_dist, 1) if min_dist is not None else None


def annotate_evidence_frame(frame, litter_boxes, person_boxes):
    annotated = frame.copy()

    for p in person_boxes:
        b = p["box"]
        x1, y1, x2, y2 = int(b["x1"]), int(b["y1"]), int(b["x2"]), int(b["y2"])
        cv2.rectangle(annotated, (x1, y1), (x2, y2), (255, 165, 0), 2)
        cv2.putText(
            annotated,
            f"person {p['confidence']:.2f}",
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


# ============================================================
# LINE 21-25: Create folders
# ============================================================

UPLOAD_DIR = BASE_DIR / "uploads"
UPLOAD_DIR.mkdir(exist_ok=True)

VIDEO_DIR = BASE_DIR / "videos"
VIDEO_DIR.mkdir(exist_ok=True)


# ============================================================
# LINE 28-30: Health check
# ============================================================

@app.get("/health")
def health():

    return {
        "ok": True,
        "service": "GreenEye AI",
        "model": "YOLO26n",
        "classes": ["litter"]
    }


# ============================================================
# LINE 33-70: Litter detection endpoint
# ============================================================

@app.post("/detect")
def detect_litter(
    file: UploadFile = File(...)
):

    image_path = None

    try:

        # ----------------------------------------------------
        # Save uploaded image
        # ----------------------------------------------------

        raw_suffix = Path(file.filename or "").suffix.lower()
        extension = raw_suffix if raw_suffix in {".jpg", ".jpeg", ".png", ".webp", ".bmp"} else ".jpg"

        filename = f"{uuid.uuid4()}{extension}"

        image_path = UPLOAD_DIR / filename

        with open(image_path, "wb") as buffer:

            shutil.copyfileobj(
                file.file,
                buffer
            )


        # ----------------------------------------------------
        # Run YOLO detection
        # ----------------------------------------------------

        with inference_lock:
            results = model(
                str(image_path),
                conf=0.40,
                imgsz=416,
                verbose=False
            )


        result = results[0]

        detections = []


        # ----------------------------------------------------
        # Extract detections
        # ----------------------------------------------------

        if result.boxes is not None:

            for box in result.boxes:

                confidence = float(
                    box.conf[0]
                )

                class_id = int(
                    box.cls[0]
                )

                coordinates = (
                    box.xyxy[0]
                    .cpu()
                    .tolist()
                )


                detections.append({

                    "class": result.names[class_id],

                    "confidence": round(
                        confidence,
                        3
                    ),

                    "box": {
                        "x1": round(
                            coordinates[0],
                            2
                        ),

                        "y1": round(
                            coordinates[1],
                            2
                        ),

                        "x2": round(
                            coordinates[2],
                            2
                        ),

                        "y2": round(
                            coordinates[3],
                            2
                        )
                    }

                })


        # ----------------------------------------------------
        # Return response
        # ----------------------------------------------------

        return {

            "success": True,

            "litterDetected":
                len(detections) > 0,

            "count":
                len(detections),

            "detections":
                detections

        }


    except Exception as e:

        return JSONResponse(

            status_code=500,

            content={
                "success": False,
                "message": str(e)
            }

        )

    finally:

        if image_path is not None:

            try:
                if image_path.exists():
                    image_path.unlink()
            except Exception:
                pass


# ============================================================
# LINE 73-75: Start message
# ============================================================

@app.post("/detect-video")
def detect_litter_video(
    file: UploadFile = File(...),
    require_baseline: bool = True
):

    video_path = None
    video = None

    try:

        # ----------------------------------------------------
        # Save uploaded video temporarily
        # ----------------------------------------------------

        raw_suffix = Path(file.filename or "").suffix.lower()
        extension = raw_suffix if raw_suffix in {".mp4", ".mov", ".avi", ".mkv", ".webm"} else ".mp4"

        video_filename = f"{uuid.uuid4()}{extension}"

        video_path = VIDEO_DIR / video_filename

        with open(video_path, "wb") as buffer:
            shutil.copyfileobj(
                file.file,
                buffer
            )


        # ----------------------------------------------------
        # Open video
        # ----------------------------------------------------

        video = cv2.VideoCapture(
            str(video_path)
        )

        if not video.isOpened():

            return JSONResponse(
                status_code=400,
                content={
                    "success": False,
                    "message": "Unable to open video file"
                }
            )


        # ----------------------------------------------------
        # Get video information
        # ----------------------------------------------------

        fps = video.get(
            cv2.CAP_PROP_FPS
        ) or 25

        total_frames = int(
            video.get(
                cv2.CAP_PROP_FRAME_COUNT
            )
        )

        duration = (
            total_frames / fps
            if total_frames > 0
            else 0
        )


        # ----------------------------------------------------
        # Sample only a limited number of frames
        #
        # This is much faster than running YOLO every second
        # for the entire video.
        # ----------------------------------------------------

        max_samples = 12

        if total_frames > 0:

            sample_count = min(
                max_samples,
                total_frames
            )

            frame_indices = []

            for i in range(sample_count):

                if sample_count == 1:
                    index = 0
                else:
                    index = int(
                        i * (total_frames - 1)
                        / (sample_count - 1)
                    )

                frame_indices.append(index)

        else:

            step = max(1, int(fps * 2))
            frame_indices = list(
                range(
                    0,
                    max_samples * step,
                    step
                )
            )


        # ----------------------------------------------------
        # Detection variables
        # ----------------------------------------------------

        best_confidence = 0

        best_detections = []

        best_frame = None

        best_at_seconds = None

        first_detected_at_seconds = None

        first_event_frame = None

        saw_clear_baseline = False

        litter_seen_yet = False

        new_litter_event = False

        frame_had_litter = []

        evidence_image_base64 = None


        # ----------------------------------------------------
        # Analyze sampled frames
        # ----------------------------------------------------

        for frame_index in frame_indices:

            video.set(
                cv2.CAP_PROP_POS_FRAMES,
                frame_index
            )

            success, frame = video.read()

            if not success:
                continue


            # ------------------------------------------------
            # Run YOLO
            # Lower image size + confidence for faster
            # deployment on CPU.
            # ------------------------------------------------

            with inference_lock:
                results = model(
                    frame,
                    conf=0.25,
                    imgsz=416,
                    verbose=False
                )

            result = results[0]

            detections = []


            # ------------------------------------------------
            # Extract detections
            # ------------------------------------------------

            if result.boxes is not None:

                for box in result.boxes:

                    confidence = float(
                        box.conf[0]
                    )

                    class_id = int(
                        box.cls[0]
                    )

                    coordinates = (
                        box.xyxy[0]
                        .cpu()
                        .tolist()
                    )

                    detections.append({

                        "class":
                            result.names[class_id],

                        "confidence":
                            round(
                                confidence,
                                3
                            ),

                        "box": {
                            "x1": round(coordinates[0], 2),
                            "y1": round(coordinates[1], 2),
                            "x2": round(coordinates[2], 2),
                            "y2": round(coordinates[3], 2)
                        }

                    })


            # ------------------------------------------------
            # Distinguish new litter after clear baseline
            # from pre-existing stationary litter
            # ------------------------------------------------

            if not detections:
                frame_had_litter.append(False)
                if not litter_seen_yet:
                    saw_clear_baseline = True
                continue

            frame_had_litter.append(True)
            litter_seen_yet = True

            if saw_clear_baseline and not new_litter_event:
                new_litter_event = True
                first_detected_at_seconds = round(
                    frame_index / fps,
                    1
                )
                first_event_frame = frame.copy()

            highest = max(
                item["confidence"]
                for item in detections
            )

            if highest > best_confidence:

                best_confidence = highest

                best_detections = detections

                best_frame = frame.copy()

                best_at_seconds = round(
                    frame_index / fps,
                    1
                )


        # ----------------------------------------------------
        # Release video
        # ----------------------------------------------------

        if video is not None:
            video.release()

            video = None


        # ----------------------------------------------------
        # Determine result & person association
        # ----------------------------------------------------

        litter_detected = (
            len(best_detections) > 0
        )

        # Verify newly appeared litter actually persisted at the end of the clip
        # (prevents recording someone carrying an item away without littering).
        litter_persisted = bool(frame_had_litter) and any(frame_had_litter[-2:])

        event_detected = (
            litter_detected
            and (new_litter_event or not require_baseline)
            and litter_persisted
        )

        detected_at_seconds = (
            first_detected_at_seconds
            if event_detected
            else best_at_seconds
        )

        person_boxes = []
        person_nearby = False
        spatial_distance_px = None
        temporal_person_frames = 0

        if best_frame is not None:
            person_boxes = detect_persons(best_frame)
            if person_boxes:
                temporal_person_frames += 1
            if first_event_frame is not None:
                first_persons = detect_persons(first_event_frame)
                if first_persons:
                    temporal_person_frames += 1
                    if not person_boxes:
                        person_boxes = first_persons

            person_nearby, spatial_distance_px = compute_spatial_association(
                best_detections,
                person_boxes
            )

            annotated_frame = annotate_evidence_frame(
                best_frame,
                best_detections,
                person_boxes
            )
            image_ok, image_buffer = cv2.imencode(
                ".jpg",
                annotated_frame
            )
            if image_ok:
                evidence_image_base64 = base64.b64encode(
                    image_buffer
                ).decode("utf-8")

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
            f"Video analyzed: "
            f"{duration:.1f}s, "
            f"{len(frame_indices)} frames sampled, "
            f"litter={litter_detected}, "
            f"event={event_detected}, "
            f"persons={len(person_boxes)}, "
            f"nearby={person_nearby}, "
            f"confidence={best_confidence:.3f}"
        )


        return {

            "success": True,

            "eventDetected":
                event_detected,

            "litterDetected":
                litter_detected,

            "eventReason":
                event_reason,

            "personDetected":
                len(person_boxes) > 0,

            "personCount":
                len(person_boxes),

            "personNearby":
                person_nearby,

            "spatialDistancePx":
                spatial_distance_px,

            "temporalPersonFrames":
                temporal_person_frames,

            "personBoxes":
                person_boxes,

            "count":
                len(best_detections),

            "detections":
                best_detections,

            "highestConfidence":
                best_confidence,

            "detectedAtSeconds":
                detected_at_seconds,

            "firstDetectedAtSeconds":
                first_detected_at_seconds,

            "evidenceImageBase64":
                evidence_image_base64
        }


    except Exception as e:

        print(
            "Video detection error:",
            str(e)
        )

        return JSONResponse(

            status_code=500,

            content={

                "success": False,

                "message":
                    str(e)
            }
        )


    finally:

        # ----------------------------------------------------
        # Always release OpenCV
        # ----------------------------------------------------

        if video is not None:

            try:
                video.release()
            except Exception:
                pass


        # ----------------------------------------------------
        # Delete temporary video
        # ----------------------------------------------------

        if video_path is not None:

            try:

                if video_path.exists():
                    video_path.unlink()

            except Exception:
                pass