import express from 'express';
import Violation from '../models/Violation.js';
import Student from '../models/Student.js';
import Camera from '../models/Camera.js';
import { requireAdmin } from '../middleware/auth.js';
import {
  generateUpiPaymentPayload,
  getDefaultFineAmount
} from '../services/upiService.js';
import {
  notifyViolationApproved,
  notifyFineIssued,
  notifyPaymentConfirmed
} from '../services/emailService.js';
import multer from 'multer';
import { v2 as cloudinary } from 'cloudinary';
import {
  detectLitter,
  detectLitterVideo
} from '../services/aiService.js';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
const router = express.Router();

router.use(requireAdmin);

const OBJECT_ID_REGEX = /^[a-fA-F0-9]{24}$/;

function generateViolationId(prefix = 'GV') {
  return `${prefix}-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
}

function computeFileSha256(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', chunk => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', reject);
  });
}

function getHighestConfidence(detections) {
  return Math.max(
    0,
    ...(Array.isArray(detections) ? detections : [])
      .map(d => Number(d.confidence) || 0)
  );
}

function cleanupTempFile(filePath) {
  if (filePath) {
    fs.promises.unlink(filePath).catch(() => {});
  }
}

async function destroyCloudinaryAsset(publicId, resourceType = 'image') {
  if (!publicId) return;
  await cloudinary.uploader.destroy(publicId, { resource_type: resourceType }).catch(err => {
    console.error('Cloudinary asset cleanup failed:', err.message);
  });
}

async function resolveCameraContext(cameraIdRaw, fallbackLocation) {
  const cameraId = typeof cameraIdRaw === 'string' && cameraIdRaw.trim()
    ? cameraIdRaw.trim()
    : null;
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
  const candidate = typeof rawStudentId === 'string' && rawStudentId.trim()
    ? rawStudentId.trim()
    : null;
  if (!candidate) return null;
  const student = await Student.findOne({ studentId: candidate });
  return student ? student.studentId : null;
}

function escapeCsvCell(value) {
  let text = String(value ?? '');
  if (/^[\s]*[=+\-@\t\r]/.test(text)) {
    text = `'${text}`;
  }
  return `"${text.replace(/"/g, '""')}"`;
}

function imageFileFilter(req, file, cb) {
  const allowedExt = new Set(['.jpg', '.jpeg', '.png', '.webp', '.bmp']);
  const ext = path.extname(file.originalname || '').toLowerCase();
  if (file.mimetype?.startsWith('image/') || allowedExt.has(ext)) {
    cb(null, true);
  } else {
    cb(new Error('Only image files are allowed.'));
  }
}

function videoFileFilter(req, file, cb) {
  const allowedExt = new Set(['.mp4', '.mov', '.avi', '.mkv', '.webm']);
  const ext = path.extname(file.originalname || '').toLowerCase();
  if (file.mimetype?.startsWith('video/') || allowedExt.has(ext)) {
    cb(null, true);
  } else {
    cb(new Error('Only video files are allowed.'));
  }
}
cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET
});
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const uploadsDir = path.join(__dirname, '../../uploads');

fs.mkdirSync(uploadsDir, { recursive: true });

const videosDir = path.join(
  __dirname,
  '../../video-uploads'
);

fs.mkdirSync(videosDir, {
  recursive: true
});

const videoStorage = multer.diskStorage({
  destination: videosDir,

  filename: (req, file, cb) => {
    const extension =
      path.extname(file.originalname) || '.mp4';

    cb(
      null,
      `video-${Date.now()}${extension}`
    );
  }
});

const videoUpload = multer({
  storage: videoStorage,
  fileFilter: videoFileFilter,
  limits: {
    fileSize: 100 * 1024 * 1024
  }
});

const checksDir = path.join(
  __dirname,
  '../../temporary-checks'
);

fs.mkdirSync(checksDir, {
  recursive: true
});

const checkStorage = multer.diskStorage({
  destination: checksDir,

  filename: (req, file, cb) => {
    cb(
      null,
      `check-${Date.now()}.jpg`
    );
  }
});

const checkUpload = multer({
  storage: checkStorage,
  fileFilter: imageFileFilter,
  limits: {
    fileSize: 15 * 1024 * 1024
  }
});

const storage = multer.diskStorage({
  destination: uploadsDir,

  filename: (req, file, cb) => {
    const extension =
      path.extname(file.originalname) || '.jpg';

    cb(
      null,
      `evidence-${Date.now()}${extension}`
    );
  }
});

