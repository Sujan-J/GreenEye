export const state = {
  faceModelsLoaded: false,
  faceStream: null,
  identifiedStudentId: null,
  cachedStudents: [],
  faceIndexStudents: [],
  cachedViolations: [],
  surveillanceTimer: null,
  surveillanceRecords: [],
  surveillanceCurrentPage: 1,
  surveillancePageSize: 10,
  violationsCurrentPage: 1,
  violationsPageSize: 10,
  surveillanceRunning: false,
  litterDetectionRunning: false,
  videoAnalysisRunning: false,
  consecutiveSurveillanceFailures: 0,
  liveCameraBaselineReady: false,
  consecutiveClearFrames: 0,
  violationStatusFilter: localStorage.getItem('violationStatusFilter') || 'All',
  evidencePreviewObjectUrl: null,
  activeReviewViolationId: null,
  editingStudentId: null,
  eventSource: null
};

export function escapeHTML(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

export function isPendingViolationStatus(status) {
  return ['Pending Admin Review', 'Suspected Littering', 'Pending Review'].includes(status);
}

export function isConfirmedViolationStatus(status) {
  return ['Confirmed Violation', 'Approved', 'Reviewed', 'Paid'].includes(status);
}

export function getStatusBadgeClass(status) {
  if (['Confirmed Violation', 'Approved', 'Reviewed', 'Paid', 'Sent', 'Verified'].includes(status)) {
    return 'badge-confirmed';
  }
  if (['Rejected Violation', 'Rejected', 'Unpaid', 'Failed'].includes(status)) {
    return 'badge-rejected';
  }
  if (['Pending Admin Review', 'Suspected Littering', 'Pending Review', 'Pending', 'Under Review', 'Submitted'].includes(status)) {
    return 'badge-pending';
  }
  return 'badge-neutral';
}

export async function apiFetch(url, options = {}) {
  const token = localStorage.getItem('greeneyeToken');
  const headers = new Headers(options.headers || {});
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  const response = await fetch(url, { ...options, headers });
  if (response.status === 401) {
    localStorage.removeItem('greeneyeToken');
    window.location.replace('/login.html');
    throw new Error('Session expired. Please log in again.');
  }
  return response;
}

export async function getJSON(url) {
  const response = await apiFetch(url);
  if (!response.ok) {
    throw new Error(`Request failed: ${response.status}`);
  }
  return response.json();
}

export function showToast(title, body = '', variant = 'info') {
  const container = document.getElementById('realtimeToastContainer');
  if (!container) return;

  const toast = document.createElement('div');
  toast.className = `realtime-toast toast-${variant}`;
  toast.innerHTML = `
    <strong>${escapeHTML(title)}</strong>
    ${body ? `<div>${escapeHTML(body)}</div>` : ''}
  `;
  container.appendChild(toast);

  setTimeout(() => {
    toast.classList.add('toast-fade');
    setTimeout(() => toast.remove(), 300);
  }, 5000);
}
