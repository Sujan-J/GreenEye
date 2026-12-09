# GreenEye – 24/7 Cloud Deployment Guide (Access Anywhere on iPhone, Android & Laptop)

Because MongoDB Atlas and Cloudinary are already hosted in the cloud, deploying `ai-service/` and `backend/` gives you a permanent HTTPS URL that works anywhere—even when your laptop is shut down.

---

## Recommended Free Architecture

| Service | Host | Why |
|---|---|---|
| **AI Service (`ai-service/`)** | **Hugging Face Spaces (Docker, Free Tier)** | Gives **16 GB RAM** free (512 MB free Node hosts are too small for PyTorch + YOLO26). |
| **Backend + Frontend (`backend/` + `frontend/`)** | **Render (Node.js Free Tier)** | Serves the PWA (`/` and `/student.html`) over HTTPS with ~80 MB RAM usage. |

---

## Step 1: Deploy AI Service on Hugging Face Spaces (Free)

1. Create a free account at https://huggingface.co and click **New Space**.
2. Choose:
   * **Space name**: `greeneye-ai`
   * **Space SDK**: **Docker** -> **Blank**
   * **Hardware**: CPU basic (free, 16 GB RAM)
3. Upload these files from `ai-service/` into that Space:
   * `ai-service/Dockerfile`
   * `ai-service/.dockerignore`
   * `ai-service/requirements.txt`
   * `ai-service/api.py`
   * `ai-service/yolo26n.pt`
   * `ai-service/models/greeneye_litter.pt` (inside `models/` folder)
4. Wait for the Space to build and show **Running**.
5. Test `https://<your-username>-greeneye-ai.hf.space/health` in your browser — it should return `{"ok": true, "service": "GreenEye AI", ...}`.

*(That URL `https://<your-username>-greeneye-ai.hf.space` is your `AI_SERVICE_URL`.)*

---

## Step 2: Push Your GreenEye Repo to GitHub

Push this repository to your GitHub account (ensure `backend/.env` stays ignored—never commit secrets).

---

## Step 3: Deploy Backend + Frontend on Render (Free)

1. Go to https://render.com -> **New +** -> **Blueprint** (uses `render.yaml`) or **Web Service** connected to your GitHub repo.
2. If creating manually:
   * **Root Directory**: `backend`
   * **Build Command**: `npm install`
   * **Start Command**: `npm start`
   * **Health Check Path**: `/api/health`
3. Add these **Environment Variables** in Render (copy values from your local `backend/.env`):
   * `NODE_ENV` = `production`
   * `AUTO_START_AI` = `false`
   * `AI_SERVICE_URL` = `https://<your-username>-greeneye-ai.hf.space`
   * `MONGODB_URI` = *(your MongoDB Atlas URI)*
   * `JWT_SECRET` = *(your secret)*
   * `ADMIN_EMAIL` = *(your admin email)*
   * `ADMIN_PASSWORD` = *(your admin password)*
   * `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`
   * `ENABLE_GREENEYE_TEST_MODE` = `true`
   * `DEFAULT_FINE_AMOUNT` = `100`
   * `UPI_ID` / `UPI_PAYEE_NAME` *(optional)*
   * `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` *(optional, for live emails)*
4. Deploy! Render gives you a permanent HTTPS URL like `https://greeneye-app.onrender.com`.

---

## Step 4: Open & Install on iPhone / Android / Laptop

1. Open `https://greeneye-app.onrender.com` in **iPhone Safari**, **Android Chrome**, or **Laptop Chrome/Edge**.
2. On **iPhone Safari**: tap **Share (`□↑`) -> Add to Home Screen** (both PWA and live iPhone camera work because it is HTTPS!).
3. On **Android / Laptop**: tap **📲 Install App**.

> **Note on Free-Tier Cold Starts**: Free Render and Hugging Face Spaces sleep after inactivity; the first request after sleep can take ~30–60 seconds to wake up.