const upload = multer({
  storage: storage,
  fileFilter: imageFileFilter,
  limits: {
    fileSize: 15 * 1024 * 1024
  }
});
router.get('/', async (req, res) => {
  try {
    const violations = await Violation.find({
      isTest: { $ne: true }
    }).sort({ createdAt: -1 });

    res.json(violations);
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

    const payload = {
      violationId: generateViolationId('GV'),
      studentId: verifiedStudentId,
      studentAssociationStatus: verifiedStudentId ? 'Verified by Admin' : 'Unidentified',
      cameraId,
      type: typeof body.type === 'string' && body.type.trim() ? body.type.trim() : 'Littering',
      location,
      confidence: Number.isFinite(Number(body.confidence)) ? Number(body.confidence) : 0,
      evidenceImage: typeof body.evidenceImage === 'string' ? body.evidenceImage.trim() : '',
      status: ['Suspected Littering', 'Pending Admin Review', 'Confirmed Violation', 'Rejected Violation', 'Pending Review', 'Reviewed', 'Approved', 'Rejected'].includes(body.status)
        ? body.status
        : 'Pending Admin Review',
      fineGenerated: false,
      fineAmount: 0
    };

    const violation = await Violation.create(payload);
    res.status(201).json(violation);
  } catch (e) {
    res.status(400).json({ message: e.message });
  }
});

