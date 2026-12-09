import mongoose from 'mongoose';
const studentSchema = new mongoose.Schema({
  studentId: { type: String, required: true, unique: true, trim: true },
  name: { type: String, required: true, trim: true },
  department: { type: String, default: 'CSE' },
  semester: { type: Number, default: 7 },
  email: { type: String, required: true, trim: true, lowercase: true },
  phone: { type: String, default: '' },
  password: { type: String, select: false, default: null },
  role: { type: String, default: 'student', enum: ['student'] },
  faceDescriptor: { type: [Number], default: [] },
  faceDescriptors: { type: [[Number]], default: [] },
  faceConsentGiven: { type: Boolean, default: false },
  faceEnrolledAt: { type: Date, default: null },
  faceEnrollmentSource: { type: String, enum: ['webcam', 'photo', null], default: null }
}, { timestamps: true });
export default mongoose.model('Student', studentSchema);
