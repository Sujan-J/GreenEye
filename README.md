# 🌱 GreenEye – AI Anti-Littering Surveillance System

An AI-powered campus surveillance system that detects littering incidents, captures annotated image and video evidence, supports consent-based face recognition assistance, and manages admin verification, UPI QR fine payments, student appeals, and email notifications.

## ✨ Implemented Features

- 🤖 **YOLO26 Litter & Person Detection** (`ai-service/models/greeneye_litter.pt` + `yolo26n.pt` person detection & ByteTrack tracking)
- 🎬 **Video Event Baseline Detection** (adaptive time-based sampling, clear-baseline check, ByteTrack person association, candidate face crops, and Cloudinary archival; plus async `/jobs/detect-video` queue)
- 📸 **Live Camera Surveillance** (baseline check, single-blob reuse, dynamic face re-identification, camera heartbeats, SHA-256 & 30s cooldown deduplication, and real-time SSE alerts)
- 👤 **Consent-Based Face Enrollment** (live webcam capture and multi-photo upload with `face-api.js`, slim `/api/students/face-index` matching, ambiguity-margin rejection, and admin verification requirement)
- ⚖️ **Admin Review & Student Appeals** (`Pending Admin Review` -> `Confirmed Violation` / `Rejected Violation`, paid-record mutation guards, student portal modal appeals with evidence notes, and password management)
- 💰 **Fine, UPI QR & UTR Claim Tracking** (fines generated only after admin approval; UPI QR generation, student UTR submission, and admin one-click UTR verification)
- 🔒 **Hardened Security & Automated Tests** (security headers, CORS allowlist, TTL-evicting rate limiters, HTML-escaped email logs, `AI_SERVICE_API_KEY` support, `node:test` + Python `unittest` suites)

## 🛠️ Technologies Used

| Component | Technology |
|---|---|
| Frontend | HTML, CSS, JavaScript, Chart.js, `face-api.js` |
| Backend | Node.js, Express.js, JWT, `bcryptjs`, `multer`, `nodemailer`, `qrcode` |
| Database | MongoDB, Mongoose |
| Evidence Storage | Cloudinary (annotated JPEG + video evidence) |
| AI Service | Python, FastAPI, Uvicorn, Ultralytics YOLO26, OpenCV |

## 🚀 Startup Commands

### Option 1: One-Click Launch (Recommended — Windows)
* **Laptop**: Double-click [Start-GreenEye.bat](file:///c:/Users/jsuja/OneDrive/Desktop/GreenEye/Start-GreenEye.bat) (automatically starts both the AI Service and Backend, and opens `http://localhost:5000`).
* **Laptop + iPhone/Android (HTTPS)**: Double-click [Start-GreenEye-Phone-HTTPS.bat](file:///c:/Users/jsuja/OneDrive/Desktop/GreenEye/Start-GreenEye-Phone-HTTPS.bat) (starts GreenEye + Cloudflare HTTPS tunnel for mobile Safari/Chrome & phone camera).

### Option 2: Single Terminal Command
```powershell
npm start
```
(`node backend/server.js` loads `backend/.env` and automatically starts the Python AI service on port `8000` if it is not already running.)

### Option 3: Automated Tests
```powershell
cd backend; npm test
cd ..; ai-service\venv\Scripts\python.exe -m unittest discover -s ai-service\tests -v
```
