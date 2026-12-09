import mongoose from 'mongoose';

const notificationLogSchema = new mongoose.Schema(
  {
    recipientEmail: {
      type: String,
      required: true,
      trim: true
    },
    recipientRole: {
      type: String,
      enum: ['admin', 'student'],
      required: true
    },
    eventType: {
      type: String,
      enum: [
        'VIOLATION_APPROVED',
        'FINE_ISSUED',
        'APPEAL_SUBMITTED',
        'APPEAL_DECISION',
        'PAYMENT_CONFIRMED'
      ],
      required: true,
      index: true
    },
    relatedId: {
      type: String,
      default: null,
      index: true
    },
    subject: {
      type: String,
      required: true
    },
    status: {
      type: String,
      enum: ['Sent', 'Skipped (Not Configured)', 'Failed'],
      required: true
    },
    errorMessage: {
      type: String,
      default: ''
    },
    messageId: {
      type: String,
      default: ''
    }
  },
  { timestamps: true }
);

export default mongoose.model('NotificationLog', notificationLogSchema);
