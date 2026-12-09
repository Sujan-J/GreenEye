
import express from 'express';
import cors from 'cors';
import morgan from 'morgan';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

// Load environment variables FIRST
dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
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
const { default: authMiddleware } = await import('./middleware/auth.js');

app.use(cors());
app.use(express.json({ limit: '10mb' }));
app.use(morgan('dev'));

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

app.use(express.static(path.join(__dirname, '../frontend')));

app.use('/api', (req, res) => {
  res.status(404).json({
    message: 'API route not found.'
  });
});

app.get('/{*splat}', (req, res) => {
  res.sendFile(path.join(__dirname, '../frontend/index.html'));
});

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

  app.listen(PORT, () => {
    console.log(`GreenEye running at http://localhost:${PORT}`);
  });
}

start();
