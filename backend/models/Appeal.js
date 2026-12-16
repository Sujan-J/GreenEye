import mongoose from 'mongoose';

const appealSchema = new mongoose.Schema(
  {
    appealId: {
      type: String,
      required: true,
      unique: true
    },
    violationObjectId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Violation',
      required: true,
      index: true
    },
    violationId: {
      type: String,
      required: true,
      index: true
    },
    studentId: {
      type: String,
      required: true,
      index: true
    },
    reason: {
      type: String,
      required: true,
      trim: true
    },
    evidenceNote: {
      type: String,
      default: '',
      trim: true
    },
    status: {
      type: String,
      enum: ['Pending', 'Under Review', 'Approved', 'Rejected'],
      default: 'Pending',
      index: true
    },
    adminDecision: {
      type: String,
      default: '',
      trim: true
    },
    reviewedBy: {
      type: String,
      default: null
    },
    reviewedAt: {
      type: Date,
      default: null
    }
  },
  { timestamps: true }
);

export default mongoose.model('Appeal', appealSchema);
