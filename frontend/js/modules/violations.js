import {
  state,
  apiFetch,
  getJSON,
  escapeHTML,
  getStatusBadgeClass,
  isPendingViolationStatus,
  isConfirmedViolationStatus
} from './core.js';

export function syncViolationFilterButtons() {
  document.querySelectorAll('[data-violation-filter]').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.violationFilter === state.violationStatusFilter);
  });
}

export function setViolationStatusFilter(status) {
  state.violationStatusFilter = status;
  state.violationsCurrentPage = 1;
  localStorage.setItem('violationStatusFilter', status);
  syncViolationFilterButtons();
  renderViolationsTable(state.cachedViolations);
}

export function matchesViolationStatusFilter(status, filter) {
  if (filter === 'All') return true;
  if (filter === 'Pending Admin Review') return isPendingViolationStatus(status);
  if (filter === 'Confirmed Violation') return isConfirmedViolationStatus(status);
  if (filter === 'Rejected Violation') return ['Rejected Violation', 'Rejected'].includes(status);
  return status === filter;
}

export function changeViolationsPage(direction) {
  state.violationsCurrentPage += direction;
  renderViolationsTable(state.cachedViolations);
}

export function renderViolationsTable(violations) {
  const violationTable = document.getElementById('violationTable');
  if (!violationTable) return;

  const filtered = violations.filter(v => matchesViolationStatusFilter(v.status, state.violationStatusFilter));
  const totalPages = Math.max(1, Math.ceil(filtered.length / state.violationsPageSize));
  state.violationsCurrentPage = Math.max(1, Math.min(state.violationsCurrentPage, totalPages));
  const startIndex = (state.violationsCurrentPage - 1) * state.violationsPageSize;
  const pageItems = filtered.slice(startIndex, startIndex + state.violationsPageSize);

  const pageInfo = document.getElementById('violationsPageInfo');
  const prevBtn = document.getElementById('violationsPrev');
  const nextBtn = document.getElementById('violationsNext');
  if (pageInfo) pageInfo.textContent = `Page ${state.violationsCurrentPage} of ${totalPages} (${filtered.length})`;
  if (prevBtn) prevBtn.disabled = state.violationsCurrentPage <= 1;
  if (nextBtn) nextBtn.disabled = state.violationsCurrentPage >= totalPages;

  if (pageItems.length === 0) {
    violationTable.innerHTML = `
      <tr>
        <td colspan="8" class="empty">
          ${
            violations.length === 0
              ? 'No violations recorded yet.'
              : `No violations with status "${escapeHTML(state.violationStatusFilter)}".`
          }
        </td>
      </tr>
    `;
    return;
  }

  violationTable.innerHTML = pageItems
    .map(v => {
      const studentDisplay = v.studentId
        ? `<strong>${escapeHTML(v.studentId)}</strong><br><small>Verified</small>`
        : v.suggestedStudentId
          ? `<span>${escapeHTML(v.suggestedStudentId)}</span><br><small>Suggested (Unverified)</small>`
          : 'Unidentified';

      const locationDisplay = `${v.cameraId ? escapeHTML(v.cameraId) + ' • ' : ''}${escapeHTML(v.location || '-')}` +
        (v.eventTimestampSeconds !== null && v.eventTimestampSeconds !== undefined
          ? `<br><small>@ ${Number(v.eventTimestampSeconds)}s</small>`
          : '');

      const typeDisplay = `${escapeHTML(v.type || 'Littering')}` +
        (v.personDetected ? `<br><small>👤 ${Number(v.personCount || 1)} person(s)</small>` : '');

      const isPending = isPendingViolationStatus(v.status);
      const isConfirmed = ['Confirmed Violation', 'Approved', 'Reviewed'].includes(v.status);

      const evidenceImageHtml = v.evidenceImage
        ? (() => {
            const imagePath = String(v.evidenceImage).trim();
            const imageUrl =
              imagePath.startsWith('http://') || imagePath.startsWith('https://')
                ? imagePath
                : imagePath.startsWith('/')
                  ? imagePath
                  : `/${imagePath}`;

            return `
              <button
                type="button"
                data-action="preview-evidence"
                data-evidence-url="${escapeHTML(imageUrl)}"
                data-media-type="image"
                class="evidence-link"
                style="border:none; background:transparent; cursor:pointer;"
              >
                <img
                  src="${imageUrl.startsWith('http') ? escapeHTML(imageUrl) : ''}"
                  data-evidence-url="${escapeHTML(imageUrl)}"
                  alt="Evidence for ${escapeHTML(v.violationId)}"
                  class="evidence-thumbnail"
                  loading="lazy"
                >
                <span class="evidence-error" style="display:none;">Image unavailable</span>
              </button>
            `;
          })()
        : '—';

      const evidenceVideoBtn = v.evidenceVideo
        ? `<br><button type="button" class="secondary-btn btn-sm" style="margin-top:4px;" data-action="preview-evidence" data-evidence-url="${escapeHTML(v.evidenceVideo)}" data-media-type="video">🎬 Video</button>`
        : '';

      const paymentStatus = v.paymentStatus || 'Unpaid';
      const claimControls = paymentStatus === 'Unpaid' && v.paymentClaimStatus === 'Submitted'
        ? `
          <br><span class="status-badge badge-pending" style="margin-top:4px;">UTR: ${escapeHTML(v.paymentClaimReference)}</span>
          <div style="margin-top:4px;">
            <button type="button" data-action="verify-claim" data-id="${escapeHTML(v._id)}" class="primary-btn btn-sm">✓ Verify UTR</button>
            <button type="button" data-action="reject-claim" data-id="${escapeHTML(v._id)}" class="delete-btn btn-sm">✕</button>
          </div>
        `
        : '';

      const paymentButtons = paymentStatus === 'Unpaid' && isConfirmed && Number(v.fineAmount) > 0
        ? `
          <button type="button" data-action="show-qr" data-id="${escapeHTML(v._id)}" class="secondary-btn btn-sm" style="margin-left:6px;">📱 QR</button>
          <button type="button" data-action="mark-paid" data-id="${escapeHTML(v._id)}" class="primary-btn btn-sm" style="margin-left:4px;">✓ Mark Paid</button>
        `
        : '';

      const reviewButton = isPending
        ? `<button type="button" data-action="open-review" data-id="${escapeHTML(v._id)}" class="primary-btn btn-sm" style="margin-left:8px;">⚖️ Review</button>`
        : '';

      return `
        <tr>
          <td>${escapeHTML(v.violationId || '-')}</td>
          <td>${studentDisplay}</td>
          <td>${typeDisplay}</td>
          <td>${locationDisplay}</td>
          <td>₹${Number(v.fineAmount || 0)}</td>
          <td>
            <span class="status-badge ${getStatusBadgeClass(paymentStatus)}">${escapeHTML(paymentStatus)}</span>
            ${v.paymentReference ? `<br><small>${escapeHTML(v.paymentReference)}</small>` : ''}
            ${claimControls}
            ${paymentButtons}
          </td>
          <td class="evidence-cell">${evidenceImageHtml}${evidenceVideoBtn}</td>
          <td>
            <span class="status-badge ${getStatusBadgeClass(v.status)}">${escapeHTML(v.status)}</span>
            ${reviewButton}
          </td>
        </tr>
      `;
    })
    .join('');

  violationTable.querySelectorAll('img.evidence-thumbnail').forEach(img => {
    if (!img.getAttribute('src')) {
      loadProtectedEvidenceThumbnail(img);
    } else {
      img.addEventListener('error', () => loadProtectedEvidenceThumbnail(img), { once: true });
    }
  });
}

