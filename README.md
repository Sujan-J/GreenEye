# 🌱 GreenEye – AI Anti-Littering Surveillance System

An AI-powered campus surveillance system that detects littering incidents, captures annotated image and video evidence, supports consent-based face recognition assistance, and manages admin verification, UPI QR fine payments, student appeals, and email notifications.

## ✨ Implemented Features

- 🤖 **YOLO26 Litter & Person Detection** (`ai-service/models/greeneye_litter.pt` + `yolo26n.pt` person detection)
- 🎬 **Video Event Baseline Detection** (distinguishes newly appearing litter from pre-existing stationary litter, annotates bounding boxes, and archives video + image evidence on Cloudinary)
- 📸 **Live Camera Surveillance** (baseline check, single-blob reuse, dynamic face re-identification, SHA-256 & 30s cooldown deduplication)
- 👤 **Consent-Based Face Enrollment** (live webcam capture and multi-photo upload with `face-api.js`, ambiguity-margin rejection, and admin verification requirement)
- ⚖️ **Admin Review & Student Appeals** (`Pending Admin Review` -> `Confirmed Violation` / `Rejected Violation`, student portal to accept or appeal with reason)
- 💰 **Fine & Manual UPI QR Payment Tracking** (fines generated only after admin approval; UPI QR generation and manual transaction reference tracking)
- ✉️ **Nodemailer Notifications & Audit Logs** (approval, fine, appeal submission, appeal decision, and payment confirmation)

## 🛠️ Technologies Used

| Component | Technology |
|---|---|
| Frontend | HTML, CSS, JavaScript, Chart.js, `face-api.js` |
| Backend | Node.js, Express.js, JWT, `bcryptjs`, `multer`, `nodemailer`, `qrcode` |
| Database | MongoDB, Mongoose |
| Evidence Storage | Cloudinary (annotated JPEG + video evidence) |
| AI Service | Python, FastAPI, Uvicorn, Ultralytics YOLO26, OpenCV |

## 🚀 Startup Commands

### 1. AI Service (Terminal 1)
```powershell
ai-service\venv\Scripts\uvicorn.exe api:app --app-dir ai-service --host 127.0.0.1 --port 8000
```

### 2. Backend & Frontend Server (Terminal 2)
```powershell
cd backend
npm start
```

Open `http://localhost:5000` in your browser. See [DOCUMENTATION.md](file:///c:/Users/jsuja/OneDrive/Desktop/GreenEye/DOCUMENTATION.md) for architecture, dataset, experimental metrics, and limitations.
