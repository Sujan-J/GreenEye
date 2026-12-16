import mongoose from 'mongoose';

const cameraSchema = new mongoose.Schema(
  {
    cameraId: {
      type: String,
      required: true,
      unique: true,
      trim: true
    },
    name: {
      type: String,
      required: true,
      trim: true
    },
    location: {
      type: String,
      required: true,
      trim: true
    },
    isActive: {
      type: Boolean,
      default: true
    },
    lastSeenAt: {
      type: Date,
      default: null
    },
    streamType: {
      type: String,
      enum: ['webcam', 'rtsp', 'http', 'upload'],
      default: 'webcam'
    }
  },
  { timestamps: true }
);

export default mongoose.model('Camera', cameraSchema);
