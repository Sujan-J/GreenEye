import {
  state,
  apiFetch,
  getJSON,
  escapeHTML,
  isPendingViolationStatus,
  isConfirmedViolationStatus
} from './core.js';
import { identifyFaceFromElement, suggestStudentFromCropsBase64 } from './face.js';

let refreshDashboardFn = null;
let heartbeatTimer = null;

export function setSurveillanceRefreshHandler(fn) {
  refreshDashboardFn = fn;
}

export async function analyzeUploadedVideo() {
  const fileInput = document.getElementById('videoFileInput');
  const message = document.getElementById('videoAnalysisMessage');
  const studentId = document.getElementById('videoStudentId').value.trim();
  const file = fileInput.files[0];

  if (!file) {
    message.textContent = 'Please choose a video first.';
    message.className = 'form-message error';
    return;
  }

  const formData = new FormData();
  formData.append('file', file);
  if (studentId) formData.append('suggestedStudentId', studentId);

  const requireBaselineCheckbox = document.getElementById('videoRequireBaselineCheckbox');
  if (requireBaselineCheckbox && !requireBaselineCheckbox.checked) {
    formData.append('requireBaseline', 'false');
  }

  const allowDuplicateCheckbox = document.getElementById('videoAllowDuplicateCheckbox');
  if (allowDuplicateCheckbox?.checked) {
    formData.append('allowDuplicate', 'true');
  }

  const selectedCameraId = document.getElementById('cameraSelect')?.value;
  if (selectedCameraId) formData.append('cameraId', selectedCameraId);

  const analyzeBtn = document.getElementById('analyzeVideoBtn');
  message.textContent = 'Analyzing video. Please wait...';
  message.className = 'form-message';
  if (analyzeBtn) analyzeBtn.disabled = true;
  state.videoAnalysisRunning = true;

  try {
    const response = await apiFetch('/api/violations/analyze-video', { method: 'POST', body: formData });
    const result = await response.json();
    if (!response.ok) throw new Error(result.message || 'Video analysis failed');

    if (result.duplicate) {
      message.textContent =
        '⚠️ Duplicate video or student violation recorded in the last 5 minutes. Existing record kept (enable "Allow re-analyzing same video" to override).';
      message.className = 'form-message';
    } else if (result.eventDetected) {
      let autoMatchedText = '';
      if (
        !studentId &&
        result.violation?._id &&
        Array.isArray(result.aiResult?.faceCandidateCropsBase64) &&
        result.aiResult.faceCandidateCropsBase64.length
      ) {
        const matched = await suggestStudentFromCropsBase64(result.aiResult.faceCandidateCropsBase64);
        if (matched?.studentId) {
          await apiFetch(`/api/violations/${encodeURIComponent(result.violation._id)}/suggest-student`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ suggestedStudentId: matched.studentId })
          }).catch(() => {});
          autoMatchedText = ` • Face suggestion: ${matched.studentId}`;
        }
      }

      const personNote = result.aiResult?.personDetected
        ? ` (${result.aiResult.personCount} person detected)`
        : '';
      message.textContent =
        `🚨 Suspected littering event at ${result.detectedAtSeconds}s${personNote}${autoMatchedText}. ` +
        'Evidence image and review record created.';
      message.className = 'form-message success';

      if (refreshDashboardFn) await refreshDashboardFn();
      await loadSurveillanceActivity(true);
    } else if (result.litterDetected) {
      message.textContent = `ℹ ${result.message || 'No new persistent littering event detected.'}`;
      message.className = 'form-message';
    } else {
      message.textContent = '✅ No litter or littering event detected.';
      message.className = 'form-message success';
    }
  } catch (error) {
    message.textContent = 'Video detection failed: ' + error.message;
    message.className = 'form-message error';
  } finally {
    state.videoAnalysisRunning = false;
    if (analyzeBtn) analyzeBtn.disabled = false;
  }
}

