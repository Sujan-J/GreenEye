import express from 'express';
import Camera from '../models/Camera.js';
import { requireAdmin } from '../middleware/auth.js';
import { publishEvent } from '../services/eventBus.js';

const router = express.Router();

router.get('/', async (req, res) => {
  try {
    const cameras = await Camera.find().sort({ createdAt: -1 });
    res.json(cameras);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

router.post('/', requireAdmin, async (req, res) => {
  try {
    const { cameraId, name, location, streamType } = req.body || {};
    if (
      typeof cameraId !== 'string' || !cameraId.trim() ||
      typeof name !== 'string' || !name.trim() ||
      typeof location !== 'string' || !location.trim()
    ) {
      return res.status(400).json({
        message: 'cameraId, name, and location are required.'
      });
    }

    const allowedStreamTypes = ['webcam', 'rtsp', 'http', 'upload'];
    const camera = await Camera.create({
      cameraId: cameraId.trim(),
      name: name.trim(),
      location: location.trim(),
      streamType: allowedStreamTypes.includes(streamType) ? streamType : 'webcam',
      isActive: true,
      lastSeenAt: new Date()
    });

    publishEvent('camera:updated', { cameraId: camera.cameraId, isActive: camera.isActive });
    res.status(201).json(camera);
  } catch (error) {
    if (error.code === 11000) {
      return res.status(400).json({ message: 'Camera ID already exists.' });
    }
    res.status(400).json({ message: error.message });
  }
});

router.patch('/:cameraId/heartbeat', requireAdmin, async (req, res) => {
  try {
    const camera = await Camera.findOneAndUpdate(
      { cameraId: req.params.cameraId },
      { $set: { isActive: true, lastSeenAt: new Date() } },
      { new: true }
    );
    if (!camera) {
      return res.status(404).json({ message: 'Camera not found.' });
    }
    res.json(camera);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

router.patch('/:cameraId/status', requireAdmin, async (req, res) => {
  try {
    const isActive = Boolean(req.body?.isActive);
    const camera = await Camera.findOneAndUpdate(
      { cameraId: req.params.cameraId },
      { $set: { isActive, lastSeenAt: new Date() } },
      { new: true }
    );
    if (!camera) {
      return res.status(404).json({ message: 'Camera not found.' });
    }
    publishEvent('camera:updated', { cameraId: camera.cameraId, isActive: camera.isActive });
    res.json(camera);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

router.delete('/:cameraId', requireAdmin, async (req, res) => {
  try {
    const deleted = await Camera.findOneAndDelete({ cameraId: req.params.cameraId });
    if (!deleted) {
      return res.status(404).json({ message: 'Camera not found.' });
    }
    publishEvent('camera:updated', { cameraId: req.params.cameraId, deleted: true });
    res.json({ message: 'Camera deleted successfully.', cameraId: req.params.cameraId });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

export default router;
