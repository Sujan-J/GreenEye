# GreenEye: Anti-Littering AI Surveillance System — Technical & Research Documentation

## 1. Project Architecture

GreenEye is a three-tier web application combining browser-side biometric recognition, a Node.js/Express REST backend with MongoDB and Cloudinary, and a Python FastAPI/YOLO26 computer-vision microservice:

```text
+-----------------------------------+       HTTPS / JWT        +------------------------------------+
|       Frontend (HTML/CSS/JS)      | <----------------------> |    Backend (Node.js / Express)     |
|  - Admin Dashboard (index.html)   |                          |  - Auth & RBAC (JWT + bcryptjs)    |
|  - Student Portal (student.html)  |                          |  - Students, Cameras, Violations   |
|  - face-api.js (Browser WebCam/   |                          |  - Appeals, UPI QR, Nodemailer     |
|    Photo 128-D Face Descriptors)  |                          |  - SHA-256 Deduplication           |
+-----------------------------------+                          +-----------------+------------------+
                                                                                 |
                                                      +--------------------------+--------------------------+
                                                      |                          |                          |
                                                      v                          v                          v
                                         +------------+-----------+   +----------+-----------+   +----------+----------+
                                         | AI Service (FastAPI)   |   | MongoDB (Mongoose)   |   | Cloudinary Storage  |
                                         | - greeneye_litter.pt   |   | - Admin, Student     |   | - Annotated JPEGs   |
                                         | - yolo26n.pt (person)  |   | - Camera, Violation  |   | - Video Clips       |
                                         | - OpenCV Sampling      |   | - Appeal, NotifLog   |   +---------------------+
                                         +------------------------+   +----------------------+
```

---

## 2. Technologies Used

* **Frontend**: HTML5, CSS3 (Light/Dark theme), Vanilla JavaScript, Chart.js, `face-api.js@0.22.2`
* **Backend**: Node.js (ESM), Express.js, Mongoose, MongoDB, `bcryptjs`, `jsonwebtoken`, `multer`, `axios`, `cloudinary`, `nodemailer`, `qrcode`, `morgan`, `cors`
* **AI Service**: Python 3.13, FastAPI, Uvicorn, Ultralytics (`8.4.117`), PyTorch (`2.13.0+cpu`), OpenCV (`opencv-python-headless`), NumPy

---

## 3. AI Model & Dataset Details