export async function loadSurveillanceActivity(silent = false) {
  const table = document.getElementById('surveillanceTable');
  if (!table) return;

  if (!silent) {
    table.innerHTML = `<tr><td colspan="7" class="empty">Loading surveillance activity...</td></tr>`;
  }

  try {
    state.surveillanceRecords = await getJSON('/api/violations');
    const total = state.surveillanceRecords.length;
    const pending = state.surveillanceRecords.filter(r => isPendingViolationStatus(r.status)).length;
    const reviewed = state.surveillanceRecords.filter(r =>
      isConfirmedViolationStatus(r.status) || ['Rejected Violation', 'Rejected'].includes(r.status)
    ).length;

    const averageConfidence = total
      ? state.surveillanceRecords.reduce((sum, record) => {
          const value = Number(record.confidence || 0);
          return sum + (value <= 1 ? value * 100 : value);
        }, 0) / total
      : 0;

    document.getElementById('surveillanceTotal').textContent = total;
    document.getElementById('surveillancePending').textContent = pending;
    document.getElementById('surveillanceReviewed').textContent = reviewed;
    document.getElementById('surveillanceConfidence').textContent = averageConfidence.toFixed(1) + '%';

    if (!state.surveillanceRecords.length) {
      document.getElementById('surveillancePageInfo').textContent = 'Page 1 of 1';
      document.getElementById('surveillancePrev').disabled = true;
      document.getElementById('surveillanceNext').disabled = true;
      table.innerHTML = `<tr><td colspan="7" class="empty">No surveillance records found.</td></tr>`;
      return;
    }

    filterSurveillanceActivity();
  } catch (error) {
    console.error('Surveillance activity error:', error);
    table.innerHTML = `<tr><td colspan="7" class="empty">Unable to load surveillance activity.</td></tr>`;
  }
}

function getFilteredSurveillanceRecords() {
  const search = (document.getElementById('surveillanceSearch')?.value || '').toLowerCase();
  const status = document.getElementById('surveillanceStatus')?.value || '';
  const type = document.getElementById('surveillanceType')?.value || '';
  const startDate = document.getElementById('surveillanceStartDate')?.value || '';
  const endDate = document.getElementById('surveillanceEndDate')?.value || '';

  const startBoundary = startDate ? new Date(startDate + 'T00:00:00') : null;
  const endBoundary = endDate ? new Date(endDate + 'T00:00:00') : null;
  if (endBoundary) endBoundary.setDate(endBoundary.getDate() + 1);

  return state.surveillanceRecords.filter(record => {
    const matchesSearch =
      (record.violationId || '').toLowerCase().includes(search) ||
      (record.studentId || '').toLowerCase().includes(search) ||
      (record.suggestedStudentId || '').toLowerCase().includes(search);

    let matchesStatus = !status || record.status === status;
    if (status === 'Pending Admin Review') matchesStatus = isPendingViolationStatus(record.status);
    else if (status === 'Confirmed Violation') matchesStatus = isConfirmedViolationStatus(record.status);
    else if (status === 'Rejected Violation') matchesStatus = ['Rejected Violation', 'Rejected'].includes(record.status);

    const matchesType = !type || record.type === type;
    const recordDate = record.createdAt ? new Date(record.createdAt) : null;
    const matchesStartDate = !startBoundary || (recordDate && recordDate >= startBoundary);
    const matchesEndDate = !endBoundary || (recordDate && recordDate < endBoundary);

    return matchesSearch && matchesStatus && matchesType && matchesStartDate && matchesEndDate;
  });
}

