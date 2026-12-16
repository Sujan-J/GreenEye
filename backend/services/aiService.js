import fs from 'fs';
import FormData from 'form-data';
import axios from 'axios';

const AI_SERVICE_URL = (
  process.env.AI_SERVICE_URL || 'http://localhost:8000'
).replace(/\/+$/, '');

export function getAiHeaders(extraHeaders = {}) {
  const headers = { ...extraHeaders };
  const apiKey = (process.env.AI_SERVICE_API_KEY || '').trim();
  if (apiKey) {
    headers['X-API-Key'] = apiKey;
  }
  return headers;
}

const TRANSIENT_CODES = new Set([
  'ECONNABORTED',
  'ETIMEDOUT',
  'ECONNRESET',
  'ECONNREFUSED',
  'EAI_AGAIN',
  'ENOTFOUND',
  'ERR_NETWORK',
  'EPIPE'
]);

const TRANSIENT_STATUSES = new Set([408, 429, 502, 503, 504]);

function isTransientAiError(error) {
  const status = error?.response?.status;
  if (status && TRANSIENT_STATUSES.has(status)) {
    return true;
  }
  if (error?.code && TRANSIENT_CODES.has(error.code)) {
    return true;
  }
  const msg = String(error?.message || '').toLowerCase();
  return (
    msg.includes('timeout') ||
    msg.includes('socket hang up') ||
    msg.includes('network')
  );
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function wakeAiService() {
  try {
    await axios.get(`${AI_SERVICE_URL}/health`, { timeout: 25000 });
  } catch {
    // Ignore wake-up ping failures; main request retry handles final outcome
  }
}

async function postFileToAi(endpoint, filePath, { timeoutMs = 60000, maxAttempts = 3 } = {}) {
  let lastError = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const form = new FormData();
      form.append('file', fs.createReadStream(filePath));

      const response = await axios.post(
        `${AI_SERVICE_URL}${endpoint}`,
        form,
        {
          headers: getAiHeaders(form.getHeaders()),
          maxContentLength: Infinity,
          maxBodyLength: Infinity,
          timeout: timeoutMs
        }
      );

      return response.data;
    } catch (error) {
      lastError = error;
      const status = error?.response?.status;
      const upstreamMsg = error?.response?.data?.message || error.message;

      console.error(
        `GreenEye AI request failed (${endpoint}, attempt ${attempt}/${maxAttempts}, status=${status || error.code || 'ERR'}):`,
        upstreamMsg
      );

      // Client-side / media validation errors (400/415/422) should not be retried
      if (status && status >= 400 && status < 500 && !TRANSIENT_STATUSES.has(status)) {
        throw new Error(upstreamMsg || 'AI service rejected the uploaded file.');
      }

      if (attempt < maxAttempts && isTransientAiError(error)) {
        await wakeAiService();
        await sleep(attempt * 3000);
        continue;
      }

      break;
    }
  }

  const upstreamDetails = lastError?.response?.data?.message;
  if (upstreamDetails && lastError?.response?.status && !TRANSIENT_STATUSES.has(lastError.response.status)) {
    throw new Error(upstreamDetails);
  }

  throw new Error(
    'AI detection service unavailable (cloud AI container may be waking up; please wait ~30 seconds and retry).'
  );
}

export async function detectLitterVideo(videoPath, { requireBaseline = true } = {}) {
  const query = `?require_baseline=${requireBaseline ? 'true' : 'false'}`;
  return postFileToAi(`/detect-video${query}`, videoPath, {
    timeoutMs: 180000,
    maxAttempts: 2
  });
}

export async function detectLitter(imagePath) {
  return postFileToAi('/detect', imagePath, {
    timeoutMs: 60000,
    maxAttempts: 3
  });
}
