# 🌱 GreenEye – AI Anti-Littering Surveillance System

An AI-powered campus anti-littering surveillance platform that detects littering incidents in live camera feeds, uploaded videos, and images, captures annotated evidence, provides consent-based face recognition assistance, and manages admin verification, UPI QR fine payments, student appeals, real-time alerts, and email notifications.

---

## ✨ Key Features

- **🤖 YOLO26 Litter & Person Detection (`ai-service/`)**
  - Custom-trained `YOLO26n` litter detection model (`ai-service/models/greeneye_litter.pt`) paired with COCO `yolo26n.pt` person detection and ByteTrack tracking.
  - Supports single-image detection (`POST /detect`), synchronous video event detection (`POST /detect-video`), and queued async video jobs (`POST /jobs/detect-video`, `GET /jobs/{job_id}`).
  - Uses adaptive time-based video sampling, a clear-baseline gate (`saw_clear_baseline` → `new_litter_event`) to ignore pre-existing stationary litter, temporal/spatial person association (`trackedPersonIds`, `personNearby`, `spatialDistancePx`, `temporalPersonFrames`), annotated JPEG evidence, and upper-body candidate face crops.

- **📹 Live Camera Surveillance & Real-Time SSE Alerts**
  - Browser webcam and mobile camera monitoring (`frontend/js/modules/surveillance.js`) with baseline clear-frame checks, single-blob frame reuse, camera status heartbeats, SHA-256 media deduplication, and a 30-second student cooldown.
  - Real-time dashboard updates via Server-Sent Events (`/api/events`).

- **👤 Consent-Based Face Recognition Assistance (`face-api.js`)**
  - Browser-side 128-D face descriptor enrollment and matching (`tiny_face_detector`, `face_landmark_68`, `face_recognition` in `frontend/models/`).
  - Supports live webcam capture and 1–5 photo uploads with explicit `faceConsentGiven` consent, slim `/api/students/face-index` loading, ambiguity-margin matching (rejecting close matches as `Unknown`), and dynamic re-identification on live frames.
  - AI detections never issue automatic fines; student assignment remains tentative until confirmed by an administrator.

- **⚖️ Admin Dashboard, Verification & Student Portal**
  - Modular admin web app (`frontend/index.html`, `frontend/js/modules/`) with analytics charts (`Chart.js`), CSV violation export, test mode & isolated test records (`isTest`), and strict status transitions (`Pending Admin Review` → `Confirmed Violation` / `Rejected Violation`) with paid-record mutation guards.
  - Dedicated Student Portal (`frontend/student.html`, `frontend/js/student.js`) where students can view verified violations and evidence, acknowledge fines, change passwords, submit UTR payment claims, and file appeals reviewed by admins.

- **💰 UPI QR Fines, UTR Claims & Email Notifications**
  - Fines are generated only after admin confirmation (`DEFAULT_FINE_AMOUNT`), with dynamic UPI QR code generation (`qrcode`), student UTR transaction reference submission, and one-click admin UTR verification.
  - Optional Nodemailer SMTP email notifications with HTML-escaped templates and `NotificationLog` audit tracking.

- **📱 Installable PWA & Mobile HTTPS Tunnel**
  - Progressive Web App (`manifest.webmanifest`, `sw.js`, `pwa.js`) installable on desktop, Android Chrome, and iPhone Safari.
  - Includes Windows one-click launchers, including a Cloudflare HTTPS tunnel (`Start-GreenEye-Phone-HTTPS.bat`) for mobile camera access over HTTPS.

- **🔒 Hardened Security & Automated Tests**
  - JWT authentication with Admin/Student RBAC, `bcryptjs` password hashing, custom security headers, CORS allowlist (`CORS_ORIGINS`), TTL-evicting rate limiters, authenticated `/uploads` evidence serving, upload size limits, and optional `AI_SERVICE_API_KEY` (`X-API-Key`) verification.
  - Automated `node:test` backend suite (`backend/tests/*.test.js`) and Python `unittest` AI service suite (`ai-service/tests/test_api.py`).