export async function loadProtectedEvidenceThumbnail(img) {
  if (img.dataset.retrying === 'true') return;
  img.dataset.retrying = 'true';

  try {
    const response = await apiFetch(img.dataset.evidenceUrl);
    if (!response.ok) throw new Error('Unable to load evidence thumbnail.');
    const blob = await response.blob();
    img.src = URL.createObjectURL(blob);
  } catch (error) {
    console.error('Thumbnail loading error:', error);
    img.style.display = 'none';
    const errorMessage = img.nextElementSibling;
    if (errorMessage) errorMessage.style.display = 'inline-block';
  }
}

export async function loadTestRecords() {
  const table = document.getElementById('testRecordsTable');
  if (!table) return;

  table.innerHTML = `<tr><td colspan="7" class="empty">Loading test records...</td></tr>`;
  try {
    const records = await getJSON('/api/violations/test-records');
    document.getElementById('testRecordCount').textContent = records.length;

    if (!records.length) {
      table.innerHTML = `<tr><td colspan="7" class="empty">No test records found.</td></tr>`;
      return;
    }

    table.innerHTML = records.map(record => {
      const confidence = Number(record.confidence || 0);
      const confidenceText = confidence <= 1 ? `${(confidence * 100).toFixed(1)}%` : `${confidence.toFixed(1)}%`;
      const date = record.createdAt ? new Date(record.createdAt).toLocaleString() : '-';
      const evidence = record.evidenceImage
        ? `<button type="button" data-action="preview-evidence" data-evidence-url="${escapeHTML(record.evidenceImage)}" class="secondary-btn btn-sm">View Evidence</button>`
        : '—';

      return `
        <tr>
          <td>${escapeHTML(record.violationId || '-')}</td>
          <td>${escapeHTML(record.type || 'Test')}</td>
          <td>${confidenceText}</td>
          <td>${evidence}</td>
          <td>${escapeHTML(record.status || '-')}</td>
          <td>${escapeHTML(date)}</td>
          <td><button type="button" data-action="delete-test-record" data-id="${escapeHTML(record._id)}" class="delete-btn btn-sm">🗑 Delete</button></td>
        </tr>
      `;
    }).join('');
  } catch (error) {
    console.error('Test records loading error:', error);
    table.innerHTML = `<tr><td colspan="7" class="empty">Unable to load test records. Check whether test mode is enabled.</td></tr>`;
  }
}