* **Dataset Source**: Roboflow `Litter Object Detection - v1` (`2,292` total images; originally `59` litter object classes; `640x640` stretch resize; `50%` horizontal flip augmentation).
* **Single-Class Dataset Conversion**: [prepare_litter_dataset.py](file:///c:/Users/jsuja/OneDrive/Desktop/GreenEye/ai-service/prepare_litter_dataset.py) maps all `59` classes into a unified `1`-class schema (`0: litter`) across:
  * **Train**: `1,842` images
  * **Validation**: `300` images
  * **Test**: `150` images
* **Trained Litter Detection Model**: [greeneye_litter.pt](file:///c:/Users/jsuja/OneDrive/Desktop/GreenEye/ai-service/models/greeneye_litter.pt)
  * Architecture: `YOLO26n` (fused: `122` layers, `2,375,031` parameters, `5.3 GFLOPs`)
  * Task/Classes: `detect`, `{0: 'litter'}`
* **Person Detection Model**: [yolo26n.pt](file:///c:/Users/jsuja/OneDrive/Desktop/GreenEye/ai-service/yolo26n.pt) (base COCO `80`-class YOLO26n, filtered to `class 0: person`).
* **Face Recognition Models**: Browser-side `face-api.js` weights in [frontend/models](file:///c:/Users/jsuja/OneDrive/Desktop/GreenEye/frontend/models) (`tiny_face_detector`, `face_landmark_68`, `face_recognition`).

---

## 4. Detection & Littering Event Methodology

1. **Image Detection (`POST /detect`)**: Runs `greeneye_litter.pt` at `conf=0.40`, `imgsz=416` and unlinks temporary image files immediately in `finally`.
2. **Video Littering Event Logic (`POST /detect-video` & `POST /jobs/detect-video`)**:
   * Uses adaptive time-based sampling (`VIDEO_SAMPLE_FPS=1.5`, capped at `VIDEO_MAX_SAMPLES=36`) at `conf=0.25`, `imgsz=416`.
   * **Clear-Baseline Gate**: Requires at least one early sampled frame with `0` litter detections (`saw_clear_baseline`) before litter appears (`new_litter_event`). Pre-existing stationary litter visible from frame `0` returns `litterDetected: true, eventDetected: false` and creates no violation.
   * **Temporal & Spatial Person Association**: Runs `yolo26n.pt` (`class 0: person`, `conf=0.35`, `imgsz=416` with ByteTrack `trackId` persistence) on the first event frame and peak confidence frame, checking bounding-box overlap or center distance (`<= max(150px, 1.5 * litter_diagonal)`), and records `personDetected`, `personCount`, `trackedPersonIds`, `personNearby`, `spatialDistancePx`, `temporalPersonFrames`, and up to 2 upper-body `faceCandidateCropsBase64` snapshots for browser face-matching.
   * **Annotated Evidence**: Draws red `litter` and blue `person` bounding boxes + track IDs + confidence scores onto the peak frame before base64 JPEG encoding.
   * **Upload & Access Controls**: Enforces chunked size limits (`MAX_IMAGE_BYTES`, `MAX_VIDEO_BYTES`) and optional `X-API-Key` (`AI_SERVICE_API_KEY`) authentication.
3. **Live Camera Pipeline**: Polls `/api/violations/check-litter` every `5s`, requires `2` consecutive clear frames (`~10s`) to establish baseline, reuses the exact triggering frame blob for `/api/violations/analyze`, and re-evaluates `face-api.js` on the current frame rather than locking onto an earlier face.
4. **Deduplication**: `SHA-256` `mediaHash` prevents duplicate identical image uploads (`5`-minute window) and duplicate video uploads, paired with a `30`-second student cooldown.

---

## 5. Person Detection & Face Verification Limitations

* **Person Detection != Identity Recognition**: `yolo26n.pt` detects the presence and bounding box of a human figure; it does **not** identify who the person is.
* **Face Recognition Safeguards**:
  * Student enrollment requires explicit `faceConsentGiven: true` and supports webcam capture or `1–5` uploaded photographs (averaged into a 128-D descriptor).
  * Matching applies `MATCH_THRESHOLD = 0.52` plus an ambiguity margin (`AMBIGUITY_MARGIN = 0.08` between best and second-best candidates when `secondBestDistance <= 0.60`); uncertain or close matches are rejected as `Unknown`.
  * Face recognition is **not** connected to uploaded video files (`analyze-video` records `suggestedStudentId` only if provided; `studentId` stays `null` until verified by an administrator).
  * **No Automatic Fines**: AI detections enter `Pending Admin Review` with `fineAmount: 0` and `fineGenerated: false`. Only an administrator confirming the violation (`PATCH /api/violations/:id/review`) assigns a verified `studentId` and fine.

---

## 6. Database Structure (MongoDB / Mongoose)

* **`Admin`**: `email`, `password` (bcrypt), `role` (`'admin'`)
* **`Student`**: `studentId` (unique), `name`, `department`, `semester`, `email`, `phone`, `password` (bcrypt, optional), `role` (`'student'`), `faceDescriptor` (`[Number]`), `faceDescriptors` (`[[Number]]`), `faceConsentGiven`, `faceEnrolledAt`, `faceEnrollmentSource`
* **`Camera`**: `cameraId` (unique), `name`, `location`, `isActive`
* **`Violation`**: `violationId` (unique), `studentId` (indexed), `suggestedStudentId`, `studentAssociationStatus`, `cameraId` (indexed), `type`, `location`, `confidence`, `eventTimestampSeconds`, `personDetected`, `personCount`, `associationEvidence`, `evidenceImage`, `evidenceImagePublicId`, `evidenceVideo`, `evidenceVideoPublicId`, `isTest` (indexed), `status` (indexed: `Suspected Littering`, `Pending Admin Review`, `Confirmed Violation`, `Rejected Violation`, plus legacy compatibility statuses), `fineGenerated`, `fineAmount`, `paymentStatus`, `paidAt`, `paymentReference`, `paymentVerifiedBy`, `reviewedBy`, `reviewedAt`, `reviewNotes`, `studentDecision`, `mediaHash` (indexed)
* **`Appeal`**: `appealId` (unique), `violationObjectId` (ref `Violation`, indexed), `violationId` (indexed), `studentId` (indexed), `reason`, `status` (indexed: `Pending`, `Under Review`, `Approved`, `Rejected`), `adminDecision`, `reviewedBy`, `reviewedAt`
* **`NotificationLog`**: `recipientEmail`, `recipientRole`, `eventType` (indexed), `relatedId` (indexed), `subject`, `status`, `errorMessage`, `messageId`

---

## 7. Experimental Results & Performance

Evaluated using `ai-service/models/greeneye_litter.pt` on the `150`-image test split (`476` litter instances) at `imgsz=416` on CPU (`Intel Core i3-6006U 2.00GHz`):

| Metric | Observed Value |
|---|---|
| Box Precision (`P`) | `0.695` (`0.6948`) |
| Box Recall (`R`) | `0.395` |
| `mAP@50` | `0.416` |
| `mAP@50-95` | `0.282` (`0.2819`) |
| Image Inference Speed (CPU) | `252.0 ms/image` (`7.5 ms` preprocess, `1.5 ms` postprocess) |
| Video Analysis Latency (`12` samples, CPU) | `5.32s – 7.33s` per video |
| Live Frame Check (`/check-litter`, CPU) | `0.32s – 0.69s` per frame |

---

## 8. Known Limitations & Future Improvements

1. **Moderate Recall (`0.395`)**: Small or occluded litter items at `imgsz=416` can be missed; training longer with multi-scale/higher-resolution campus-specific footage would improve recall.
2. **Temporal Action Modeling**: Baseline comparison catches newly appearing litter after a clear start, but cannot distinguish someone carrying a bottle through the frame from intentionally dropping it without multi-object tracking (`ByteTrack`) and trajectory separation analysis.
3. **Manual UPI Verification with Student UTR Claims**: UPI QR generation (`upi://pay?...`) is real and students can submit their UPI UTR/transaction reference (`POST /api/student/violations/:id/payment-claim`), while final confirmation uses administrator verification (`PATCH /api/violations/:id/payment-claim` or `/:id/payment`) without an automatic bank/gateway webhook.
4. **External SMTP Dependency**: Nodemailer delivery logs and error handling are integrated; live external email delivery requires configuring `SMTP_HOST`, `SMTP_USER`, and `SMTP_PASS` in `backend/.env`.
5. **Client-Side Face Recognition**: Face matching (`face-api.js`) runs in the admin browser for live webcam feeds and uploaded video candidate crops; server-side face embedding matching for headless RTSP workers is not yet bundled.
