import express from 'express';
import bcrypt from 'bcryptjs';
import Student from '../models/Student.js';
import { requireAdmin } from '../middleware/auth.js';

const router = express.Router();

router.use(requireAdmin);

function isValidDescriptor(arr) {
    return (
        Array.isArray(arr) &&
        arr.length === 128 &&
        arr.every(v => typeof v === 'number' && Number.isFinite(v))
    );
}

function averageDescriptors(descriptors) {
    const dim = 128;
    const avg = new Array(dim).fill(0);
    for (const d of descriptors) {
        for (let i = 0; i < dim; i++) {
            avg[i] += d[i];
        }
    }
    for (let i = 0; i < dim; i++) {
        avg[i] /= descriptors.length;
    }
    return avg;
}

async function buildStudentPayload(body, { allowStudentId = false, existingStudent = null } = {}) {
    const payload = {};

    if (allowStudentId && typeof body.studentId === 'string') {
        payload.studentId = body.studentId.trim();
    }
    if (typeof body.name === 'string') {
        payload.name = body.name.trim();
    }
    if (typeof body.department === 'string') {
        payload.department = body.department.trim();
    }
    if (body.semester !== undefined) {
        const sem = Number(body.semester);
        if (!Number.isInteger(sem) || sem < 1 || sem > 12) {
            throw new Error('Semester must be an integer between 1 and 12.');
        }
        payload.semester = sem;
    }
    if (typeof body.email === 'string') {
        payload.email = body.email.trim().toLowerCase();
    }
    if (typeof body.phone === 'string') {
        payload.phone = body.phone.trim();
    }
    if (typeof body.password === 'string' && body.password.trim()) {
        if (body.password.trim().length < 6) {
            throw new Error('Student portal password must be at least 6 characters.');
        }
        payload.password = await bcrypt.hash(body.password.trim(), 10);
    }
    if (body.faceConsentGiven !== undefined) {
        payload.faceConsentGiven = Boolean(body.faceConsentGiven);
    }
    if (body.faceEnrollmentSource !== undefined) {
        if (!['webcam', 'photo', null].includes(body.faceEnrollmentSource)) {
            throw new Error('Invalid faceEnrollmentSource.');
        }
        payload.faceEnrollmentSource = body.faceEnrollmentSource;
    }

    const enrollingFace = body.faceDescriptors !== undefined || body.faceDescriptor !== undefined;
    if (enrollingFace) {
        const hasConsent = payload.faceConsentGiven === true || existingStudent?.faceConsentGiven === true;
        const clearingFace =
            (Array.isArray(body.faceDescriptors) && body.faceDescriptors.length === 0) ||
            (Array.isArray(body.faceDescriptor) && body.faceDescriptor.length === 0);

        if (!clearingFace && !hasConsent) {
            throw new Error('Biometric face enrollment requires student consent (faceConsentGiven: true).');
        }
    }

    if (body.faceDescriptors !== undefined) {
        if (!Array.isArray(body.faceDescriptors) || body.faceDescriptors.length > 5) {
            throw new Error('faceDescriptors must be an array of at most 5 face samples.');
        }
        if (body.faceDescriptors.length === 0) {
            payload.faceDescriptors = [];
            payload.faceDescriptor = [];
            payload.faceEnrolledAt = null;
        } else {
            for (const sample of body.faceDescriptors) {
                if (!isValidDescriptor(sample)) {
                    throw new Error('Each face descriptor sample must be an array of 128 numbers.');
                }
            }
            payload.faceDescriptors = body.faceDescriptors;
            payload.faceDescriptor = averageDescriptors(body.faceDescriptors);
            payload.faceEnrolledAt = new Date();
        }
    } else if (body.faceDescriptor !== undefined) {
        if (!Array.isArray(body.faceDescriptor)) {
            throw new Error('faceDescriptor must be empty or an array of 128 numbers.');
        }
        if (body.faceDescriptor.length === 0) {
            payload.faceDescriptor = [];
            payload.faceDescriptors = [];
            payload.faceEnrolledAt = null;
        } else {
            if (!isValidDescriptor(body.faceDescriptor)) {
                throw new Error('faceDescriptor must be empty or an array of 128 numbers.');
            }
            payload.faceDescriptor = body.faceDescriptor;
            payload.faceDescriptors = [body.faceDescriptor];
            payload.faceEnrolledAt = new Date();
        }
    }

    return payload;
}