---

## 🛠️ Tech Stack

| Component | Technology |
|---|---|
| **Frontend** | HTML5, CSS3 (Light/Dark themes), Vanilla ES Modules, Chart.js, `face-api.js`, PWA (`manifest.webmanifest`, Service Worker) |
| **Backend** | Node.js (ESM, `>=20`), Express 5, Mongoose, JWT, `bcryptjs`, `multer`, `axios`, `qrcode`, `nodemailer`, `morgan`, `cors` |
| **Database** | MongoDB / MongoDB Atlas |
| **Evidence Storage** | Cloudinary (annotated JPEG images & video clips) |
| **AI Microservice** | Python `3.11+`, FastAPI, Uvicorn, Ultralytics YOLO26, PyTorch, OpenCV (`opencv-python-headless`), NumPy, `lap` (ByteTrack) |
| **Deployment** | Docker (`ai-service/Dockerfile`, `backend/Dockerfile`), Render (`render.yaml`), Hugging Face Spaces, Cloudflare Tunnel |

---

## 🏗️ Project Structure

```text
GreenEye/
├── ai-service/                 # FastAPI + YOLO26 litter & person detection service
│   ├── models/                 # Trained greeneye_litter.pt weights
│   ├── tests/                  # Python unittest suite (test_api.py)
│   ├── api.py                  # FastAPI endpoints (/health, /detect, /detect-video, /jobs/*)
│   ├── Dockerfile              # CPU PyTorch + FastAPI container (Hugging Face Spaces)
│   ├── requirements.txt        # Python 3.11+ compatible dependencies
│   └── yolo26n.pt              # Base COCO person detection weights
├── backend/                    # Express 5 REST API, SSE & static frontend host
│   ├── config/                 # MongoDB connection
│   ├── middleware/             # JWT/RBAC auth & security headers/CORS/rate-limiting
│   ├── models/                 # Admin, Student, Camera, Violation, Appeal, NotificationLog
│   ├── routes/                 # auth, students, violations, cameras, appeals, notifications, studentPortal, events
│   ├── scripts/                # Admin creation helper (createAdmin.js)
│   ├── services/               # AI client retries, Cloudinary media, email, SSE eventBus, UPI QR
│   ├── tests/                  # Node.js test suite (security, services, workflowGuards)
│   ├── .env.example            # Environment variable template
│   ├── Dockerfile              # Node 20 container
│   └── server.js               # Main entry point (also auto-starts local AI service)
├── frontend/                   # Admin Dashboard, Student Portal, Login & PWA assets
│   ├── css/                    # Application styles
│   ├── icons/                  # PWA icons (192x192, 512x512)
│   ├── js/
│   │   ├── modules/            # core, surveillance, violations, students, face, appeals, charts
│   │   ├── dashboard.js        # Admin dashboard entry module
│   │   ├── pwa.js              # Service worker registration & install prompt
│   │   └── student.js          # Student portal logic
│   ├── models/                 # face-api.js model weights
│   ├── index.html              # Admin Dashboard
│   ├── student.html            # Student Portal
│   ├── login.html              # Unified Admin & Student Login
│   ├── manifest.webmanifest    # PWA manifest
│   └── sw.js                   # Service worker
├── DEPLOYMENT.md               # 24/7 free cloud deployment guide (HF Spaces + Render)
├── DOCUMENTATION.md            # Technical architecture, dataset/model metrics & limitations
├── GreenEye_Major_Project_Thesis_IJCRT.docx
├── render.yaml                 # Render Blueprint configuration
├── Start-GreenEye.bat          # Windows one-click local launcher
├── Start-GreenEye-Phone-HTTPS.bat # Windows launcher + Cloudflare HTTPS tunnel
└── package.json                # Root npm start/dev scripts
```

---

## ⚙️ Local Setup

### 1. Prerequisites
- **Node.js** `>= 20.0.0`
- **Python** `3.11+`
- **MongoDB** (local instance or MongoDB Atlas URI)
- **Cloudinary account** (for permanent annotated image & video evidence storage)

