import test from 'node:test';
import assert from 'node:assert/strict';
import NotificationLog from '../models/NotificationLog.js';
import { escapeHtml, notifyAppealSubmitted } from '../services/emailService.js';
import { generateUpiPaymentPayload, getDefaultFineAmount } from '../services/upiService.js';
import { escapeCsvCell } from '../services/mediaService.js';
import { getAiHeaders } from '../services/aiService.js';
import eventBus, { publishEvent } from '../services/eventBus.js';

test('escapeHtml neutralizes HTML injection in email notifications', async () => {
  assert.equal(escapeHtml('<script>alert(1)</script>'), '&lt;script&gt;alert(1)&lt;/script&gt;');

  const prevDryRun = process.env.GREENEYE_EMAIL_DRYRUN;
  const origCreate = NotificationLog.create;
  const logged = [];

  process.env.GREENEYE_EMAIL_DRYRUN = 'true';
  NotificationLog.create = async doc => {
    logged.push(doc);
    return doc;
  };

  try {
    const result = await notifyAppealSubmitted(
      'admin@greeneye.test',
      { studentId: 'S001', name: '<img src=x onerror=alert(1)>' },
      { violationId: 'GV-1' },
      { appealId: 'AP-1', reason: '<b>Fake</b> <script>bad()</script>' }
    );
    assert.equal(result.status, 'Sent');
    assert.equal(logged.length, 1);
    assert.equal(logged[0].eventType, 'APPEAL_SUBMITTED');
  } finally {
    NotificationLog.create = origCreate;
    process.env.GREENEYE_EMAIL_DRYRUN = prevDryRun;
  }
});

test('upiService builds valid UPI QR payload and default fine amount', async () => {
  const prevFine = process.env.DEFAULT_FINE_AMOUNT;
  process.env.DEFAULT_FINE_AMOUNT = '250';
  try {
    assert.equal(getDefaultFineAmount(), 250);
    const payload = await generateUpiPaymentPayload({
      violationId: 'GV-99',
      fineAmount: 250
    });
    assert.equal(payload.amount, 250);
    assert.equal(payload.currency, 'INR');
    assert.ok(payload.upiUri.startsWith('upi://pay?'));
    assert.ok(payload.qrDataUrl.startsWith('data:image/png;base64,'));
  } finally {
    process.env.DEFAULT_FINE_AMOUNT = prevFine;
  }
});

test('escapeCsvCell guards spreadsheet formula prefixes and quotes', () => {
  assert.equal(escapeCsvCell('=CMD()'), `"'=CMD()"`);
  assert.equal(escapeCsvCell('+1+1'), `"'+1+1"`);
  assert.equal(escapeCsvCell('hello "world"'), `"hello ""world"""`);
});

test('getAiHeaders includes X-API-Key when AI_SERVICE_API_KEY is configured', () => {
  const prev = process.env.AI_SERVICE_API_KEY;
  try {
    process.env.AI_SERVICE_API_KEY = 'secret-ai-key';
    const headers = getAiHeaders({ 'Content-Type': 'multipart/form-data' });
    assert.equal(headers['X-API-Key'], 'secret-ai-key');
    assert.equal(headers['Content-Type'], 'multipart/form-data');

    process.env.AI_SERVICE_API_KEY = '';
    const noKeyHeaders = getAiHeaders();
    assert.equal(noKeyHeaders['X-API-Key'], undefined);
  } finally {
    process.env.AI_SERVICE_API_KEY = prev;
  }
});

test('eventBus broadcasts SSE frames to connected clients and cleans up', () => {
  const chunks = [];
  const fakeRes = {
    write(chunk) {
      chunks.push(chunk);
    }
  };

  const client = eventBus.addClient(fakeRes, { admin: 'test' });
  assert.equal(eventBus.getClientCount() >= 1, true);

  publishEvent('violation:created', { violationId: 'GV-77' });
  assert.equal(chunks.length, 1);
  assert.ok(chunks[0].includes('event: violation:created'));
  assert.ok(chunks[0].includes('GV-77'));

  eventBus.removeClient(client);
});