router.get('/test-records', async (req, res) => {
  try {
    if (process.env.ENABLE_GREENEYE_TEST_MODE !== 'true') {
        return res.status(403).json({
            success: false,
            message: 'Safe test mode is disabled.'
        });
    }

    const records = await Violation.find({
      isTest: true
    }).sort({ createdAt: -1 });

    res.json(records);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

// DELETE ONLY GREENEYE TEST RECORDS
router.delete('/test-records/:id', async (req, res) => {
    try {
        if (process.env.ENABLE_GREENEYE_TEST_MODE !== 'true')
       {
          return res.status(403).json({
              success: false,
              message: 'Test mode is disabled.'
          });
        }

        if (!OBJECT_ID_REGEX.test(req.params.id)) {
            return res.status(400).json({
                message: 'Invalid test record ID.'
            });
        }

        const record = await Violation.findOneAndDelete({
            _id: req.params.id,
            isTest: true
        });

        if (!record) {
            return res.status(404).json({
                message: 'Test record not found.'
            });
        }

        res.json({
            success: true,
            message: 'Test record deleted successfully.'
        });

    } catch (error) {
        res.status(500).json({
            message: error.message
        });
    }
});

// ==========================================
// GREENEYE SAFE TEST MODE
// No MongoDB violation records or fines
// ==========================================

router.post('/analyze-test', upload.single('file'), async (req, res) => {
  let cloudinaryPublicId = null;

  try {
    // Disable diagnostic endpoint in production or when test mode is disabled
    if (
      process.env.NODE_ENV === 'production' ||
      process.env.ENABLE_GREENEYE_TEST_MODE !== 'true'
    ) {
      return res.status(403).json({
        success: false,
        message: 'Safe test mode is disabled.'
      });
    }

    if (!req.file) {
      return res.status(400).json({
        success: false,
        message: 'Please upload a sample image.'
      });
    }

    // Step 1: Run YOLO detection
    const result = await detectLitter(req.file.path);

    // Step 2: If no litter is detected, return without uploading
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

    // Step 3: Upload evidence to a separate Cloudinary folder
    const cloudinaryResult = await cloudinary.uploader.upload(
      req.file.path,
      {
        folder: 'greeneye/test-evidence',
        resource_type: 'image'
      }
    );

    cloudinaryPublicId = cloudinaryResult.public_id;

    // Step 4: Return results WITHOUT creating a MongoDB record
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

    // Remove uploaded test asset if a later operation fails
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


// ==========================================
// GREENEYE SAFE MONGODB TEST RECORD
// Creates test records only. Never creates fines.
// ==========================================

router.post('/analyze-test-save', upload.single('file'), async (req, res) => {
  let cloudinaryPublicId = null;

  try {    
    // Require explicit test-mode permission
    if (process.env.ENABLE_GREENEYE_TEST_MODE !== 'true') {
        return res.status(403).json({
            success: false,
            message: 'Safe test mode is disabled.'
        });
    }

    if (!req.file) {
      return res.status(400).json({
        success: false,
        message: 'Please upload a sample image.'
      });
    }

    // 1. Run YOLO detection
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

    // 2. Calculate highest detection confidence
    const highestConfidence = getHighestConfidence(result.detections);

    // 3. Upload evidence to separate test folder
    const cloudResult = await cloudinary.uploader.upload(
      req.file.path,
      {
        folder: 'greeneye/test-evidence',
        resource_type: 'image'
      }
    );

    cloudinaryPublicId = cloudResult.public_id;

    // 4. Create an explicitly marked test record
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

    // 5. Return saved test record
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

    // Clean up Cloudinary image if database save failed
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

router.post('/analyze', upload.single('file'), async (req, res) => {
  let cloudinaryPublicId = null;

  try {

    // LINE 1: Check image
    if (!req.file) {
      return res.status(400).json({
        message: 'Image file is required'
      });
    }


    // LINE 2: Send image to Python AI
    const result = await detectLitter(req.file.path);

    const suggestedStudentId = await resolveVerifiedStudentId(
      req.body.suggestedStudentId || req.body.studentId
    );
    const { cameraId, location } = await resolveCameraContext(
      req.body.cameraId,
      'College Campus'
    );

    // LINE 3: If no litter is detected, don't create violation
    if (!result.litterDetected) {

      return res.json({
        success: true,
        litterDetected: false,
        message: 'No litter detected',
        aiResult: result
      });

    }

    const mediaHash = await computeFileSha256(req.file.path);

    // Prevent duplicate violations: same suggested/verified student within 30s or identical media within 5m
    const duplicateClauses = [
      { mediaHash, createdAt: { $gte: new Date(Date.now() - 5 * 60 * 1000) } }
    ];
    if (suggestedStudentId) {
      duplicateClauses.push(
        { studentId: suggestedStudentId, createdAt: { $gte: new Date(Date.now() - 30 * 1000) } },
        { suggestedStudentId, createdAt: { $gte: new Date(Date.now() - 30 * 1000) } }
      );
    }

    const recentViolation = await Violation.findOne({
      isTest: { $ne: true },
      $or: duplicateClauses
    }).sort({ createdAt: -1 });

    if (recentViolation) {
      return res.json({
        success: true,
        litterDetected: true,
        duplicate: true,
        message:
          'Recent violation already recorded for this incident.',
        violation: recentViolation
      });
    }

    // Maximum confidence from the returned YOLO detections.
    const highestConfidence = getHighestConfidence(result.detections);

    const cloudinaryResult = await cloudinary.uploader.upload(
      req.file.path,
      {
        folder: 'greeneye/evidence',
        resource_type: 'image'
      }
    );

    cloudinaryPublicId = cloudinaryResult.public_id;
    
    const violation = await Violation.create({
      violationId: generateViolationId('GV'),
      studentId: null,
      suggestedStudentId,
      studentAssociationStatus: suggestedStudentId ? 'Suggested (Face Match)' : 'Unidentified',
      cameraId,
      mediaHash,
    
      type:
        req.body.eventType ===
        'suspected_littering'
          ? 'Suspected Littering'
          : 'Littering',
    
      location,
    
      confidence: highestConfidence,
    
      evidenceImage: cloudinaryResult.secure_url,
      evidenceImagePublicId: cloudinaryResult.public_id,
    
      status: 'Pending Admin Review',
      fineGenerated: false,
      fineAmount: 0
    });

    // LINE 6: Return AI + violation information
    res.status(201).json({

      success: true,

      litterDetected: true,

      aiResult: result,

      violation: violation

    });


  } catch (e) {

    console.error(
      'AI analysis error:',
      e
    );

    await destroyCloudinaryAsset(cloudinaryPublicId);

    res.status(500).json({
      message: 'Image analysis failed. Check backend logs.'
    });

  } finally {
    cleanupTempFile(req.file?.path);
  }

});
router.patch('/:id/status', async (req, res) => {
  try {
    if (!OBJECT_ID_REGEX.test(req.params.id)) {
      return res.status(400).json({
        message: 'Invalid violation ID.'
      });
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
    if (!existing) {
      return res.status(404).json({
        message: 'Violation not found'
      });
    }

    if (existing.isTest) {
      return res.status(403).json({
        message: 'Test records cannot be reviewed via this endpoint.'
      });
    }

    existing.status = status;
    if (status === 'Rejected Violation' || status === 'Rejected') {
      existing.fineAmount = 0;
      existing.fineGenerated = false;
      existing.studentAssociationStatus = 'Rejected';
    }
    const violation = await existing.save();

    res.json(violation);

  } catch (error) {
    res.status(500).json({
      message: error.message
    });
  }
});

// Admin Review: Confirm violation + associate verified student + issue fine OR Reject violation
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
    if (!violation) {
      return res.status(404).json({ message: 'Violation not found.' });
    }

    if (violation.isTest) {
      return res.status(403).json({ message: 'Test records cannot be confirmed or fined.' });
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
      fineAmount !== undefined && fineAmount !== ''
        ? Number(fineAmount)
        : getDefaultFineAmount();

    if (!Number.isFinite(resolvedFine) || resolvedFine <= 0) {
      return res.status(400).json({
        message: 'fineAmount must be a positive number.'
      });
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

    return res.json({
      success: true,
      violation,
      notifications: { approvalEmail, fineEmail }
    });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

// Admin: generate UPI QR payload for any confirmed unpaid violation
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
    const violations = await Violation
      .find({ isTest: { $ne: true } })
      .sort({ createdAt: -1 });

    const rows = violations.map((v) => [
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
    ].map(escapeCsvCell).join(','));

    const csv = [
      'Violation ID,Student ID,Association Status,Camera ID,Type,Location,Confidence,Timestamp (s),Fine,Payment Status,Payment Ref,Status,Evidence Image,Evidence Video,Created At',
      ...rows
    ].join('\n');

    res.setHeader(
      'Content-Type',
      'text/csv; charset=utf-8'
    );

    res.setHeader(
      'Content-Disposition',
      'attachment; filename="greeneye-violations-report.csv"'
    );

    res.send('\uFEFF' + csv);

  } catch (error) {
    res.status(500).json({
      message: error.message
    });
  }
});

router.post(
  '/analyze-video',
  videoUpload.single('file'),
  async (req, res) => {
    let cloudinaryImagePublicId = null;
    let cloudinaryVideoPublicId = null;

    try {
      if (!req.file) {
        return res.status(400).json({
          message: 'Video file is required'
        });
      }

      const mediaHash = await computeFileSha256(req.file.path);
      const suggestedStudentId = await resolveVerifiedStudentId(
        req.body.suggestedStudentId || req.body.studentId
      );
      const { cameraId, location } = await resolveCameraContext(
        req.body.cameraId,
        'Uploaded Video'
      );

      // Prevent duplicate video uploads or rapid duplicate student violations
      const duplicateClauses = [{ mediaHash }];
      if (suggestedStudentId) {
        duplicateClauses.push(
          { studentId: suggestedStudentId, createdAt: { $gte: new Date(Date.now() - 30 * 1000) } },
          { suggestedStudentId, createdAt: { $gte: new Date(Date.now() - 30 * 1000) } }
        );
      }

      const duplicateViolation = await Violation.findOne({
        isTest: { $ne: true },
        $or: duplicateClauses
      }).sort({ createdAt: -1 });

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

      const requireBaseline = req.body.liveBaselineCleared !== 'true';
      const result = await detectLitterVideo(
        req.file.path,
        { requireBaseline }
      );

      if (!result.eventDetected) {
        return res.json({
          success: true,
          eventDetected: false,
          litterDetected: result.litterDetected,
          message: result.eventReason || (result.litterDetected
            ? 'No confirmed littering event occurred (no new persistent litter).'
            : 'No new littering event detected in this video.'),
          aiResult: result
        });
      }

      const cloudinaryImageResult =
        await cloudinary.uploader.upload(
          `data:image/jpeg;base64,${result.evidenceImageBase64}`,
          {
            folder: 'greeneye/evidence',
            resource_type: 'image'
          }
        );

      cloudinaryImagePublicId = cloudinaryImageResult.public_id;

      // Upload original video clip as evidence for genuine detected events
      let evidenceVideoUrl = '';
      try {
        const cloudinaryVideoResult = await cloudinary.uploader.upload(
          req.file.path,
          {
            folder: 'greeneye/video-evidence',
            resource_type: 'video'
          }
        );
        cloudinaryVideoPublicId = cloudinaryVideoResult.public_id;
        evidenceVideoUrl = cloudinaryVideoResult.secure_url || '';
      } catch (videoUploadErr) {
        console.warn('Video evidence upload failed; continuing with annotated image evidence:', videoUploadErr.message);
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

      res.status(201).json({
        success: true,
        eventDetected: true,
        litterDetected: true,
        detectedAtSeconds:
          result.detectedAtSeconds,
        aiResult: result,
        violation: violation
      });

    } catch (error) {
      console.error(
        'Video analysis error:',
        error
      );

      await destroyCloudinaryAsset(cloudinaryImagePublicId, 'image');
      await destroyCloudinaryAsset(cloudinaryVideoPublicId, 'video');

      const safeClientMessage =
        error.message?.includes('AI detection') ||
        error.message?.includes('Unable to open video') ||
        error.message?.includes('rejected the uploaded file')
          ? error.message
          : 'Video analysis failed. Check backend logs.';

      res.status(500).json({
        message: safeClientMessage
      });
    } finally {
      cleanupTempFile(req.file?.path);
    }
  }
);

router.patch(
  '/:id/payment',
  async (req, res) => {
    try {
      if (!OBJECT_ID_REGEX.test(req.params.id)) {
        return res.status(400).json({
          message: 'Invalid violation ID.'
        });
      }

      const { paymentStatus, paymentReference } = req.body || {};

      if (
        !['Unpaid', 'Paid'].includes(
          paymentStatus
        )
      ) {
        return res.status(400).json({
          message: 'Invalid payment status'
        });
      }

      const existing = await Violation.findById(req.params.id);
      if (!existing) {
        return res.status(404).json({
          message: 'Violation not found'
        });
      }
      if (existing.isTest) {
        return res.status(403).json({
          message: 'Test records cannot receive payments.'
        });
      }

      if (paymentStatus === 'Paid') {
        if (!['Confirmed Violation', 'Approved', 'Reviewed', 'Paid'].includes(existing.status) || Number(existing.fineAmount) <= 0) {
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
          ? (typeof paymentReference === 'string' && paymentReference.trim()
              ? paymentReference.trim()
              : `MANUAL-${Date.now()}`)
          : '';
      existing.paymentVerifiedBy = paymentStatus === 'Paid' ? (req.user.email || req.user.id) : null;

      const violation = await existing.save();

      let notification = null;
      if (paymentStatus === 'Paid' && violation.studentId) {
        const student = await Student.findOne({ studentId: violation.studentId });
        if (student) {
          notification = await notifyPaymentConfirmed(student, violation);
        }
      }

      res.json({
        ...violation.toObject(),
        notification
      });

    } catch (error) {
      res.status(500).json({
        message: error.message
      });
    }
  }
);

router.get(
  '/analytics/summary',
  async (req, res) => {
    try {
      const [summary] = await Violation.aggregate([
        {
          $match: {
            isTest: { $ne: true }
          }
        },
        {
          $group: {
            _id: null,

            totalViolations: {
              $sum: 1
            },

            pendingReview: {
              $sum: {
                $cond: [
                  {
                    $in: [
                      '$status',
                      ['Pending Admin Review', 'Suspected Littering', 'Pending Review']
                    ]
                  },
                  1,
                  0
                ]
              }
            },

            reviewed: {
              $sum: {
                $cond: [
                  {
                    $in: [
                      '$status',
                      ['Confirmed Violation', 'Reviewed', 'Approved', 'Paid']
                    ]
                  },
                  1,
                  0
                ]
              }
            },

            totalFines: {
              $sum: '$fineAmount'
            },

            paidFines: {
              $sum: {
                $cond: [
                  {
                    $eq: [
                      '$paymentStatus',
                      'Paid'
                    ]
                  },
                  '$fineAmount',
                  0
                ]
              }
            },

            unpaidFines: {
              $sum: {
                $cond: [
                  {
                    $ne: [
                      '$paymentStatus',
                      'Paid'
                    ]
                  },
                  '$fineAmount',
                  0
                ]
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
      res.status(500).json({
        message: error.message
      });
    }
  }
);

router.post(
  '/check-litter',
  checkUpload.single('file'),
  async (req, res) => {
    try {
      if (!req.file) {
        return res.status(400).json({
          message: 'Image file is required'
        });
      }

      const result = await detectLitter(
        req.file.path
      );

      res.json({
        success: true,
        litterDetected:
          result.litterDetected,
        confidence:
          getHighestConfidence(result.detections)
      });

    } catch (error) {
      res.status(500).json({
        message: error.message
      });

    } finally {
      cleanupTempFile(req.file?.path);
    }
  }
);

router.use((error, req, res, next) => {
  if (error instanceof multer.MulterError) {
    return res.status(400).json({
      message: error.message
    });
  }
  if (error) {
    return res.status(400).json({
      message: error.message || 'Invalid upload request.'
    });
  }
  next();
});

export default router;