export function filterSurveillanceActivity() {
  const filteredRecords = getFilteredSurveillanceRecords();
  const table = document.getElementById('surveillanceTable');
  const totalRecords = filteredRecords.length;
  const totalPages = Math.max(1, Math.ceil(totalRecords / state.surveillancePageSize));

  state.surveillanceCurrentPage = Math.min(state.surveillanceCurrentPage, totalPages);
  const startIndex = (state.surveillanceCurrentPage - 1) * state.surveillancePageSize;
  const paginatedRecords = filteredRecords.slice(startIndex, startIndex + state.surveillancePageSize);

  document.getElementById('surveillancePageInfo').textContent = `Page ${state.surveillanceCurrentPage} of ${totalPages}`;
  document.getElementById('surveillancePrev').disabled = state.surveillanceCurrentPage === 1;
  document.getElementById('surveillanceNext').disabled = state.surveillanceCurrentPage === totalPages;

  if (!filteredRecords.length) {
    table.innerHTML = `<tr><td colspan="7" class="empty">No matching records found.</td></tr>`;
    return;
  }

  table.innerHTML = paginatedRecords.map(record => {
    const confidence = Number(record.confidence || 0);
    const confidenceText = confidence <= 1 ? (confidence * 100).toFixed(1) + '%' : confidence.toFixed(1) + '%';
    const date = record.createdAt ? new Date(record.createdAt).toLocaleString() : '-';
    const evidence = record.evidenceImage
      ? `<button type="button" data-action="preview-evidence" data-evidence-url="${escapeHTML(record.evidenceImage)}" class="secondary-btn">View Evidence</button>`
      : '—';

    return `
      <tr>
        <td>${escapeHTML(record.violationId || '-')}</td>
        <td>${escapeHTML(record.studentId || record.suggestedStudentId || '-')}</td>
        <td>${escapeHTML(record.type || '-')}</td>
        <td>${confidenceText}</td>
        <td>${evidence}</td>
        <td>${escapeHTML(record.status || '-')}</td>
        <td>${escapeHTML(date)}</td>
      </tr>
    `;
  }).join('');
}

export function changeSurveillancePage(direction) {
  state.surveillanceCurrentPage += direction;
  filterSurveillanceActivity();
}

export function changeSurveillancePageSize() {
  const selectedSize = Number(document.getElementById('surveillancePageSize').value);
  if (![10, 20, 50].includes(selectedSize)) return;
  state.surveillancePageSize = selectedSize;
  state.surveillanceCurrentPage = 1;
  filterSurveillanceActivity();
}

export function clearSurveillanceFilters() {
  document.getElementById('surveillanceSearch').value = '';
  document.getElementById('surveillanceStatus').value = '';
  document.getElementById('surveillanceType').value = '';
  document.getElementById('surveillanceStartDate').value = '';
  document.getElementById('surveillanceEndDate').value = '';
  state.surveillanceCurrentPage = 1;
  filterSurveillanceActivity();
}

