import express from 'express';
import Appeal from '../models/Appeal.js';
import Violation from '../models/Violation.js';
import Student from '../models/Student.js';
import { requireAdmin } from '../middleware/auth.js';
import { notifyAppealDecision } from '../services/emailService.js';
import { publishEvent } from '../services/eventBus.js';

const router = express.Router();
const OBJECT_ID_REGEX = /^[a-fA-F0-9]{24}$/;

export function validateAppealTransition(appeal, nextStatus, violation) {
  if (['Approved', 'Rejected'].includes(appeal.status)) {
    return { ok: false, statusCode: 409, message: `Appeal has already been finalized as ${appeal.status}.` };
  }
  if (nextStatus === 'Approved' && violation?.paymentStatus === 'Paid') {
    return {
      ok: false,
      statusCode: 409,
      message: 'Cannot approve appeal and cancel fine because this violation is already marked Paid.'
    };
  }
  return { ok: true };
}

// Admin: list all appeals enriched with violation evidence & student name
router.get('/', requireAdmin, async (req, res) => {
  try {
    const hasPagination = req.query.page !== undefined || req.query.limit !== undefined;
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 20));

    let query = Appeal.find().sort({ createdAt: -1 });
    if (hasPagination) {
      query = query.skip((page - 1) * limit).limit(limit);
    }

    const [appeals, total] = await Promise.all([
      query,
      hasPagination ? Appeal.countDocuments() : Promise.resolve(0)
    ]);
    const violationIds = appeals.map(a => a.violationObjectId).filter(Boolean);
    const studentIds = [...new Set(appeals.map(a => a.studentId).filter(Boolean))];

    const [violations, students] = await Promise.all([
      Violation.find({ _id: { $in: violationIds } }),
      Student.find({ studentId: { $in: studentIds } })
    ]);

    const vMap = new Map(violations.map(v => [v._id.toString(), v]));
    const sMap = new Map(students.map(s => [s.studentId, s]));

    const enriched = appeals.map(a => {
      const v = vMap.get(a.violationObjectId?.toString());
      const s = sMap.get(a.studentId);
      return {
        ...a.toObject(),
        studentName: s?.name || a.studentId,
        violation: v
          ? {
              _id: v._id,
              violationId: v.violationId,
              type: v.type,
              location: v.location,
              cameraId: v.cameraId,
              fineAmount: v.fineAmount,
              status: v.status,
              paymentStatus: v.paymentStatus,
              evidenceImage: v.evidenceImage,
              evidenceVideo: v.evidenceVideo,
              createdAt: v.createdAt
            }
          : null
      };
    });

    if (hasPagination) {
      return res.json({
        items: enriched,
        total,
        page,
        limit,
        totalPages: Math.max(1, Math.ceil(total / limit))
      });
    }

    res.json(enriched);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

// Admin: update appeal decision
router.patch('/:id/decision', requireAdmin, async (req, res) => {
  try {
    if (!OBJECT_ID_REGEX.test(req.params.id)) {
      return res.status(400).json({ message: 'Invalid appeal ID.' });
    }

    const { status, adminDecision } = req.body || {};
    const allowed = ['Under Review', 'Approved', 'Rejected'];

    if (!allowed.includes(status)) {
      return res.status(400).json({
        message: 'Status must be Under Review, Approved, or Rejected.'
      });
    }

    if ((status === 'Approved' || status === 'Rejected') && (!adminDecision || !String(adminDecision).trim())) {
      return res.status(400).json({
        message: 'Administrative decision note is required when approving or rejecting.'
      });
    }

    const appeal = await Appeal.findById(req.params.id);
    if (!appeal) {
      return res.status(404).json({ message: 'Appeal not found.' });
    }

    const violation = await Violation.findById(appeal.violationObjectId);
    const transition = validateAppealTransition(appeal, status, violation);
    if (!transition.ok) {
      return res.status(transition.statusCode).json({ message: transition.message });
    }

    appeal.status = status;
    appeal.adminDecision = typeof adminDecision === 'string' ? adminDecision.trim() : appeal.adminDecision;
    appeal.reviewedBy = req.user.email || req.user.id;
    appeal.reviewedAt = new Date();
    await appeal.save();

    if (violation && status === 'Approved') {
      violation.status = 'Rejected Violation';
      violation.fineAmount = 0;
      violation.fineGenerated = false;
      violation.studentAssociationStatus = 'Rejected';
      violation.reviewNotes = `Appeal approved: ${appeal.adminDecision}`;
      await violation.save();
    }

    const student = await Student.findOne({ studentId: appeal.studentId });
    let notification = null;
    if (student && violation && (status === 'Approved' || status === 'Rejected')) {
      notification = await notifyAppealDecision(student, violation, appeal);
    }

    publishEvent('appeal:updated', {
      appealId: appeal.appealId,
      violationId: appeal.violationId,
      studentId: appeal.studentId,
      status: appeal.status
    });

    res.json({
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
