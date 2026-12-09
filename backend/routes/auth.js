import express from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import Admin from '../models/Admin.js';
import Student from '../models/Student.js';
import authMiddleware from '../middleware/auth.js';

const router = express.Router();

const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const MAX_LOGIN_ATTEMPTS = 15;
const loginAttempts = new Map();

function isLoginRateLimited(ip) {
  const now = Date.now();
  const entry = loginAttempts.get(ip);

  if (!entry || now - entry.windowStart > LOGIN_WINDOW_MS) {
    return false;
  }

  return entry.count >= MAX_LOGIN_ATTEMPTS;
}

function recordFailedLogin(ip) {
  const now = Date.now();
  const entry = loginAttempts.get(ip);

  if (!entry || now - entry.windowStart > LOGIN_WINDOW_MS) {
    loginAttempts.set(ip, { count: 1, windowStart: now });
  } else {
    entry.count += 1;
  }
}

// Admin or Student Login
router.post('/login', async (req, res) => {
  try {
    const clientIp = req.ip || req.socket?.remoteAddress || 'unknown';

    if (isLoginRateLimited(clientIp)) {
      return res.status(429).json({
        message: 'Too many login attempts. Please try again later.'
      });
    }

    const { email, identifier, password } = req.body || {};
    const loginId = typeof identifier === 'string' && identifier.trim()
      ? identifier.trim()
      : (typeof email === 'string' ? email.trim() : '');

    if (!loginId || typeof password !== 'string' || !password) {
      return res.status(400).json({
        message: 'Email/Student ID and password are required.'
      });
    }

    const normalized = loginId.toLowerCase();

    // 1. Check Admin account first
    const admin = await Admin.findOne({ email: normalized }).select('+password');
    if (admin) {
      const isMatch = await bcrypt.compare(password, admin.password);
      if (!isMatch) {
        recordFailedLogin(clientIp);
        return res.status(401).json({ message: 'Invalid credentials.' });
      }

      loginAttempts.delete(clientIp);

      const token = jwt.sign(
        {
          id: admin._id.toString(),
          email: admin.email,
          role: admin.role
        },
        process.env.JWT_SECRET,
        { expiresIn: '8h' }
      );

      return res.json({
        message: 'Login successful.',
        token,
        user: {
          id: admin._id.toString(),
          email: admin.email,
          role: admin.role
        },
        admin: {
          email: admin.email,
          role: admin.role
        }
      });
    }

    // 2. Check Student account (by email or studentId)
    const student = await Student.findOne({
      $or: [{ email: normalized }, { studentId: loginId }]
    }).select('+password');

    if (!student || !student.password) {
      recordFailedLogin(clientIp);
      return res.status(401).json({
        message: 'Invalid email/ID or password.'
      });
    }

    const isStudentMatch = await bcrypt.compare(password, student.password);
    if (!isStudentMatch) {
      recordFailedLogin(clientIp);
      return res.status(401).json({
        message: 'Invalid email/ID or password.'
      });
    }

    loginAttempts.delete(clientIp);

    const token = jwt.sign(
      {
        id: student._id.toString(),
        studentId: student.studentId,
        email: student.email,
        name: student.name,
        role: 'student'
      },
      process.env.JWT_SECRET,
      { expiresIn: '8h' }
    );

    return res.json({
      message: 'Login successful.',
      token,
      user: {
        id: student._id.toString(),
        studentId: student.studentId,
        email: student.email,
        name: student.name,
        role: 'student'
      }
    });
  } catch (error) {
    console.error('Login error:', error.message);
    return res.status(500).json({
      message: 'Server error during login.'
    });
  }
});

router.get('/me', authMiddleware, (req, res) => {
  res.json({ user: req.user });
});

export default router;