export async function deleteTestRecord(id) {
  if (!confirm('Are you sure you want to delete this test record?')) return;
  try {
    const response = await apiFetch(`/api/violations/test-records/${encodeURIComponent(id)}`, { method: 'DELETE' });
    const result = await response.json();
    if (!response.ok) throw new Error(result.message || 'Unable to delete test record.');
    alert('Test record deleted successfully.');
    await loadTestRecords();
  } catch (error) {
    console.error('Delete test record error:', error);
    alert('Delete failed: ' + error.message);
  }
}

export async function downloadProtectedCSV() {
  try {
    const response = await apiFetch('/api/violations/export/csv');
    if (!response.ok) throw new Error('Unable to download CSV report.');
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'GreenEye_Violations_Report.csv';
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  } catch (error) {
    console.error('CSV download error:', error);
    alert('CSV download failed: ' + error.message);
  }
}

export async function openEvidencePreview(mediaUrl, mediaType = 'image') {
  const modal = document.getElementById('evidenceModal');
  const image = document.getElementById('evidencePreviewImage');
  const video = document.getElementById('evidencePreviewVideo');
  const title = document.getElementById('evidenceModalTitle');

  if (!modal || !image || !mediaUrl) return;
  image.style.display = 'none';
  if (video) {
    video.style.display = 'none';
    video.pause();
    video.src = '';
  }
  image.src = '';

  try {
    const parsedUrl = new URL(mediaUrl, window.location.origin);
    let finalUrl = '';

    if (parsedUrl.origin === window.location.origin) {
      const response = await apiFetch(parsedUrl.href);
      if (!response.ok) throw new Error('Unable to load evidence media.');
      const blob = await response.blob();
      if (state.evidencePreviewObjectUrl) URL.revokeObjectURL(state.evidencePreviewObjectUrl);
      state.evidencePreviewObjectUrl = URL.createObjectURL(blob);
      finalUrl = state.evidencePreviewObjectUrl;
    } else if (parsedUrl.hostname === 'res.cloudinary.com') {
      finalUrl = parsedUrl.href;
    } else {
      throw new Error('Unsupported evidence URL.');
    }

    if (mediaType === 'video' && video) {
      if (title) title.textContent = 'Evidence Video';
      video.src = finalUrl;
      video.style.display = 'block';
    } else {
      if (title) title.textContent = 'Evidence Image';
      image.src = finalUrl;
      image.style.display = 'block';
    }
    modal.style.display = 'flex';
  } catch (error) {
    console.error('Evidence preview error:', error);
    alert('Unable to load evidence: ' + error.message);
  }
}

export function closeEvidencePreview() {
  const modal = document.getElementById('evidenceModal');
  const image = document.getElementById('evidencePreviewImage');
  const video = document.getElementById('evidencePreviewVideo');

  modal.style.display = 'none';
  image.src = '';
  if (video) {
    video.pause();
    video.src = '';
  }
  if (state.evidencePreviewObjectUrl) {
    URL.revokeObjectURL(state.evidencePreviewObjectUrl);
    state.evidencePreviewObjectUrl = null;
  }
}

export function openReviewModal(violationId) {
  const violation = state.cachedViolations.find(v => v._id === violationId);
  if (!violation) return;

  state.activeReviewViolationId = violationId;
  const summary = document.getElementById('reviewViolationSummary');
  const select = document.getElementById('reviewStudentSelect');
  const fineInput = document.getElementById('reviewFineInput');
  const notesInput = document.getElementById('reviewNotesInput');

  if (summary) {
    summary.textContent = `${violation.violationId} • ${violation.location} • Suggested: ${violation.suggestedStudentId || 'None'}`;
  }
  if (select) {
    select.innerHTML = '<option value="">-- Select Verified Student --</option>' +
      state.cachedStudents.map(s =>
        `<option value="${escapeHTML(s.studentId)}">${escapeHTML(s.studentId)} - ${escapeHTML(s.name)}</option>`
      ).join('');
    select.value = violation.studentId || violation.suggestedStudentId || '';
  }
  if (fineInput) fineInput.value = Number(violation.fineAmount) > 0 ? violation.fineAmount : 100;
  if (notesInput) notesInput.value = '';

  document.getElementById('reviewModal').style.display = 'flex';
}