export function exportSurveillanceCSV() {
  const startDate = document.getElementById('surveillanceStartDate')?.value || '';
  const endDate = document.getElementById('surveillanceEndDate')?.value || '';
  if (startDate && endDate && startDate > endDate) {
    alert('Start Date cannot be after End Date.');
    return;
  }

  const records = getFilteredSurveillanceRecords();
  if (!records.length) {
    alert('No surveillance records to export.');
    return;
  }

  const safeCSV = value => {
    let text = String(value ?? '');
    if (/^[\s]*[=+\-@]/.test(text)) text = "'" + text;
    return '"' + text.replace(/"/g, '""') + '"';
  };

  const headers = ['Violation ID', 'Student ID', 'Type', 'Confidence', 'Status', 'Date'];
  const rows = records.map(record => [
    record.violationId,
    record.studentId || record.suggestedStudentId || 'Unidentified',
    record.type,
    (Number(record.confidence || 0) <= 1 ? Number(record.confidence || 0) * 100 : Number(record.confidence || 0)).toFixed(1) + '%',
    record.status,
    record.createdAt ? new Date(record.createdAt).toLocaleString() : '-'
  ]);

  const csv = [headers, ...rows].map(row => row.map(safeCSV).join(',')).join('\n');
  const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'GreenEye_Surveillance_Report.csv';
  link.click();
  URL.revokeObjectURL(url);
}

export async function detectLitterFromCamera(isSuspectedEvent = false, preCapturedBlob = null) {
  if (state.litterDetectionRunning) return;
  state.litterDetectionRunning = true;

  const video = document.getElementById('faceVideo');
  const message = document.getElementById('faceMessage');

  try {
    if (!state.faceStream) {
      message.textContent = 'Please start the camera first.';
      message.className = 'form-message error';
      return;
    }

    let blob = preCapturedBlob;
    if (!blob) {
      message.textContent = 'Capturing image and checking for litter...';
      message.className = 'form-message';

      const canvas = document.createElement('canvas');
      canvas.width = video.videoWidth || 640;
      canvas.height = video.videoHeight || 480;
      canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);

      blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.9));
      if (!blob) throw new Error('Unable to capture camera image.');
    }

    let currentSuggestedStudentId = null;
    if (state.faceModelsLoaded) {
      try {
        const faceOutcome = await identifyFaceFromElement(video);
        if (faceOutcome.status === 'matched' && faceOutcome.match) {
          currentSuggestedStudentId = faceOutcome.match.studentId;
        }
      } catch (e) {
        console.warn('Live face re-identification skipped:', e.message);
      }
    }
    state.identifiedStudentId = currentSuggestedStudentId;

    const formData = new FormData();
    formData.append('file', blob, 'camera-frame.jpg');
    if (currentSuggestedStudentId) formData.append('suggestedStudentId', currentSuggestedStudentId);

    const selectedCameraId = document.getElementById('cameraSelect')?.value;
    if (selectedCameraId) formData.append('cameraId', selectedCameraId);
    if (isSuspectedEvent) formData.append('eventType', 'suspected_littering');

    message.textContent = 'AI is checking the image...';
    const response = await apiFetch('/api/violations/analyze', { method: 'POST', body: formData });
    const result = await response.json();
    if (!response.ok) throw new Error(result.message || 'AI analysis failed');

    if (result.litterDetected) {
      if (result.duplicate) {
        message.innerHTML = `<strong>⚠️ Recent Violation</strong><br>Suggested Match: ${escapeHTML(state.identifiedStudentId || 'Unidentified')}<br>This incident was already recorded.`;
      } else {
        message.innerHTML = `<strong>🚨 Suspected Littering Logged (Pending Admin Review)</strong><br>Suggested Match: ${escapeHTML(state.identifiedStudentId || 'Unidentified')}`;
      }
      message.className = 'form-message success';
      if (refreshDashboardFn) await refreshDashboardFn();
    } else {
      message.textContent = '✅ No litter detected in captured frame.';
      message.className = 'form-message';
    }
  } catch (error) {
    console.error('Camera litter detection error:', error);
    message.textContent = 'Litter detection failed: ' + error.message;
    message.className = 'form-message error';
  } finally {
    state.litterDetectionRunning = false;
  }
}

function recordLiveVerificationClip(stream, durationMs = 3500) {
  return new Promise((resolve, reject) => {
    if (typeof MediaRecorder === 'undefined' || !stream) {
      resolve(null);
      return;
    }

    const mimeCandidates = ['video/webm;codecs=vp8', 'video/webm', 'video/mp4'];
    const supportedMime = mimeCandidates.find(
      m => typeof MediaRecorder.isTypeSupported === 'function' && MediaRecorder.isTypeSupported(m)
    );

    const chunks = [];
    let recorder;
    try {
      recorder = supportedMime ? new MediaRecorder(stream, { mimeType: supportedMime }) : new MediaRecorder(stream);
    } catch {
      resolve(null);
      return;
    }

    recorder.ondataavailable = event => {
      if (event.data && event.data.size > 0) chunks.push(event.data);
    };
    recorder.onerror = event => reject(event.error || new Error('MediaRecorder failed.'));
    recorder.onstop = () => {
      if (!chunks.length) {
        resolve(null);
        return;
      }
      resolve(new Blob(chunks, { type: recorder.mimeType || supportedMime || 'video/webm' }));
    };

    recorder.start();
    setTimeout(() => {
      if (recorder.state !== 'inactive') recorder.stop();
    }, durationMs);
  });
}

