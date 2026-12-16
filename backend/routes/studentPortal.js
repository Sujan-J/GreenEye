import express from 'express';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import Student from '../models/Student.js';
import Violation from '../models/Violation.js';
import Appeal from '../models/Appeal.js';
import { requireStudent } from '../middleware/auth.js';
import { generateUpiPaymentPayload } from '../services/upiService.js';
import { notifyAppealSubmitted } from '../services/emailService.js';
import { publishEvent } from '../services/eventBus.js';

const router = express.Router();
const OBJECT_ID_REGEX = /^[a-fA-F0-9]{24}$/;

router.use(requireStudent);

// Student profile
router.get('/me', async (req, res) => {
  try {
    const student = await Student.findOne({ studentId: req.user.studentId }).select(
      '-faceDescriptor -faceDescriptors'
    );
    if (!student) {
      return res.status(404).json({ message: 'Student profile not found.' });
    }
    res.json(student);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

// Student changes own portal password
router.post('/change-password', async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body || {};
    if (typeof currentPassword !== 'string' || !currentPassword) {
      return res.status(400).json({ message: 'Current password is required.' });
    }
    if (typeof newPassword !== 'string' || newPassword.trim().length < 6) {
      return res.status(400).json({ message: 'New password must be at least 6 characters.' });
    }

    const student = await Student.findOne({ studentId: req.user.studentId }).select('+password');
    if (!student || !student.password) {
      return res.status(404).json({ message: 'Student password login is not configured.' });
    }

    const matches = await bcrypt.compare(currentPassword, student.password);
    if (!matches) {
      return res.status(401).json({ message: 'Current password is incorrect.' });
    }

    student.password = await bcrypt.hash(newPassword.trim(), 10);
    await student.save();

    res.json({ success: true, message: 'Password updated successfully.' });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

// Student's own violations & fines
router.get('/violations', async (req, res) => {
  try {
    const violations = await Violation.find({
      studentId: req.user.studentId,
      isTest: { $ne: true },
      status: {
        $in: [
          'Confirmed Violation',
          'Rejected Violation',
          'Approved',
          'Rejected',
          'Reviewed',
          'Paid'
        ]
      }
    }).sort({ createdAt: -1 });

    res.json(violations);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

// Student UPI QR code for own unpaid fine
router.get('/violations/:id/payment-qr', async (req, res) => {
  try {
    if (!OBJECT_ID_REGEX.test(req.params.id)) {
      return res.status(400).json({ message: 'Invalid violation ID.' });
    }

    const violation = await Violation.findOne({
      _id: req.params.id,
      studentId: req.user.studentId,
      isTest: { $ne: true }
    });

    if (!violation) {
      return res.status(404).json({ message: 'Violation not found for your account.' });
    }

    if (!violation.fineGenerated || violation.fineAmount <= 0) {
      return res.status(400).json({ message: 'No active fine is issued for this record.' });
    }

    const qrPayload = await generateUpiPaymentPayload(violation);
    res.json(qrPayload);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

// Student submits UPI UTR / transaction reference for admin verification
router.post('/violations/:id/payment-claim', async (req, res) => {
  try {
    if (!OBJECT_ID_REGEX.test(req.params.id)) {
      return res.status(400).json({ message: 'Invalid violation ID.' });
    }

    const { paymentReference, note } = req.body || {};
    const trimmedRef = typeof paymentReference === 'string' ? paymentReference.trim() : '';
    if (trimmedRef.length < 6 || trimmedRef.length > 64) {
      return res.status(400).json({
        message: 'Please enter a valid UPI transaction reference / UTR (6 to 64 characters).'
      });
    }

    const violation = await Violation.findOne({
      _id: req.params.id,
      studentId: req.user.studentId,
      isTest: { $ne: true }
    });

    if (!violation) {
      return res.status(404).json({ message: 'Violation not found for your account.' });
    }
    if (!violation.fineGenerated || violation.fineAmount <= 0) {
      return res.status(400).json({ message: 'No active fine is issued for this record.' });
    }
    if (violation.paymentStatus === 'Paid') {
      return res.status(409).json({ message: 'This fine is already marked Paid.' });
    }

    violation.paymentClaimStatus = 'Submitted';
    violation.paymentClaimReference = trimmedRef;
    violation.paymentClaimNote = typeof note === 'string' ? note.trim().slice(0, 200) : '';
    violation.paymentClaimedAt = new Date();
    await violation.save();

    publishEvent('payment:claimed', {
      violationId: violation.violationId,
      studentId: req.user.studentId,
      paymentClaimReference: trimmedRef
    });

    res.json({
      success: true,
      message: 'Payment reference submitted for admin verification.',
      violation
    });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

// Student accepts fine
router.post('/violations/:id/accept', async (req, res) => {
  try {
    if (!OBJECT_ID_REGEX.test(req.params.id)) {
      return res.status(400).json({ message: 'Invalid violation ID.' });
    }

    const violation = await Violation.findOne({
      _id: req.params.id,
      studentId: req.user.studentId,
      isTest: { $ne: true }
    });

    if (!violation) {
      return res.status(404).json({ message: 'Violation not found for your account.' });
    }

    if (violation.status !== 'Confirmed Violation' && violation.status !== 'Approved') {
      return res.status(400).json({ message: 'Only confirmed violations can be accepted.' });
    }

    violation.studentDecision = 'Accepted';
    await violation.save();

    res.json({ success: true, violation });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

// Student's own appeals
router.get('/appeals', async (req, res) => {
  try {
    const appeals = await Appeal.find({ studentId: req.user.studentId }).sort({ createdAt: -1 });
    res.json(appeals);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

// Student submits appeal (reject fine with mandatory reason + optional evidence note)
router.post('/appeals', async (req, res) => {
  try {
    const { violationObjectId, reason, evidenceNote } = req.body || {};

    if (!violationObjectId || !OBJECT_ID_REGEX.test(String(violationObjectId))) {
      return res.status(400).json({ message: 'Valid violationObjectId is required.' });
    }

    if (typeof reason !== 'string' || reason.trim().length < 5) {
      return res.status(400).json({
        message: 'A clear appeal reason (at least 5 characters) is required.'
      });
    }

    const violation = await Violation.findOne({
      _id: violationObjectId,
      studentId: req.user.studentId,
      isTest: { $ne: true }
    });

    if (!violation) {
      return res.status(404).json({
        message: 'Violation not found or does not belong to your account.'
      });
    }

    if (violation.paymentStatus === 'Paid') {
      return res.status(400).json({
        message: 'Cannot appeal a violation that is already marked Paid.'
      });
    }

    const existingAppeal = await Appeal.findOne({
      violationObjectId: violation._id,
      studentId: req.user.studentId,
      status: { $in: ['Pending', 'Under Review'] }
    });

    if (existingAppeal) {
      return res.status(409).json({
        message: 'An active appeal already exists for this violation.',
        appeal: existingAppeal
      });
    }

    const appeal = await Appeal.create({
      appealId: `AP-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
      violationObjectId: violation._id,
      violationId: violation.violationId,
      studentId: req.user.studentId,
      reason: reason.trim(),
      evidenceNote: typeof evidenceNote === 'string' ? evidenceNote.trim().slice(0, 500) : '',
      status: 'Pending'
    });

    violation.studentDecision = 'Appealed';
    await violation.save();

    const student = await Student.findOne({ studentId: req.user.studentId });
    const notification = await notifyAppealSubmitted(
      process.env.ADMIN_EMAIL,
      student || { studentId: req.user.studentId, name: req.user.name || req.user.studentId },
      violation,
      appeal
    );

    publishEvent('appeal:created', {
      appealId: appeal.appealId,
      violationId: violation.violationId,
      studentId: req.user.studentId
    });

    res.status(201).json({
      success: true,
      appeal,
      violation,
      notification
    });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

export default router;
