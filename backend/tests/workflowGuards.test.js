import test from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import authMiddleware, { requireAdmin, requireStudent } from '../middleware/auth.js';
import {
  validateViolationMutationGuard,
  buildDuplicateQueryFilter,
  findRecentDuplicate,
  DUPLICATE_MEDIA_WINDOW_MS
} from '../routes/violations.js';
import Violation from '../models/Violation.js';
import { validateAppealTransition } from '../routes/appeals.js';

function createMockRes() {
  return {
    statusCode: 200,
    body: null,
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

test('validateViolationMutationGuard protects test and paid records', () => {
  assert.equal(validateViolationMutationGuard(null).statusCode, 404);
  assert.equal(validateViolationMutationGuard({ isTest: true }).statusCode, 403);

  const paid = { isTest: false, paymentStatus: 'Paid', status: 'Confirmed Violation' };
  const paidResult = validateViolationMutationGuard(paid, 'Rejected Violation');
  assert.equal(paidResult.ok, false);
  assert.equal(paidResult.statusCode, 409);

  const pending = { isTest: false, paymentStatus: 'Unpaid', status: 'Pending Admin Review' };
  assert.equal(validateViolationMutationGuard(pending, 'Confirmed Violation').ok, true);
});

test('validateAppealTransition prevents double-deciding or cancelling paid violations', () => {
  const finalized = validateAppealTransition({ status: 'Approved' }, 'Rejected', null);
  assert.equal(finalized.ok, false);
  assert.equal(finalized.statusCode, 409);

  const paidViolation = validateAppealTransition(
    { status: 'Pending' },
    'Approved',
    { paymentStatus: 'Paid' }
  );
  assert.equal(paidViolation.ok, false);
  assert.equal(paidViolation.statusCode, 409);

  const valid = validateAppealTransition(
    { status: 'Under Review' },
    'Approved',
    { paymentStatus: 'Unpaid' }
  );
  assert.equal(valid.ok, true);
});

test('authMiddleware accepts Bearer header and query token, and enforces RBAC', () => {
  const prevSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = 'test-secret-key-12345';

  try {
    const adminToken = jwt.sign({ id: 'a1', role: 'admin', email: 'admin@test.local' }, process.env.JWT_SECRET);
    const studentToken = jwt.sign({ id: 's1', role: 'student', studentId: '3VC22CS001' }, process.env.JWT_SECRET);

    // Header auth
    const reqAdmin = { headers: { authorization: `Bearer ${adminToken}` }, query: {} };
    const resAdmin = createMockRes();
    let passed = false;
    authMiddleware(reqAdmin, resAdmin, () => { passed = true; });
    assert.equal(passed, true);
    assert.equal(reqAdmin.user.role, 'admin');

    // Query token auth for SSE
    const reqQuery = { headers: {}, query: { token: studentToken } };
    const resQuery = createMockRes();
    let passedQuery = false;
    authMiddleware(reqQuery, resQuery, () => { passedQuery = true; });
    assert.equal(passedQuery, true);
    assert.equal(reqQuery.user.studentId, '3VC22CS001');

    // RBAC checks
    const forbiddenRes = createMockRes();
    requireAdmin(reqQuery, forbiddenRes, () => {
      assert.fail('Student should not pass requireAdmin');
    });
    assert.equal(forbiddenRes.statusCode, 403);

    let studentPassed = false;
    requireStudent(reqQuery, createMockRes(), () => { studentPassed = true; });
    assert.equal(studentPassed, true);
  } finally {
    process.env.JWT_SECRET = prevSecret;
  }
});

test('buildDuplicateQueryFilter uses 5-min window, ignores rejected/test records, and applies student cooldown', () => {
  const fixedNow = 1_700_000_000_000;
  const filter = buildDuplicateQueryFilter({
    mediaHash: 'abc123hash',
    suggestedStudentId: '3na23cs033',
    now: fixedNow
  });

  assert.deepEqual(filter.isTest, { $ne: true });
  assert.deepEqual(filter.status, { $nin: ['Rejected Violation', 'Rejected'] });
  assert.equal(filter.$or.length, 3);
  assert.deepEqual(filter.$or[0], {
    mediaHash: 'abc123hash',
    createdAt: { $gte: new Date(fixedNow - DUPLICATE_MEDIA_WINDOW_MS) }
  });
  assert.deepEqual(filter.$or[1], {
    studentId: '3na23cs033',
    createdAt: { $gte: new Date(fixedNow - 30 * 1000) }
  });
  assert.deepEqual(filter.$or[2], {
    suggestedStudentId: '3na23cs033',
    createdAt: { $gte: new Date(fixedNow - 30 * 1000) }
  });

  assert.equal(buildDuplicateQueryFilter({ mediaHash: null, suggestedStudentId: null }), null);
});

test('findRecentDuplicate passes bounded filter to Violation.findOne and sorts newest first', async () => {
  const origFindOne = Violation.findOne;
  const captured = [];

  Violation.findOne = filter => {
    captured.push(filter);
    return {
      sort(sortSpec) {
        captured.push(sortSpec);
        return Promise.resolve({ violationId: 'GV-EXISTING' });
      }
    };
  };

  try {
    const fixedNow = 1_700_000_000_000;
    const match = await findRecentDuplicate({ mediaHash: 'hash-1', now: fixedNow });
    assert.equal(match.violationId, 'GV-EXISTING');
    assert.equal(captured[0].$or.length, 1);
    assert.deepEqual(captured[0].status, { $nin: ['Rejected Violation', 'Rejected'] });
    assert.deepEqual(captured[1], { createdAt: -1 });
  } finally {
    Violation.findOne = origFindOne;
  }
});
