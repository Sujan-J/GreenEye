import test from 'node:test';
import assert from 'node:assert/strict';
import {
  securityHeaders,
  createCorsOptionsDelegate,
  createRateLimiter,
  isTestModeEnabled
} from '../middleware/security.js';

function createMockRes() {
  const headers = {};
  return {
    statusCode: 200,
    body: null,
    headers,
    setHeader(k, v) {
      headers[k.toLowerCase()] = v;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    }
  };
}

test('securityHeaders sets defensive headers and HSTS in production HTTPS', () => {
  const prevEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try {
    const req = { secure: true, headers: {} };
    const res = createMockRes();
    let nextCalled = false;

    securityHeaders(req, res, () => {
      nextCalled = true;
    });

    assert.equal(nextCalled, true);
    assert.equal(res.headers['x-content-type-options'], 'nosniff');
    assert.equal(res.headers['x-frame-options'], 'DENY');
    assert.equal(res.headers['referrer-policy'], 'strict-origin-when-cross-origin');
    assert.ok(res.headers['strict-transport-security']);
  } finally {
    process.env.NODE_ENV = prevEnv;
  }
});

test('createRateLimiter enforces limits, resets keys, and bounds store size', () => {
  const limiter = createRateLimiter({
    windowMs: 60000,
    maxAttempts: 2,
    maxTrackedKeys: 2
  });

  const reqA = { ip: '10.0.0.1', headers: {} };
  const res1 = createMockRes();
  let nextCount = 0;
  limiter(reqA, res1, () => { nextCount += 1; });
  limiter(reqA, createMockRes(), () => { nextCount += 1; });
  assert.equal(nextCount, 2);
  assert.equal(limiter.isLimited('10.0.0.1'), true);

  const resBlocked = createMockRes();
  limiter(reqA, resBlocked, () => { nextCount += 1; });
  assert.equal(resBlocked.statusCode, 429);
  assert.ok(resBlocked.headers['retry-after']);

  limiter.resetKey('10.0.0.1');
  assert.equal(limiter.isLimited('10.0.0.1'), false);

  // Bounded eviction check
  limiter.recordHit('ip-1');
  limiter.recordHit('ip-2');
  limiter.recordHit('ip-3');
  assert.ok(limiter._store.size <= 2);
});

test('isTestModeEnabled disables test mode in production by default', () => {
  const prevNodeEnv = process.env.NODE_ENV;
  const prevTestMode = process.env.ENABLE_GREENEYE_TEST_MODE;
  const prevAllowProd = process.env.ALLOW_TEST_MODE_IN_PROD;

  try {
    process.env.ENABLE_GREENEYE_TEST_MODE = 'true';
    process.env.NODE_ENV = 'development';
    delete process.env.ALLOW_TEST_MODE_IN_PROD;
    assert.equal(isTestModeEnabled(), true);

    process.env.NODE_ENV = 'production';
    assert.equal(isTestModeEnabled(), false);

    process.env.ALLOW_TEST_MODE_IN_PROD = 'true';
    assert.equal(isTestModeEnabled(), true);
  } finally {
    process.env.NODE_ENV = prevNodeEnv;
    process.env.ENABLE_GREENEYE_TEST_MODE = prevTestMode;
    process.env.ALLOW_TEST_MODE_IN_PROD = prevAllowProd;
  }
});

test('createCorsOptionsDelegate allows same-origin and blocks arbitrary production origins', async () => {
  const prevNodeEnv = process.env.NODE_ENV;
  const prevOrigins = process.env.CORS_ORIGINS;
  process.env.NODE_ENV = 'production';
  process.env.CORS_ORIGINS = 'https://trusted.greeneye.edu';

  const delegate = createCorsOptionsDelegate();
  const runDelegate = req =>
    new Promise((resolve, reject) => {
      delegate(req, (err, opts) => (err ? reject(err) : resolve(opts)));
    });

  try {
    const sameOrigin = await runDelegate({ headers: { origin: 'https://app.local', host: 'app.local' } });
    assert.equal(sameOrigin.origin, true);

    const trusted = await runDelegate({ headers: { origin: 'https://trusted.greeneye.edu', host: 'api.local' } });
    assert.equal(trusted.origin, true);

    const untrusted = await runDelegate({ headers: { origin: 'https://evil.example', host: 'api.local' } });
    assert.equal(untrusted.origin, false);
  } finally {
    process.env.NODE_ENV = prevNodeEnv;
    process.env.CORS_ORIGINS = prevOrigins;
  }
});