export function closeReviewModal() {
  state.activeReviewViolationId = null;
  document.getElementById('reviewModal').style.display = 'none';
}

export async function submitViolationReview(decision, onDone) {
  if (!state.activeReviewViolationId) return;
  try {
    const studentId = document.getElementById('reviewStudentSelect')?.value || '';
    const fineAmount = Number(document.getElementById('reviewFineInput')?.value || 100);
    const reviewNotes = document.getElementById('reviewNotesInput')?.value || '';

    const response = await apiFetch(
      `/api/violations/${encodeURIComponent(state.activeReviewViolationId)}/review`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision, studentId, fineAmount, reviewNotes })
      }
    );
    const result = await response.json();
    if (!response.ok) throw new Error(result.message || 'Review update failed.');

    closeReviewModal();
    if (onDone) await onDone();
  } catch (error) {
    alert('Review failed: ' + error.message);
  }
}

export async function openAdminQrModal(violationId) {
  try {
    const res = await apiFetch(`/api/violations/${encodeURIComponent(violationId)}/payment-qr`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.message || 'Unable to generate UPI QR.');
    document.getElementById('qrSummaryText').textContent = `Pay ₹${data.amount} to ${data.payeeName}`;
    document.getElementById('qrCodeImage').src = data.qrDataUrl;
    document.getElementById('qrUpiDetails').textContent = `UPI ID: ${data.upiId} | Note: ${data.note}`;
    document.getElementById('qrModal').style.display = 'flex';
  } catch (error) {
    alert(error.message);
  }
}

export function closeQrModal() {
  document.getElementById('qrModal').style.display = 'none';
}

export async function markFinePaid(id, onDone) {
  const ref = prompt('Enter UPI/Cash transaction reference (optional):', `MANUAL-${Date.now()}`);
  if (ref === null) return;
  try {
    const response = await apiFetch(`/api/violations/${encodeURIComponent(id)}/payment`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ paymentStatus: 'Paid', paymentReference: ref.trim() })
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.message || 'Could not update payment');
    if (onDone) await onDone();
  } catch (error) {
    alert('Could not mark fine as paid: ' + error.message);
  }
}

export async function handlePaymentClaim(id, action, onDone) {
  const promptText = action === 'Verified'
    ? 'Verify student-submitted UPI UTR and mark this fine as Paid?'
    : 'Reject this student payment claim?';
  if (!confirm(promptText)) return;

  try {
    const response = await apiFetch(`/api/violations/${encodeURIComponent(id)}/payment-claim`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action })
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.message || 'Unable to process payment claim.');
    if (onDone) await onDone();
  } catch (error) {
    alert(error.message);
  }
}

export async function markViolationReviewed(id, onDone) {
  try {
    const response = await apiFetch(`/api/violations/${encodeURIComponent(id)}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'Reviewed' })
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.message || 'Unable to update violation');
    if (onDone) await onDone();
  } catch (error) {
    alert('Could not update violation: ' + error.message);
  }
}

export async function runSafeLitterTest() {
  const fileInput = document.getElementById('testImageInput');
  const message = document.getElementById('testImageMessage');
  const file = fileInput.files[0];

  if (!file) {
    message.textContent = 'Please select a sample image first.';
    message.className = 'form-message error';
    return;
  }

  const formData = new FormData();
  formData.append('file', file);
  message.textContent = 'Analyzing image with YOLO. Please wait...';
  message.className = 'form-message';

  try {
    const response = await apiFetch('/api/violations/analyze-test-save', { method: 'POST', body: formData });
    const result = await response.json();
    if (!response.ok) throw new Error(result.message || 'AI test failed.');

    if (result.litterDetected) {
      message.textContent = 'Success! Litter detected. Test record saved with ₹0 fine.';
      message.className = 'form-message success';
      await loadTestRecords();
    } else {
      message.textContent = 'Test completed. No litter detected, so no record was created.';
      message.className = 'form-message';
    }
  } catch (error) {
    console.error('Safe AI test error:', error);
    message.textContent = 'Test failed: ' + error.message;
    message.className = 'form-message error';
  }
}
