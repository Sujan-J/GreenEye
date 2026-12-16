import { URL } from 'url';

export function securityHeaders(req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(self), microphone=(), geolocation=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');

  if (
    process.env.NODE_ENV === 'production' &&
    (req.secure || req.headers['x-forwarded-proto'] === 'https')
  ) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }

  next();
}

function isLocalOrPrivateOrigin(origin) {
  try {
    const parsed = new URL(origin);
    const host = parsed.hostname.toLowerCase();
    if (host === 'localhost' || host === '127.0.0.1' || host === '::1') {
      return true;
    }
    if (/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host)) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function createCorsOptionsDelegate() {
  return function corsOptionsDelegate(req, callback) {
    const origin = req.headers.origin;
    if (!origin) {
      return callback(null, { origin: true });
    }

    const configured = String(process.env.CORS_ORIGINS || '')
      .split(',')
      .map(s => s.trim())
      .filter(Boolean);

    if (configured.includes('*') || configured.includes(origin)) {
      return callback(null, { origin: true, credentials: true });
    }

    try {
      const originHost = new URL(origin).host;
      if (req.headers.host && originHost === req.headers.host) {
        return callback(null, { origin: true, credentials: true });
      }
    } catch {
      return callback(null, { origin: false });
    }

    if (process.env.NODE_ENV !== 'production' && isLocalOrPrivateOrigin(origin)) {
      return callback(null, { origin: true, credentials: true });
    }

    return callback(null, { origin: false });
  };
}

export function createRateLimiter({
  windowMs = 60 * 1000,
  maxAttempts = 120,
  message = 'Too many requests. Please try again later.',
  keyGenerator = req => req.ip || req.socket?.remoteAddress || 'unknown',
  maxTrackedKeys = 5000
} = {}) {
  const store = new Map();

  function pruneExpired(now) {
    for (const [key, entry] of store.entries()) {
      if (now - entry.windowStart > windowMs) {
        store.delete(key);
      }
    }
  }

  function getEntry(key, now) {
    const existing = store.get(key);
    if (!existing || now - existing.windowStart > windowMs) {
      if (store.size >= maxTrackedKeys) {
        pruneExpired(now);
        if (store.size >= maxTrackedKeys) {
          const oldestKey = store.keys().next().value;
          if (oldestKey !== undefined) store.delete(oldestKey);
        }
      }
      const fresh = { count: 0, windowStart: now };
      store.set(key, fresh);
      return fresh;
    }
    return existing;
  }

  function middleware(req, res, next) {
    const now = Date.now();
    const key = keyGenerator(req);
    const entry = getEntry(key, now);
    entry.count += 1;

    const remaining = Math.max(0, maxAttempts - entry.count);
    const resetSeconds = Math.ceil((entry.windowStart + windowMs - now) / 1000);

    res.setHeader('RateLimit-Limit', String(maxAttempts));
    res.setHeader('RateLimit-Remaining', String(remaining));
    res.setHeader('RateLimit-Reset', String(Math.max(1, resetSeconds)));

    if (entry.count > maxAttempts) {
      res.setHeader('Retry-After', String(Math.max(1, resetSeconds)));
      return res.status(429).json({ message });
    }

    return next();
  }

  middleware.isLimited = key => {
    const now = Date.now();
    const entry = store.get(key);
    if (!entry || now - entry.windowStart > windowMs) {
      if (entry) store.delete(key);
      return false;
    }
    return entry.count >= maxAttempts;
  };

  middleware.recordHit = key => {
    const now = Date.now();
    const entry = getEntry(key, now);
    entry.count += 1;
    return entry.count;
  };

  middleware.resetKey = key => {
    store.delete(key);
  };

  middleware._store = store;
  return middleware;
}

export function isTestModeEnabled() {
  if (process.env.ENABLE_GREENEYE_TEST_MODE !== 'true') {
    return false;
  }
  if (process.env.NODE_ENV === 'production' && process.env.ALLOW_TEST_MODE_IN_PROD !== 'true') {
    return false;
  }
  return true;
}
