
import mongoose from 'mongoose';

const violationSchema = new mongoose.Schema({
  violationId: {
    type: String,
    required: true,
    unique: true
  },

  studentId: {
    type: String,
    default: null,
    index: true
  },

  suggestedStudentId: {
    type: String,
    default: null
  },

  studentAssociationStatus: {
    type: String,
    enum: ['Unidentified', 'Suggested (Face Match)', 'Verified by Admin', 'Rejected'],
    default: 'Unidentified'
  },

  cameraId: {
    type: String,
    default: null,
    index: true
  },

  type: {
    type: String,
    default: 'Littering'
  },

  location: {
    type: String,
    default: 'College Campus'
  },

  confidence: {
    type: Number,
    default: 0
  },

  eventTimestampSeconds: {
    type: Number,
    default: null
  },

  personDetected: {
    type: Boolean,
    default: false
  },

  personCount: {
    type: Number,
    default: 0
  },

  associationEvidence: {
    type: String,
    default: ''
  },

  evidenceImage: {
    type: String,
    default: ''
  },

  evidenceImagePublicId: {
    type: String,
    default: null
  },

  evidenceVideo: {
    type: String,
    default: ''
  },

  evidenceVideoPublicId: {
    type: String,
    default: null
  },

  // Distinguish test records from real records
  isTest: {
    type: Boolean,
    default: false,
    index: true
  },

  testLabel: {
    type: String,
    default: null
  },

  status: {
    type: String,
    enum: [
      'Suspected Littering',
      'Pending Admin Review',
      'Confirmed Violation',
      'Rejected Violation',
      'Pending Review',
      'Reviewed',
      'Approved',
      'Rejected',
      'Paid'
    ],
    default: 'Pending Admin Review',
    index: true
  },

  fineGenerated: {
    type: Boolean,
    default: false
  },

  fineAmount: {
    type: Number,
    default: 0,
    min: 0
  },

  paymentStatus: {
    type: String,
    enum: ['Unpaid', 'Paid'],
    default: 'Unpaid'
  },

  paidAt: {
    type: Date,
    default: null
  },

  paymentReference: {
    type: String,
    default: ''
  },

  paymentVerifiedBy: {
    type: String,
    default: null
  },

  paymentClaimStatus: {
    type: String,
    enum: ['None', 'Submitted', 'Verified', 'Rejected'],
    default: 'None'
  },

  paymentClaimReference: {
    type: String,
    default: ''
  },

  paymentClaimNote: {
    type: String,
    default: ''
  },

  paymentClaimedAt: {
    type: Date,
    default: null
  },

  reviewedBy: {
    type: String,
    default: null
  },

  reviewedAt: {
    type: Date,
    default: null
  },

  reviewNotes: {
    type: String,
    default: ''
  },

  studentDecision: {
    type: String,
    enum: ['Pending', 'Accepted', 'Appealed'],
    default: 'Pending'
  },

  mediaHash: {
    type: String,
    default: null,
    index: true
  }

}, {
  timestamps: true
});

export default mongoose.model('Violation', violationSchema);
