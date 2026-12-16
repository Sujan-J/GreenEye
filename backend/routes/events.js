import express from 'express';
import { requireAdmin } from '../middleware/auth.js';
import eventBus from '../services/eventBus.js';

const router = express.Router();

router.get('/', requireAdmin, (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  const client = eventBus.addClient(res, {
    admin: req.user?.email || req.user?.id
  });

  res.write(
    `event: connected\ndata: ${JSON.stringify({
      type: 'connected',
      timestamp: new Date().toISOString(),
      clients: eventBus.getClientCount()
    })}\n\n`
  );

  const heartbeat = setInterval(() => {
    try {
      res.write(': heartbeat\n\n');
    } catch {
      clearInterval(heartbeat);
      eventBus.removeClient(client);
    }
  }, 25000);

  req.on('close', () => {
    clearInterval(heartbeat);
    eventBus.removeClient(client);
  });
});

export default router;