async function checkLiveCameraForNewLitter() {
  const video = document.getElementById('faceVideo');
  const message = document.getElementById('faceMessage');

  if (!video || video.readyState < 2 || !video.videoWidth || !video.videoHeight) {
    throw new Error('Camera stream is still initializing.');
  }

  const canvas = document.createElement('canvas');
  canvas.width = video.videoWidth || 640;
  canvas.height = video.videoHeight || 480;
  canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);

  const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.9));
  if (!blob) throw new Error('Unable to capture camera image.');

  const formData = new FormData();
  formData.append('file', blob, 'live-check.jpg');

  const response = await apiFetch('/api/violations/check-litter', { method: 'POST', body: formData });
  const result = await response.json();
  if (!response.ok) throw new Error(result.message || 'Live litter check failed');

  if (!result.litterDetected) {
    state.consecutiveClearFrames += 1;
    if (state.consecutiveClearFrames < 2) {
      message.textContent = 'Clear frame found; confirming baseline...';
      return;
    }
    state.liveCameraBaselineReady = true;
    message.textContent = '✅ Clear camera baseline established.';
    message.className = 'form-message success';
    return;
  }

  if (!state.liveCameraBaselineReady) {
    state.consecutiveClearFrames = 0;
    message.textContent = 'Litter is already visible. Waiting for a clear baseline.';
    message.className = 'form-message';
    return;
  }

  state.liveCameraBaselineReady = false;
  state.consecutiveClearFrames = 0;
  message.textContent = '🎬 Potential litter spotted. Recording 3.5s verification video...';
  message.className = 'form-message';

  const clipBlob = await recordLiveVerificationClip(state.faceStream, 3500);
  if (clipBlob) {
    let currentSuggestedStudentId = null;
    if (state.faceModelsLoaded) {
      try {
        const faceOutcome = await identifyFaceFromElement(video);
        if (faceOutcome.status === 'matched' && faceOutcome.match) {
          currentSuggestedStudentId = faceOutcome.match.studentId;
        }
      } catch (e) {
        console.warn('Live face re-identification skipped:', e.message);
      }
    }
    state.identifiedStudentId = currentSuggestedStudentId;

    const videoForm = new FormData();
    const ext = (clipBlob.type || '').includes('mp4') ? 'mp4' : 'webm';
    videoForm.append('file', clipBlob, `live-event.${ext}`);
    videoForm.append('liveBaselineCleared', 'true');
    if (currentSuggestedStudentId) videoForm.append('suggestedStudentId', currentSuggestedStudentId);

    const selectedCameraId = document.getElementById('cameraSelect')?.value;
    if (selectedCameraId) videoForm.append('cameraId', selectedCameraId);

    const vidRes = await apiFetch('/api/violations/analyze-video', { method: 'POST', body: videoForm });
    const vidData = await vidRes.json();
    if (!vidRes.ok) throw new Error(vidData.message || 'Live video verification failed.');

    if (vidData.eventDetected) {
      message.innerHTML =
        `<strong>🚨 Suspected Littering Video Logged (Pending Admin Review)</strong><br>` +
        `Suggested Match: ${escapeHTML(currentSuggestedStudentId || 'Unidentified')}`;
      message.className = 'form-message error';
      if (refreshDashboardFn) await refreshDashboardFn();
      await loadSurveillanceActivity(true);
    } else {
      message.textContent = `✅ ${vidData.message || 'No littering event confirmed in video (no violation recorded).'}`;
      message.className = 'form-message success';
    }
    return;
  }

  await detectLitterFromCamera(true, blob);
}

