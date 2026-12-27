import express from 'express';
import crypto from 'crypto';
import multer from 'multer';
import Violation from '../models/Violation.js';
import Student from '../models/Student.js';
import Camera from '../models/Camera.js';
import { requireAdmin } from '../middleware/auth.js';
import { isTestModeEnabled } from '../middleware/security.js';
import { generateUpiPaymentPayload, getDefaultFineAmount } from '../services/upiService.js';
import {
  notifyViolationApproved,
  notifyFineIssued,
  notifyPaymentConfirmed
} from '../services/emailService.js';
import { detectLitter, detectLitterVideo } from '../services/aiService.js';
import { publishEvent } from '../services/eventBus.js';
import {
  imageUpload,
  checkUpload,
  videoUpload,
  computeFileSha256,
  cleanupTempFile,
  destroyCloudinaryAsset,
  uploadImageEvidence,
  uploadVideoEvidence,
  escapeCsvCell
} from '../services/mediaService.js';

const router = express.Router();
router.use(requireAdmin);

const OBJECT_ID_REGEX = /^[a-fA-F0-9]{24}$/;

function generateViolationId(prefix = 'GV') {
  return `${prefix}-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
}

function getHighestConfidence(detections) {
  return Math.max(
    0,
    ...(Array.isArray(detections) ? detections : []).map(d => Number(d.confidence) || 0)
  );
}

async function resolveCameraContext(cameraIdRaw, fallbackLocation) {
  const cameraId =
    typeof cameraIdRaw === 'string' && cameraIdRaw.trim() ? cameraIdRaw.trim() : null;
  if (!cameraId) {
    return { cameraId: null, location: fallbackLocation };
  }
  const camera = await Camera.findOne({ cameraId });
  if (!camera) {
    return { cameraId, location: fallbackLocation };
  }
  return { cameraId: camera.cameraId, location: camera.location };
}

async function resolveVerifiedStudentId(rawStudentId) {
  const candidate =
    typeof rawStudentId === 'string' && rawStudentId.trim() ? rawStudentId.trim() : null;
  if (!candidate) return null;
  const student = await Student.findOne({ studentId: candidate });
  return student ? student.studentId : null;
}

export const DUPLICATE_MEDIA_WINDOW_MS = 5 * 60 * 1000;
const REJECTED_VIOLATION_STATUSES = ['Rejected Violation', 'Rejected'];

export function buildDuplicateQueryFilter({
  mediaHash,
  suggestedStudentId = null,
  mediaWindowMs = DUPLICATE_MEDIA_WINDOW_MS,
  now = Date.now()
}) {
  const duplicateClauses = [];
  if (mediaHash) {
    duplicateClauses.push(
      mediaWindowMs
        ? { mediaHash, createdAt: { $gte: new Date(now - mediaWindowMs) } }
        : { mediaHash }
    );
  }

  if (suggestedStudentId) {
    const cooldownSince = new Date(now - 30 * 1000);
    duplicateClauses.push(
      { studentId: suggestedStudentId, createdAt: { $gte: cooldownSince } },
      { suggestedStudentId, createdAt: { $gte: cooldownSince } }
    );
  }

  if (!duplicateClauses.length) {
    return null;
  }

  return {
    isTest: { $ne: true },
    status: { $nin: REJECTED_VIOLATION_STATUSES },
    $or: duplicateClauses
  };
}

export async function findRecentDuplicate({
  mediaHash,
  suggestedStudentId = null,
  mediaWindowMs = DUPLICATE_MEDIA_WINDOW_MS,
  now = Date.now()
}) {
  const filter = buildDuplicateQueryFilter({
    mediaHash,
    suggestedStudentId,
    mediaWindowMs,
    now
  });
  if (!filter) return null;

  return Violation.findOne(filter).sort({ createdAt: -1 });
}

export function validateViolationMutationGuard(violation, nextStatus = null) {
  if (!violation) {
    return { ok: false, statusCode: 404, message: 'Violation not found.' };
  }
  if (violation.isTest) {
    return { ok: false, statusCode: 403, message: 'Test records cannot be modified via this endpoint.' };
  }
  if (violation.paymentStatus === 'Paid' && nextStatus !== null && nextStatus !== violation.status) {
    return {
      ok: false,
      statusCode: 409,
      message: 'Cannot change review status or fine after payment has been marked Paid.'
    };
  }
  return { ok: true };
}

function buildViolationQueryFilter(query = {}) {
  const filter = { isTest: { $ne: true } };

  if (typeof query.status === 'string' && query.status.trim() && query.status !== 'All') {
    const status = query.status.trim();
    if (status === 'Pending Admin Review') {
      filter.status = { $in: ['Pending Admin Review', 'Suspected Littering', 'Pending Review'] };
    } else if (status === 'Confirmed Violation') {
      filter.status = { $in: ['Confirmed Violation', 'Approved', 'Reviewed', 'Paid'] };
    } else if (status === 'Rejected Violation') {
      filter.status = { $in: ['Rejected Violation', 'Rejected'] };
    } else {
      filter.status = status;
    }
  }

  if (typeof query.type === 'string' && query.type.trim()) {
    filter.type = query.type.trim();
  }

  if (typeof query.search === 'string' && query.search.trim()) {
    const safeRegex = new RegExp(query.search.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    filter.$or = [
      { violationId: safeRegex },
      { studentId: safeRegex },
      { suggestedStudentId: safeRegex },
      { location: safeRegex },
      { cameraId: safeRegex }
    ];
  }

  if (query.startDate || query.endDate) {
    filter.createdAt = {};
    if (query.startDate) {
      const start = new Date(`${query.startDate}T00:00:00`);
      if (!Number.isNaN(start.getTime())) filter.createdAt.$gte = start;
    }
    if (query.endDate) {
      const end = new Date(`${query.endDate}T00:00:00`);
      if (!Number.isNaN(end.getTime())) {
        end.setDate(end.getDate() + 1);
        filter.createdAt.$lt = end;
      }
    }
    if (Object.keys(filter.createdAt).length === 0) {
      delete filter.createdAt;
    }
  }

  return filter;
}

router.get('/', async (req, res) => {
  try {
    const filter = buildViolationQueryFilter(req.query);
    const hasPagination = req.query.page !== undefined || req.query.limit !== undefined;

    if (!hasPagination) {
      const violations = await Violation.find(filter).sort({ createdAt: -1 });
      return res.json(violations);
    }

    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 20));
    const skip = (page - 1) * limit;

    const [items, total] = await Promise.all([
      Violation.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit),
      Violation.countDocuments(filter)
    ]);

    return res.json({
      items,
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit))
    });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

router.post('/', async (req, res) => {
  try {
    const body = req.body || {};
    const verifiedStudentId = await resolveVerifiedStudentId(body.studentId);
    if (body.studentId && !verifiedStudentId) {
      return res.status(400).json({ message: 'Provided studentId does not match any registered student.' });
    }
    const { cameraId, location } = await resolveCameraContext(
      body.cameraId,
      typeof body.location === 'string' && body.location.trim() ? body.location.trim() : 'College Campus'
    );

    const allowedCreateStatuses = [
      'Suspected Littering',
      'Pending Admin Review',
      'Confirmed Violation',
      'Rejected Violation',
      'Pending Review',
      'Reviewed',
      'Approved',
      'Rejected'
    ];

    const violation = await Violation.create({
      violationId: generateViolationId('GV'),
      studentId: verifiedStudentId,
      studentAssociationStatus: verifiedStudentId ? 'Verified by Admin' : 'Unidentified',
      cameraId,
      type: typeof body.type === 'string' && body.type.trim() ? body.type.trim() : 'Littering',
      location,
      confidence: Number.isFinite(Number(body.confidence)) ? Number(body.confidence) : 0,
      evidenceImage: typeof body.evidenceImage === 'string' ? body.evidenceImage.trim() : '',
      status: allowedCreateStatuses.includes(body.status) ? body.status : 'Pending Admin Review',
      fineGenerated: false,
      fineAmount: 0
    });

    publishEvent('violation:created', {
      violationId: violation.violationId,
      status: violation.status,
      location: violation.location
    });

    res.status(201).json(violation);
  } catch (e) {
    res.status(400).json({ message: e.message });
  }
});

router.get('/test-records', async (req, res) => {
  try {
    if (!isTestModeEnabled()) {
      return res.status(403).json({ success: false, message: 'Safe test mode is disabled.' });
    }
    const records = await Violation.find({ isTest: true }).sort({ createdAt: -1 });
    res.json(records);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

router.delete('/test-records/:id', async (req, res) => {
  try {
    if (!isTestModeEnabled()) {
      return res.status(403).json({ success: false, message: 'Test mode is disabled.' });
    }
    if (!OBJECT_ID_REGEX.test(req.params.id)) {
      return res.status(400).json({ message: 'Invalid test record ID.' });
    }
    const record = await Violation.findOneAndDelete({ _id: req.params.id, isTest: true });
    if (!record) {
      return res.status(404).json({ message: 'Test record not found.' });
    }
    res.json({ success: true, message: 'Test record deleted successfully.' });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

router.post('/analyze-test', imageUpload.single('file'), async (req, res) => {
  let cloudinaryPublicId = null;

  try {
    if (!isTestModeEnabled()) {
      return res.status(403).json({ success: false, message: 'Safe test mode is disabled.' });
    }
    if (!req.file) {
      return res.status(400).json({ success: false, message: 'Please upload a sample image.' });
    }

    const result = await detectLitter(req.file.path);
    if (!result.litterDetected) {
      return res.json({
        success: true,
        testMode: true,
        litterDetected: false,
        databaseWrite: false,
        fineGenerated: false,
        message: 'No litter detected in test image.',
        aiResult: result
      });
    }

    const cloudinaryResult = await uploadImageEvidence(req.file.path, 'greeneye/test-evidence');
    cloudinaryPublicId = cloudinaryResult.public_id;

    return res.json({
      success: true,
      testMode: true,
      litterDetected: true,
      confidence: getHighestConfidence(result.detections),
      evidenceUploaded: true,
      evidenceUrl: cloudinaryResult.secure_url,
      databaseWrite: false,
      fineGenerated: false,
      message: 'Safe test completed successfully.',
      aiResult: result
    });
  } catch (error) {
    console.error('Safe test error:', error);
    await destroyCloudinaryAsset(cloudinaryPublicId);
    return res.status(500).json({
      success: false,
      testMode: true,
      message: 'Safe test failed. Check backend logs.'
    });
  } finally {
    cleanupTempFile(req.file?.path);
  }
});

router.post('/analyze-test-save', imageUpload.single('file'), async (req, res) => {
  let cloudinaryPublicId = null;

  try {
    if (!isTestModeEnabled()) {
      return res.status(403).json({ success: false, message: 'Safe test mode is disabled.' });
    }
    if (!req.file) {
      return res.status(400).json({ success: false, message: 'Please upload a sample image.' });
    }

    const result = await detectLitter(req.file.path);
    if (!result.litterDetected) {
      return res.json({
        success: true,
        testMode: true,
        litterDetected: false,
        databaseWrite: false,
        fineGenerated: false,
        message: 'No litter detected. No test record created.'
      });
    }

    const highestConfidence = getHighestConfidence(result.detections);
    const cloudResult = await uploadImageEvidence(req.file.path, 'greeneye/test-evidence');
    cloudinaryPublicId = cloudResult.public_id;

    const testViolation = await Violation.create({
      violationId: generateViolationId('GV-TEST'),
      studentId: null,
      type: 'Test Litter Detection',
      location: 'GreenEye Test Environment',
      confidence: highestConfidence,
      evidenceImage: cloudResult.secure_url,
      isTest: true,
      testLabel: 'YOLO-Cloudinary-MongoDB Integration Test',
      status: 'Pending Review',
      fineAmount: 0,
      paymentStatus: 'Unpaid',
      paidAt: null
    });

    return res.status(201).json({
      success: true,
      testMode: true,
      litterDetected: true,
      evidenceUploaded: true,
      databaseWrite: true,
      fineGenerated: false,
      message: 'Safe test record saved successfully.',
      aiResult: result,
      violation: testViolation
    });
  } catch (error) {
    console.error('Safe MongoDB test error:', error);
    await destroyCloudinaryAsset(cloudinaryPublicId);
    return res.status(500).json({
      success: false,
      testMode: true,
      message: 'Safe test record creation failed.'
    });
  } finally {
    cleanupTempFile(req.file?.path);
  }
});

router.post('/analyze', imageUpload.single('file'), async (req, res) => {
  let cloudinaryPublicId = null;

  try {
    if (!req.file) {
      return res.status(400).json({ message: 'Image file is required' });
    }

    const result = await detectLitter(req.file.path);
    const suggestedStudentId = await resolveVerifiedStudentId(
      req.body.suggestedStudentId || req.body.studentId
    );
    const { cameraId, location } = await resolveCameraContext(req.body.cameraId, 'College Campus');

    if (!result.litterDetected) {
      return res.json({
        success: true,
        litterDetected: false,
        message: 'No litter detected',
        aiResult: result
      });
    }

    const mediaHash = await computeFileSha256(req.file.path);
    const recentViolation = await findRecentDuplicate({
      mediaHash,
      suggestedStudentId,
      mediaWindowMs: 5 * 60 * 1000
    });

    if (recentViolation) {
      return res.json({
        success: true,
        litterDetected: true,
        duplicate: true,
        message: 'Recent violation already recorded for this incident.',
        violation: recentViolation
      });
    }

    const highestConfidence = getHighestConfidence(result.detections);
    const cloudinaryResult = await uploadImageEvidence(req.file.path, 'greeneye/evidence');
    cloudinaryPublicId = cloudinaryResult.public_id;

    const violation = await Violation.create({
      violationId: generateViolationId('GV'),
      studentId: null,
      suggestedStudentId,
      studentAssociationStatus: suggestedStudentId ? 'Suggested (Face Match)' : 'Unidentified',
      cameraId,
      mediaHash,
      type: req.body.eventType === 'suspected_littering' ? 'Suspected Littering' : 'Littering',
      location,
      confidence: highestConfidence,
      evidenceImage: cloudinaryResult.secure_url,
      evidenceImagePublicId: cloudinaryPublicId,
      status: 'Pending Admin Review',
      fineGenerated: false,
      fineAmount: 0
    });

    publishEvent('violation:created', {
      violationId: violation.violationId,
      status: violation.status,
      location: violation.location,
      suggestedStudentId: violation.suggestedStudentId
    });

    res.status(201).json({
      success: true,
      litterDetected: true,
      aiResult: result,
      violation
    });
  } catch (e) {
    console.error('AI analysis error:', e);
    await destroyCloudinaryAsset(cloudinaryPublicId);
    res.status(500).json({ message: 'Image analysis failed. Check backend logs.' });
  } finally {
    cleanupTempFile(req.file?.path);
  }
});

router.patch('/:id/status', async (req, res) => {
  try {
    if (!OBJECT_ID_REGEX.test(req.params.id)) {
      return res.status(400).json({ message: 'Invalid violation ID.' });
    }

    const { status } = req.body;
    const allowedStatuses = [
      'Suspected Littering',
      'Pending Admin Review',
      'Pending Review',
      'Reviewed',
      'Rejected Violation',
      'Rejected'
    ];

    if (!allowedStatuses.includes(status)) {
      return res.status(400).json({
        message: 'Invalid status or use PATCH /:id/review to confirm violation and issue a fine.'
      });
    }

    const existing = await Violation.findById(req.params.id);
    const guard = validateViolationMutationGuard(existing, status);
    if (!guard.ok) {
      return res.status(guard.statusCode).json({ message: guard.message });
    }

    existing.status = status;
    if (status === 'Rejected Violation' || status === 'Rejected') {
      existing.fineAmount = 0;
      existing.fineGenerated = false;
      existing.studentAssociationStatus = 'Rejected';
    }
    const violation = await existing.save();

    publishEvent('violation:updated', {
      violationId: violation.violationId,
      status: violation.status
    });

    res.json(violation);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

router.patch('/:id/review', async (req, res) => {
  try {
    if (!OBJECT_ID_REGEX.test(req.params.id)) {
      return res.status(400).json({ message: 'Invalid violation ID.' });
    }

    const { decision, studentId, fineAmount, reviewNotes } = req.body || {};
    if (!['Confirmed Violation', 'Rejected Violation'].includes(decision)) {
      return res.status(400).json({
        message: 'decision must be "Confirmed Violation" or "Rejected Violation".'
      });
    }

    const violation = await Violation.findById(req.params.id);
    const guard = validateViolationMutationGuard(violation, decision);
    if (!guard.ok) {
      return res.status(guard.statusCode).json({ message: guard.message });
    }

    const reviewer = req.user.email || req.user.id;

    if (decision === 'Rejected Violation') {
      violation.status = 'Rejected Violation';
      violation.fineAmount = 0;
      violation.fineGenerated = false;
      violation.studentAssociationStatus = 'Rejected';
      violation.reviewedBy = reviewer;
      violation.reviewedAt = new Date();
      violation.reviewNotes = typeof reviewNotes === 'string' ? reviewNotes.trim() : '';
      await violation.save();

      publishEvent('violation:updated', {
        violationId: violation.violationId,
        status: violation.status
      });

      return res.json({ success: true, violation });
    }

    const candidateStudentId =
      typeof studentId === 'string' && studentId.trim()
        ? studentId.trim()
        : (violation.studentId || violation.suggestedStudentId || '');

    if (!candidateStudentId) {
      return res.status(400).json({
        message: 'A verified studentId is required to confirm a violation and issue a fine.'
      });
    }

    const student = await Student.findOne({ studentId: candidateStudentId });
    if (!student) {
      return res.status(404).json({
        message: `Registered student "${candidateStudentId}" not found.`
      });
    }

    const resolvedFine =
      fineAmount !== undefined && fineAmount !== '' ? Number(fineAmount) : getDefaultFineAmount();

    if (!Number.isFinite(resolvedFine) || resolvedFine <= 0) {
      return res.status(400).json({ message: 'fineAmount must be a positive number.' });
    }

    violation.studentId = student.studentId;
    violation.studentAssociationStatus = 'Verified by Admin';
    violation.status = 'Confirmed Violation';
    violation.fineAmount = resolvedFine;
    violation.fineGenerated = true;
    violation.reviewedBy = reviewer;
    violation.reviewedAt = new Date();
    violation.reviewNotes = typeof reviewNotes === 'string' ? reviewNotes.trim() : '';

    await violation.save();

    const approvalEmail = await notifyViolationApproved(student, violation);
    const fineEmail = await notifyFineIssued(student, violation);

    publishEvent('violation:updated', {
      violationId: violation.violationId,
      status: violation.status,
      studentId: violation.studentId,
      fineAmount: violation.fineAmount
    });

    return res.json({
      success: true,
      violation,
      notifications: { approvalEmail, fineEmail }
    });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

router.get('/:id/payment-qr', async (req, res) => {
  try {
    if (!OBJECT_ID_REGEX.test(req.params.id)) {
      return res.status(400).json({ message: 'Invalid violation ID.' });
    }

    const violation = await Violation.findById(req.params.id);
    if (!violation || violation.isTest) {
      return res.status(404).json({ message: 'Violation not found.' });
    }
    if (!violation.fineGenerated || violation.fineAmount <= 0) {
      return res.status(400).json({ message: 'No active fine issued for this violation.' });
    }

    const qrPayload = await generateUpiPaymentPayload(violation);
    res.json(qrPayload);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

router.get('/export/csv', async (req, res) => {
  try {
    const violations = await Violation.find({ isTest: { $ne: true } }).sort({ createdAt: -1 });

    const rows = violations.map(v =>
      [
        v.violationId,
        v.studentId || v.suggestedStudentId || 'Unidentified',
        v.studentAssociationStatus || 'Unidentified',
        v.cameraId || '-',
        v.type,
        v.location,
        v.confidence,
        v.eventTimestampSeconds ?? '-',
        v.fineAmount,
        v.paymentStatus || 'Unpaid',
        v.paymentReference || '-',
        v.status,
        v.evidenceImage,
        v.evidenceVideo || '-',
        v.createdAt
      ]
        .map(escapeCsvCell)
        .join(',')
    );

    const csv = [
      'Violation ID,Student ID,Association Status,Camera ID,Type,Location,Confidence,Timestamp (s),Fine,Payment Status,Payment Ref,Status,Evidence Image,Evidence Video,Created At',
      ...rows
    ].join('\n');

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="greeneye-violations-report.csv"');
    res.send('\uFEFF' + csv);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

router.post('/analyze-video', videoUpload.single('file'), async (req, res) => {
  let cloudinaryImagePublicId = null;
  let cloudinaryVideoPublicId = null;

  try {
    if (!req.file) {
      return res.status(400).json({ message: 'Video file is required' });
    }

    const mediaHash = await computeFileSha256(req.file.path);
    const suggestedStudentId = await resolveVerifiedStudentId(
      req.body.suggestedStudentId || req.body.studentId
    );
    const { cameraId, location } = await resolveCameraContext(req.body.cameraId, 'Uploaded Video');

    const allowDuplicate =
      req.body.allowDuplicate === 'true' || req.body.allowDuplicate === true;

    const duplicateViolation = allowDuplicate
      ? null
      : await findRecentDuplicate({
          mediaHash,
          suggestedStudentId,
          mediaWindowMs: DUPLICATE_MEDIA_WINDOW_MS
        });

    if (duplicateViolation) {
      return res.json({
        success: true,
        eventDetected: true,
        litterDetected: true,
        duplicate: true,
        message: 'Duplicate video or recent violation already recorded.',
        violation: duplicateViolation
      });
    }

    const requireBaseline =
      req.body.liveBaselineCleared !== 'true' && req.body.requireBaseline !== 'false';
    const result = await detectLitterVideo(req.file.path, { requireBaseline });

    if (!result.eventDetected) {
      return res.json({
        success: true,
        eventDetected: false,
        litterDetected: result.litterDetected,
        message:
          result.eventReason ||
          (result.litterDetected
            ? 'No confirmed littering event occurred (no new persistent litter).'
            : 'No new littering event detected in this video.'),
        aiResult: result
      });
    }

    const cloudinaryImageResult = await uploadImageEvidence(
      `data:image/jpeg;base64,${result.evidenceImageBase64}`,
      'greeneye/evidence'
    );
    cloudinaryImagePublicId = cloudinaryImageResult.public_id;

    let evidenceVideoUrl = '';
    try {
      const cloudinaryVideoResult = await uploadVideoEvidence(
        req.file.path,
        'greeneye/video-evidence'
      );
      cloudinaryVideoPublicId = cloudinaryVideoResult.public_id;
      evidenceVideoUrl = cloudinaryVideoResult.secure_url || '';
    } catch (videoUploadErr) {
      console.warn(
        'Video evidence upload failed; continuing with annotated image evidence:',
        videoUploadErr.message
      );
    }

    const violation = await Violation.create({
      violationId: generateViolationId('GV'),
      studentId: null,
      suggestedStudentId,
      studentAssociationStatus: suggestedStudentId ? 'Suggested (Face Match)' : 'Unidentified',
      cameraId,
      mediaHash,
      type: 'Suspected Littering',
      location,
      confidence: result.highestConfidence || 0,
      eventTimestampSeconds: result.detectedAtSeconds ?? null,
      personDetected: Boolean(result.personDetected),
      personCount: Number(result.personCount || 0),
      associationEvidence: result.eventReason || '',
      evidenceImage: cloudinaryImageResult.secure_url,
      evidenceImagePublicId: cloudinaryImagePublicId,
      evidenceVideo: evidenceVideoUrl,
      evidenceVideoPublicId: cloudinaryVideoPublicId,
      status: 'Pending Admin Review',
      fineGenerated: false,
      fineAmount: 0
    });

    publishEvent('violation:created', {
      violationId: violation.violationId,
      status: violation.status,
      location: violation.location,
      suggestedStudentId: violation.suggestedStudentId
    });

    res.status(201).json({
      success: true,
      eventDetected: true,
      litterDetected: true,
      detectedAtSeconds: result.detectedAtSeconds,
      aiResult: result,
      violation
    });
  } catch (error) {
    console.error('Video analysis error:', error);
    await destroyCloudinaryAsset(cloudinaryImagePublicId, 'image');
    await destroyCloudinaryAsset(cloudinaryVideoPublicId, 'video');

    const safeClientMessage =
      error.message?.includes('AI detection') ||
      error.message?.includes('Unable to open video') ||
      error.message?.includes('rejected the uploaded file')
        ? error.message
        : 'Video analysis failed. Check backend logs.';

    res.status(500).json({ message: safeClientMessage });
  } finally {
    cleanupTempFile(req.file?.path);
  }
});

// Admin can also attach a client-side face-match suggestion after receiving video candidate crops
router.patch('/:id/suggest-student', async (req, res) => {
  try {
    if (!OBJECT_ID_REGEX.test(req.params.id)) {
      return res.status(400).json({ message: 'Invalid violation ID.' });
    }
    const studentId = await resolveVerifiedStudentId(req.body?.suggestedStudentId);
    if (!studentId) {
      return res.status(404).json({ message: 'Suggested student not found.' });
    }
    const violation = await Violation.findById(req.params.id);
    if (!violation || violation.isTest) {
      return res.status(404).json({ message: 'Violation not found.' });
    }
    if (violation.studentId) {
      return res.status(409).json({ message: 'Violation already has a verified student.' });
    }
    violation.suggestedStudentId = studentId;
    violation.studentAssociationStatus = 'Suggested (Face Match)';
    await violation.save();
    res.json({ success: true, violation });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

router.patch('/:id/payment', async (req, res) => {
  try {
    if (!OBJECT_ID_REGEX.test(req.params.id)) {
      return res.status(400).json({ message: 'Invalid violation ID.' });
    }

    const { paymentStatus, paymentReference } = req.body || {};
    if (!['Unpaid', 'Paid'].includes(paymentStatus)) {
      return res.status(400).json({ message: 'Invalid payment status' });
    }

    const existing = await Violation.findById(req.params.id);
    if (!existing) {
      return res.status(404).json({ message: 'Violation not found' });
    }
    if (existing.isTest) {
      return res.status(403).json({ message: 'Test records cannot receive payments.' });
    }

    if (paymentStatus === 'Paid') {
      if (
        !['Confirmed Violation', 'Approved', 'Reviewed', 'Paid'].includes(existing.status) ||
        Number(existing.fineAmount) <= 0
      ) {
        return res.status(400).json({
          message: 'Fine can only be paid after admin confirmation and fine generation.'
        });
      }
      if (existing.paymentStatus === 'Paid') {
        return res.status(409).json({
          message: 'Payment has already been recorded for this violation.'
        });
      }
    }

    existing.paymentStatus = paymentStatus;
    existing.paidAt = paymentStatus === 'Paid' ? new Date() : null;
    existing.paymentReference =
      paymentStatus === 'Paid'
        ? typeof paymentReference === 'string' && paymentReference.trim()
          ? paymentReference.trim()
          : `MANUAL-${Date.now()}`
        : '';
    existing.paymentVerifiedBy = paymentStatus === 'Paid' ? req.user.email || req.user.id : null;
    if (paymentStatus === 'Paid' && existing.paymentClaimStatus === 'Submitted') {
      existing.paymentClaimStatus = 'Verified';
    }

    const violation = await existing.save();

    let notification = null;
    if (paymentStatus === 'Paid' && violation.studentId) {
      const student = await Student.findOne({ studentId: violation.studentId });
      if (student) {
        notification = await notifyPaymentConfirmed(student, violation);
      }
    }

    publishEvent('payment:updated', {
      violationId: violation.violationId,
      paymentStatus: violation.paymentStatus,
      paymentReference: violation.paymentReference
    });

    res.json({
      ...violation.toObject(),
      notification
    });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

// Admin verifies or rejects a student-submitted UPI UTR payment claim
router.patch('/:id/payment-claim', async (req, res) => {
  try {
    if (!OBJECT_ID_REGEX.test(req.params.id)) {
      return res.status(400).json({ message: 'Invalid violation ID.' });
    }
    const { action } = req.body || {};
    if (!['Verified', 'Rejected'].includes(action)) {
      return res.status(400).json({ message: 'action must be "Verified" or "Rejected".' });
    }

    const existing = await Violation.findById(req.params.id);
    if (!existing || existing.isTest) {
      return res.status(404).json({ message: 'Violation not found.' });
    }
    if (existing.paymentClaimStatus !== 'Submitted') {
      return res.status(409).json({ message: 'No pending student payment claim on this violation.' });
    }

    if (action === 'Rejected') {
      existing.paymentClaimStatus = 'Rejected';
      await existing.save();
      publishEvent('payment:updated', {
        violationId: existing.violationId,
        paymentClaimStatus: 'Rejected'
      });
      return res.json({ success: true, violation: existing });
    }

    existing.paymentClaimStatus = 'Verified';
    existing.paymentStatus = 'Paid';
    existing.paidAt = new Date();
    existing.paymentReference = existing.paymentClaimReference || `UTR-${Date.now()}`;
    existing.paymentVerifiedBy = req.user.email || req.user.id;
    await existing.save();

    let notification = null;
    if (existing.studentId) {
      const student = await Student.findOne({ studentId: existing.studentId });
      if (student) {
        notification = await notifyPaymentConfirmed(student, existing);
      }
    }

    publishEvent('payment:updated', {
      violationId: existing.violationId,
      paymentStatus: existing.paymentStatus,
      paymentClaimStatus: 'Verified'
    });

    return res.json({ success: true, violation: existing, notification });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

router.get('/analytics/summary', async (req, res) => {
  try {
    const [summary] = await Violation.aggregate([
      { $match: { isTest: { $ne: true } } },
      {
        $group: {
          _id: null,
          totalViolations: { $sum: 1 },
          pendingReview: {
            $sum: {
              $cond: [
                { $in: ['$status', ['Pending Admin Review', 'Suspected Littering', 'Pending Review']] },
                1,
                0
              ]
            }
          },
          reviewed: {
            $sum: {
              $cond: [
                { $in: ['$status', ['Confirmed Violation', 'Reviewed', 'Approved', 'Paid']] },
                1,
                0
              ]
            }
          },
          totalFines: { $sum: '$fineAmount' },
          paidFines: {
            $sum: {
              $cond: [{ $eq: ['$paymentStatus', 'Paid'] }, '$fineAmount', 0]
            }
          },
          unpaidFines: {
            $sum: {
              $cond: [{ $ne: ['$paymentStatus', 'Paid'] }, '$fineAmount', 0]
            }
          }
        }
      }
    ]);

    res.json(
      summary || {
        totalViolations: 0,
        pendingReview: 0,
        reviewed: 0,
        totalFines: 0,
        paidFines: 0,
        unpaidFines: 0
      }
    );
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

router.post('/check-litter', checkUpload.single('file'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ message: 'Image file is required' });
    }
    const result = await detectLitter(req.file.path);
    res.json({
      success: true,
      litterDetected: result.litterDetected,
      confidence: getHighestConfidence(result.detections)
    });
  } catch (error) {
    res.status(500).json({ message: error.message });
  } finally {
    cleanupTempFile(req.file?.path);
  }
});

router.use((error, req, res, next) => {
  if (error instanceof multer.MulterError) {
    return res.status(400).json({ message: error.message });
  }
  if (error) {
    return res.status(400).json({ message: error.message || 'Invalid upload request.' });
  }
  next();
});

export default router;