### 2. Install Dependencies

**Backend & Root:**
```powershell
npm install
cd backend
npm install
cd ..
```

**AI Service:**
Create the virtual environment at `ai-service/venv` so `backend/server.js` can auto-start it automatically:
```powershell
cd ai-service
python -m venv venv
.\venv\Scripts\Activate.ps1
pip install -r requirements.txt
cd ..
```
*(On macOS/Linux, use `source venv/bin/activate`.)*

### 3. Configure Environment Variables

Copy `backend/.env.example` to `backend/.env` and fill in your values:
```powershell
Copy-Item backend\.env.example backend\.env
```

Key variables in `backend/.env`:
- `MONGODB_URI` – MongoDB connection string
- `JWT_SECRET` – Long random secret for signing JWT tokens (required)
- `ADMIN_EMAIL` / `ADMIN_PASSWORD` – Admin login credentials (password `>= 12` chars for `createAdmin.js`)
- `AI_SERVICE_URL` – Defaults to `http://127.0.0.1:8000`
- `AI_SERVICE_API_KEY` – Optional shared secret sent as `X-API-Key` to the AI service
- `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` – Evidence storage credentials
- `UPI_ID`, `UPI_PAYEE_NAME`, `DEFAULT_FINE_AMOUNT` – Fine & UPI QR settings
- `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` – Optional email notification settings

### 4. Create the Initial Admin Account

Run from inside `backend/` so `dotenv` loads `backend/.env`:
```powershell
cd backend
node scripts/createAdmin.js
cd ..
```

---

## 🚀 Running the Application

### Option 1: One-Click Launch (Windows)
- **Laptop / Localhost**: Double-click [`Start-GreenEye.bat`](Start-GreenEye.bat) to start both the backend and AI service and open `http://localhost:5000`.
- **Laptop + Phone Camera (HTTPS)**: Double-click [`Start-GreenEye-Phone-HTTPS.bat`](Start-GreenEye-Phone-HTTPS.bat) to start GreenEye alongside a Cloudflare HTTPS tunnel (`cloudflared`) for iPhone Safari and Android Chrome camera access.

### Option 2: Single Terminal Command
```powershell
npm start
```
`node backend/server.js` loads `backend/.env` and automatically spawns the Python AI service on port `8000` when `AI_SERVICE_URL` points to localhost and `AUTO_START_AI` is not `false`.

### Option 3: Run Services Separately
Terminal 1 (AI Service):
```powershell
cd ai-service
.\venv\Scripts\python.exe -m uvicorn api:app --host 127.0.0.1 --port 8000
```
Terminal 2 (Backend + Frontend):
```powershell
cd backend
npm run dev
```

---

## 🧪 Running Automated Tests

**Backend Tests (`node:test`):**
```powershell
cd backend
npm test
```

**AI Service Tests (`unittest`):**
```powershell
ai-service\venv\Scripts\python.exe -m unittest discover -s ai-service\tests -v
```

---

## ☁️ Cloud Deployment & Documentation

- **Cloud Deployment Guide**: See [`DEPLOYMENT.md`](DEPLOYMENT.md) and [`render.yaml`](render.yaml) to host the AI microservice on Hugging Face Spaces (Docker, 16 GB RAM free tier) and the Node.js backend + PWA frontend on Render.
- **Technical & Research Documentation**: See [`DOCUMENTATION.md`](DOCUMENTATION.md) for the system architecture diagram, dataset conversion details (`2,292` images across 59 classes merged into `litter`), model evaluation benchmarks, database schemas, and known limitations.

---

## 👨‍💻 Developer

**J Sujan**  
Computer Science Engineering Student | 2027

- GitHub: [https://github.com/Sujan-J](https://github.com/Sujan-J)
- LinkedIn: [https://www.linkedin.com/in/j-sujan-67ab232bb](https://www.linkedin.com/in/j-sujan-67ab232bb)

---

⭐ If you find this project useful, consider giving the repository a star.