async function surveillanceCycle() {
  if (!state.surveillanceRunning) return;

  if (state.faceStream) {
    if (state.videoAnalysisRunning) {
      const message = document.getElementById('faceMessage');
      if (message) {
        message.textContent = '🎬 Video analysis in progress; live surveillance check paused...';
        message.className = 'form-message';
      }
    } else {
      try {
        await checkLiveCameraForNewLitter();
        state.consecutiveSurveillanceFailures = 0;
      } catch (error) {
        state.consecutiveSurveillanceFailures += 1;
        console.error('Surveillance cycle error:', error);
        const message = document.getElementById('faceMessage');
        if (state.consecutiveSurveillanceFailures === 1) {
          message.textContent = '⏳ Waiting for AI service response (retrying automatically in 5s)...';
          message.className = 'form-message';
        } else {
          message.textContent = 'Surveillance check failed: ' + error.message;
          message.className = 'form-message error';
        }
      }
    }
  }

  if (state.surveillanceRunning) {
    state.surveillanceTimer = setTimeout(surveillanceCycle, 5000);
  }
}

export async function sendCameraHeartbeat() {
  const cameraId = document.getElementById('cameraSelect')?.value;
  if (!cameraId) return;
  await apiFetch(`/api/cameras/${encodeURIComponent(cameraId)}/heartbeat`, { method: 'PATCH' }).catch(() => {});
}

export function startSurveillance() {
  if (state.surveillanceRunning) return;

  const message = document.getElementById('faceMessage');
  if (!state.faceStream) {
    message.textContent = 'Please start the camera first.';
    message.className = 'form-message error';
    return;
  }

  state.liveCameraBaselineReady = false;
  state.consecutiveClearFrames = 0;
  state.consecutiveSurveillanceFailures = 0;
  state.surveillanceRunning = true;

  document.getElementById('startSurveillanceBtn').disabled = true;
  document.getElementById('stopSurveillanceBtn').disabled = false;

  message.textContent = '🟢 Live surveillance running (establishing clear baseline)...';
  message.className = 'form-message success';

  sendCameraHeartbeat();
  heartbeatTimer = setInterval(sendCameraHeartbeat, 60000);
  surveillanceCycle();
}

export function stopSurveillance() {
  state.surveillanceRunning = false;
  state.liveCameraBaselineReady = false;
  state.consecutiveClearFrames = 0;

  if (state.surveillanceTimer) {
    clearTimeout(state.surveillanceTimer);
    state.surveillanceTimer = null;
  }
  if (heartbeatTimer) {
    clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  }

  document.getElementById('startSurveillanceBtn').disabled = false;
  document.getElementById('stopSurveillanceBtn').disabled = true;

  const message = document.getElementById('faceMessage');
  message.textContent = '⏹ Surveillance stopped.';
  message.className = 'form-message';
}

export async function loadCameras() {
  try {
    const cameras = await getJSON('/api/cameras');
    const select = document.getElementById('cameraSelect');
    if (!select) return;
    const prev = select.value;
    select.innerHTML = '<option value="">Default / Unregistered Camera</option>' +
      cameras.map(c =>
        `<option value="${escapeHTML(c.cameraId)}">${escapeHTML(c.cameraId)} - ${escapeHTML(c.name)} (${escapeHTML(c.location)})</option>`
      ).join('');
    if (prev) select.value = prev;
  } catch (error) {
    console.error('Camera load error:', error);
  }
}

export async function addCamera() {
  const cameraId = document.getElementById('cameraIdInput')?.value.trim();
  const name = document.getElementById('cameraNameInput')?.value.trim();
  const location = document.getElementById('cameraLocationInput')?.value.trim();
  const msg = document.getElementById('cameraFormMessage');

  if (!cameraId || !name || !location) {
    msg.textContent = 'Camera ID, name, and location are required.';
    msg.className = 'form-message error';
    return;
  }

  try {
    const res = await apiFetch('/api/cameras', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cameraId, name, location })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.message || 'Unable to add camera.');
    msg.textContent = `✓ Camera ${data.cameraId} registered.`;
    msg.className = 'form-message success';
    document.getElementById('cameraIdInput').value = '';
    document.getElementById('cameraNameInput').value = '';
    document.getElementById('cameraLocationInput').value = '';
    await loadCameras();
  } catch (error) {
    msg.textContent = error.message;
    msg.className = 'form-message error';
  }
}
