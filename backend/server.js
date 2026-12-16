
import express from 'express';
import cors from 'cors';
import morgan from 'morgan';
import dotenv from 'dotenv';
import axios from 'axios';
import { spawn } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load environment variables FIRST (works regardless of current working directory)
dotenv.config({ path: path.join(__dirname, '.env') });

const app = express();
app.set('trust proxy', 1);
const PORT = process.env.PORT || 5000;

// Import environment-dependent modules AFTER dotenv
const { default: connectDB } = await import('./config/db.js');
const { default: studentRoutes } = await import('./routes/students.js');
const { default: violationRoutes } = await import('./routes/violations.js');
const { default: authRoutes } = await import('./routes/auth.js');
const { default: cameraRoutes } = await import('./routes/cameras.js');
const { default: appealRoutes } = await import('./routes/appeals.js');
const { default: notificationRoutes } = await import('./routes/notifications.js');
const { default: studentPortalRoutes } = await import('./routes/studentPortal.js');
const { default: eventRoutes } = await import('./routes/events.js');
const { default: authMiddleware } = await import('./middleware/auth.js');
const {
  securityHeaders,
  createCorsOptionsDelegate,
  createRateLimiter
} = await import('./middleware/security.js');

app.disable('x-powered-by');
app.use(securityHeaders);
app.use(cors(createCorsOptionsDelegate()));
app.use(express.json({ limit: '10mb' }));
app.use(morgan('dev'));

const apiLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxAttempts: Math.max(60, Number(process.env.API_RATE_LIMIT_MAX || 300)),
  message: 'Too many API requests. Please slow down.'
});
app.use('/api', apiLimiter);

app.use(
    '/uploads',
    authMiddleware,
    express.static(path.join(__dirname, '../uploads')),
    (req, res) => {
      res.status(404).json({ message: 'Evidence file not found.' });
    }
);

app.get('/api/health', (req, res) => {
  res.json({
    ok: true,
    app: 'GreenEye',
    message: 'Backend is running'
  });
});

// Public login route
app.use('/api/auth', authRoutes);

// Protected API routes
app.use('/api/students', authMiddleware, studentRoutes);
app.use('/api/violations', authMiddleware, violationRoutes);
app.use('/api/cameras', authMiddleware, cameraRoutes);
app.use('/api/appeals', authMiddleware, appealRoutes);
app.use('/api/notifications', authMiddleware, notificationRoutes);
app.use('/api/student', authMiddleware, studentPortalRoutes);
app.use('/api/events', authMiddleware, eventRoutes);

app.use(express.static(path.join(__dirname, '../frontend')));

app.use('/api', (req, res) => {
  res.status(404).json({
    message: 'API route not found.'
  });
});

app.get('/{*splat}', (req, res) => {
  res.sendFile(path.join(__dirname, '../frontend/index.html'));
});

let aiChildProcess = null;

async function ensureAIServiceRunning() {
  if (process.env.AUTO_START_AI === 'false') {
    return;
  }

  const aiUrl = (process.env.AI_SERVICE_URL || 'http://127.0.0.1:8000').replace(/\/$/, '');
  try {
    await axios.get(`${aiUrl}/health`, { timeout: 1500 });
    console.log(`AI service already running at ${aiUrl}`);
    return;
  } catch {
    // Not running yet — start locally if AI_SERVICE_URL points to localhost
  }

  let parsedUrl;
  try {
    parsedUrl = new URL(aiUrl);
  } catch {
    return;
  }

  if (!['127.0.0.1', 'localhost'].includes(parsedUrl.hostname)) {
    return;
  }

  const aiDir = path.join(__dirname, '../ai-service');
  const uvicornBin = process.platform === 'win32'
    ? path.join(aiDir, 'venv', 'Scripts', 'uvicorn.exe')
    : path.join(aiDir, 'venv', 'bin', 'uvicorn');

  if (!fs.existsSync(uvicornBin)) {
    console.warn(`AI uvicorn not found at ${uvicornBin} — skipping auto-start.`);
    return;
  }

  const aiPort = parsedUrl.port || '8000';
  console.log(`Starting GreenEye AI service on http://127.0.0.1:${aiPort}...`);

  aiChildProcess = spawn(
    uvicornBin,
    ['api:app', '--app-dir', aiDir, '--host', '127.0.0.1', '--port', String(aiPort)],
    {
      cwd: aiDir,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true
    }
  );

  aiChildProcess.stdout?.on('data', chunk => {
    const line = chunk.toString().trim();
    if (line) console.log(`[AI] ${line}`);
  });

  aiChildProcess.stderr?.on('data', chunk => {
    const line = chunk.toString().trim();
    if (line) console.log(`[AI] ${line}`);
  });

  aiChildProcess.on('exit', code => {
    if (code !== null && code !== 0) {
      console.warn(`[AI] Process exited with code ${code}`);
    }
    aiChildProcess = null;
  });
}

function stopAIService() {
  if (aiChildProcess && !aiChildProcess.killed) {
    aiChildProcess.kill();
    aiChildProcess = null;
  }
}

process.on('SIGINT', () => {
  stopAIService();
  process.exit(0);
});

process.on('SIGTERM', () => {
  stopAIService();
  process.exit(0);
});

process.on('exit', stopAIService);

async function start() {
  if (!process.env.JWT_SECRET) {
    console.error('JWT_SECRET environment variable is required.');
    process.exit(1);
  }

  if (process.env.MONGODB_URI) {
    await connectDB();
  } else {
    console.log('MONGODB_URI not set — running without database connection.');
  }

  await ensureAIServiceRunning();

  app.listen(PORT, () => {
    console.log(`GreenEye running at http://localhost:${PORT}`);
    const nets = os.networkInterfaces();
    for (const iface of Object.values(nets)) {
      for (const addr of iface || []) {
        if (addr.family === 'IPv4' && !addr.internal) {
          console.log(`Phone / LAN access: http://${addr.address}:${PORT}`);
        }
      }
    }
  });
}

start();