// GET slim biometric face index for enrolled students (consent-verified only)
router.get('/face-index', async (req, res) => {
    try {
        const students = await Student.find({
            faceConsentGiven: true,
            $or: [
                { 'faceDescriptors.0': { $exists: true } },
                { 'faceDescriptor.0': { $exists: true } }
            ]
        })
            .select('studentId name department faceDescriptor faceDescriptors faceConsentGiven')
            .lean();

        res.json(students);
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
});

// GET all students (supports optional ?includeDescriptors=false&page=&limit=&search=)
router.get('/', async (req, res) => {
    try {
        const includeDescriptors = req.query.includeDescriptors !== 'false';
        const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
        const filter = {};

        if (search) {
            const safeRegex = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
            filter.$or = [
                { studentId: safeRegex },
                { name: safeRegex },
                { email: safeRegex },
                { department: safeRegex }
            ];
        }

        let query = Student.find(filter).sort({ createdAt: -1 });
        if (!includeDescriptors) {
            query = query.select('-faceDescriptor -faceDescriptors');
        }

        const hasPagination = req.query.page !== undefined || req.query.limit !== undefined;
        if (!hasPagination) {
            const students = await query.lean();
            return res.json(students);
        }

        const page = Math.max(1, parseInt(req.query.page, 10) || 1);
        const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 20));
        const skip = (page - 1) * limit;

        const [items, total] = await Promise.all([
            query.skip(skip).limit(limit).lean(),
            Student.countDocuments(filter)
        ]);

        return res.json({
            items,
            total,
            page,
            limit,
            totalPages: Math.max(1, Math.ceil(total / limit))
        });
    } catch (error) {
        res.status(500).json({
            message: error.message
        });
    }
});


// GET single student
router.get('/:studentId', async (req, res) => {
    try {
        const student = await Student.findOne({
            studentId: req.params.studentId
        });

        if (!student) {
            return res.status(404).json({
                message: 'Student not found'
            });
        }

        res.json(student);

    } catch (error) {
        res.status(500).json({
            message: error.message
        });
    }
});


// CREATE student
router.post('/', async (req, res) => {
    try {
        const payload = await buildStudentPayload(req.body || {}, { allowStudentId: true });
        const student = await Student.create(payload);
        const safeStudent = student.toObject();
        delete safeStudent.password;

        res.status(201).json(safeStudent);

    } catch (error) {

        // Duplicate USN
        if (error.code === 11000) {
            return res.status(400).json({
                message: 'Student ID / USN already exists.'
            });
        }

        res.status(400).json({
            message: error.message
        });
    }
});


// UPDATE student
router.put('/:studentId', async (req, res) => {

    try {
        const existingStudent = await Student.findOne({ studentId: req.params.studentId });
        if (!existingStudent) {
            return res.status(404).json({
                message: 'Student not found'
            });
        }

        const payload = await buildStudentPayload(req.body || {}, { existingStudent });

        if (Object.keys(payload).length === 0) {
            return res.status(400).json({
                message: 'No valid student fields provided for update.'
            });
        }

        const student = await Student.findOneAndUpdate(
            {
                studentId: req.params.studentId
            },
            { $set: payload },
            {
                new: true,
                runValidators: true
            }
        );

        if (!student) {
            return res.status(404).json({
                message: 'Student not found'
            });
        }

        res.json(student);

    } catch (error) {

        res.status(400).json({
            message: error.message
        });
    }
});


// DELETE student
router.delete('/:studentId', async (req, res) => {

    try {

        const student = await Student.findOneAndDelete({
            studentId: req.params.studentId
        });

        if (!student) {
            return res.status(404).json({
                message: 'Student not found'
            });
        }

        res.json({
            message: 'Student deleted successfully',
            studentId: req.params.studentId
        });

    } catch (error) {

        res.status(500).json({
            message: error.message
        });
    }
});


export default router;