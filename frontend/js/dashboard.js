import { state, getJSON, showToast, isPendingViolationStatus, isConfirmedViolationStatus } from './modules/core.js';
import { updateAnalyticsCharts } from './modules/charts.js';
import {
  loadFaceModels,
  refreshFaceIndex,
  startFaceCamera,
  enrollFace,
  enrollFaceFromPhotos,
  updateFaceEnrollmentBadge,
  identifyFace
} from './modules/face.js';
import {
  syncViolationFilterButtons,
  setViolationStatusFilter,
  renderViolationsTable,
  changeViolationsPage,
  loadTestRecords,
  deleteTestRecord,
  downloadProtectedCSV,
  openEvidencePreview,
  closeEvidencePreview,
  openReviewModal,
  closeReviewModal,
  submitViolationReview,
  openAdminQrModal,
  closeQrModal,
  markFinePaid,
  handlePaymentClaim,
  markViolationReviewed,
  runSafeLitterTest
} from './modules/violations.js';
import {
  analyzeUploadedVideo,
  loadSurveillanceActivity,
  filterSurveillanceActivity,
  changeSurveillancePage,
  changeSurveillancePageSize,
  clearSurveillanceFilters,
  exportSurveillanceCSV,
  startSurveillance,
  stopSurveillance,
  loadCameras,
  addCamera,
  setSurveillanceRefreshHandler
} from './modules/surveillance.js';
import {
  loadStudentsTable,
  editStudent,
  closeEditStudentModal,
  saveEditStudent,
  deleteStudent,
  initStudentForm
} from './modules/students.js';
import { loadAppeals, handleAppealDecision, loadNotificationLogs } from './modules/appeals.js';

export async function loadData() {
  try {
    const [students, violations] = await Promise.all([
      getJSON('/api/students?includeDescriptors=false'),
      getJSON('/api/violations')
    ]);

    state.cachedStudents = students;
    state.cachedViolations = violations;

    updateAnalyticsCharts(violations);

    document.getElementById('studentCount').textContent = students.length;
    document.getElementById('violationCount').textContent = violations.length;
    document.getElementById('pendingCount').textContent =
      violations.filter(v => isPendingViolationStatus(v.status)).length;
    document.getElementById('fineCount').textContent =
      violations.filter(v => Number(v.fineAmount) > 0).length;

    const paidFines = violations
      .filter(v => v.paymentStatus === 'Paid')
      .reduce((total, v) => total + Number(v.fineAmount || 0), 0);
    const unpaidFines = violations
      .filter(v => v.paymentStatus !== 'Paid')
      .reduce((total, v) => total + Number(v.fineAmount || 0), 0);
    const totalFineAmount = paidFines + unpaidFines;

    document.getElementById('fineTotalAmount').textContent = `₹${totalFineAmount}`;
    document.getElementById('finePaidAmount').textContent = `₹${paidFines}`;
    document.getElementById('fineUnpaidAmount').textContent = `₹${unpaidFines}`;
    document.getElementById('reportTotalViolations').textContent = violations.length;

    const pendingReviewCount = violations.filter(v => isPendingViolationStatus(v.status)).length;
    const reviewedCount = violations.filter(v => isConfirmedViolationStatus(v.status)).length;

    document.getElementById('reportPendingReview').textContent = pendingReviewCount;
    document.getElementById('reportPaidFines').textContent = `₹${paidFines}`;
    document.getElementById('reportUnpaidFines').textContent = `₹${unpaidFines}`;

    const pendingPercentage = violations.length
      ? Math.round((pendingReviewCount / violations.length) * 100)
      : 0;
    document.getElementById('pendingReviewBar').style.width = `${pendingPercentage}%`;
    document.getElementById('pendingReviewBar').textContent = `${pendingPercentage}% Pending`;
    document.getElementById('reviewStatusText').textContent =
      `${pendingReviewCount} pending review • ${reviewedCount} reviewed`;

    syncViolationFilterButtons();
    renderViolationsTable(violations);
    loadStudentsTable(students);
  } catch (error) {
    console.error('Dashboard loading error:', error);
    document.getElementById('violationTable').innerHTML =
      `<tr><td colspan="8" class="empty">Unable to load violation data.</td></tr>`;
    document.getElementById('studentTable').innerHTML =
      `<tr><td colspan="7" class="empty">Unable to load student data.</td></tr>`;
  }
}

async function refreshAllData() {
  await Promise.all([loadData(), loadSurveillanceActivity(true), loadNotificationLogs()]);
}

function connectRealtimeEvents() {
  const token = localStorage.getItem('greeneyeToken');
  if (!token || typeof EventSource === 'undefined') return;

  if (state.eventSource) {
    state.eventSource.close();
  }

  const es = new EventSource(`/api/events?token=${encodeURIComponent(token)}`);
  state.eventSource = es;

  es.addEventListener('violation:created', event => {
    const payload = JSON.parse(event.data || '{}').data || {};
    showToast('New Littering Detection', `${payload.violationId || 'Incident'} at ${payload.location || 'Campus'}`, 'warning');
    loadData();
    loadSurveillanceActivity(true);
  });

  es.addEventListener('violation:updated', () => {
    loadData();
    loadSurveillanceActivity(true);
  });

  es.addEventListener('appeal:created', event => {
    const payload = JSON.parse(event.data || '{}').data || {};
    showToast('New Student Appeal', `${payload.appealId || ''} (${payload.studentId || ''})`, 'info');
    loadAppeals();
  });

  es.addEventListener('appeal:updated', () => {
    loadAppeals();
    loadData();
  });

  es.addEventListener('payment:claimed', event => {
    const payload = JSON.parse(event.data || '{}').data || {};
    showToast('Student UTR Submitted', `${payload.violationId || ''} • Ref: ${payload.paymentClaimReference || ''}`, 'success');
    loadData();
  });

  es.addEventListener('payment:updated', () => {
    loadData();
    loadNotificationLogs();
  });

  es.addEventListener('camera:updated', () => {
    loadCameras();
  });
}

function updateActiveNavigation() {
  const currentHash = window.location.hash || '#dashboard';
  document.querySelectorAll('.sidebar nav a').forEach(link => {
    link.classList.toggle('active', link.getAttribute('href') === currentHash);
  });
}

function applyTheme(theme) {
  const themeToggle = document.getElementById('themeToggle');
  if (theme === 'dark') {
    document.body.classList.add('dark-theme');
    if (themeToggle) themeToggle.textContent = '☀️ Light Mode';
  } else {
    document.body.classList.remove('dark-theme');
    if (themeToggle) themeToggle.textContent = '🌙 Dark Mode';
  }
}

// Expose handlers used by inline HTML attributes
Object.assign(window, {
  state,
  loadData,
  setViolationStatusFilter,
  changeViolationsPage,
  downloadProtectedCSV,
  loadTestRecords,
  runSafeLitterTest,
  loadSurveillanceActivity,
  exportSurveillanceCSV,
  filterSurveillanceActivity,
  clearSurveillanceFilters,
  changeSurveillancePage,
  changeSurveillancePageSize,
  loadAppeals,
  loadNotificationLogs,
  closeEvidencePreview,
  closeReviewModal,
  closeQrModal,
  closeEditStudentModal,
  setSurveillancePage: dir => changeSurveillancePage(dir)
});

Object.defineProperty(window, 'surveillanceCurrentPage', {
  get: () => state.surveillanceCurrentPage,
  set: val => { state.surveillanceCurrentPage = val; }
});

setSurveillanceRefreshHandler(loadData);

if (!localStorage.getItem('greeneyeToken')) {
  window.location.replace('/login.html');
} else if (localStorage.getItem('greeneyeRole') === 'student') {
  window.location.replace('/student.html');
} else {
  loadData();
  loadFaceModels();
  refreshFaceIndex();
  loadCameras();
  loadTestRecords();
  loadSurveillanceActivity();
  loadAppeals();
  loadNotificationLogs();
  connectRealtimeEvents();

  setInterval(() => {
    loadSurveillanceActivity(true);
  }, 30000);
}

initStudentForm(async () => {
  await loadData();
});

document.getElementById('faceStudentSelect')?.addEventListener('change', event => {
  updateFaceEnrollmentBadge(event.target.value);
});

document.getElementById('violationTable')?.addEventListener('click', event => {
  const btn = event.target.closest('button[data-action]');
  if (!btn) return;
  const { action, id, evidenceUrl, mediaType } = btn.dataset;
  if (action === 'mark-paid' && id) markFinePaid(id, refreshAllData);
  else if (action === 'verify-claim' && id) handlePaymentClaim(id, 'Verified', refreshAllData);
  else if (action === 'reject-claim' && id) handlePaymentClaim(id, 'Rejected', refreshAllData);
  else if (action === 'open-review' && id) openReviewModal(id);
  else if (action === 'show-qr' && id) openAdminQrModal(id);
  else if (action === 'mark-reviewed' && id) markViolationReviewed(id, refreshAllData);
  else if (action === 'preview-evidence' && evidenceUrl) openEvidencePreview(evidenceUrl, mediaType || 'image');
});

document.getElementById('appealsTable')?.addEventListener('click', event => {
  const btn = event.target.closest('button[data-action]');
  if (!btn) return;
  const { action, id, evidenceUrl, mediaType } = btn.dataset;
  if (action === 'appeal-review' && id) handleAppealDecision(id, 'Under Review', loadData);
  else if (action === 'appeal-approve' && id) handleAppealDecision(id, 'Approved', loadData);
  else if (action === 'appeal-reject' && id) handleAppealDecision(id, 'Rejected', loadData);
  else if (action === 'preview-evidence' && evidenceUrl) openEvidencePreview(evidenceUrl, mediaType || 'image');
});

document.getElementById('confirmViolationBtn')?.addEventListener('click', () =>
  submitViolationReview('Confirmed Violation', refreshAllData)
);
document.getElementById('rejectViolationBtn')?.addEventListener('click', () =>
  submitViolationReview('Rejected Violation', refreshAllData)
);
document.getElementById('enrollPhotoBtn')?.addEventListener('click', enrollFaceFromPhotos);
document.getElementById('addCameraBtn')?.addEventListener('click', addCamera);

document.getElementById('testRecordsTable')?.addEventListener('click', event => {
  const btn = event.target.closest('button[data-action]');
  if (!btn) return;
  const { action, id, evidenceUrl } = btn.dataset;
  if (action === 'delete-test-record' && id) deleteTestRecord(id);
  else if (action === 'preview-evidence' && evidenceUrl) openEvidencePreview(evidenceUrl);
});

document.getElementById('surveillanceTable')?.addEventListener('click', event => {
  const btn = event.target.closest('button[data-action]');
  if (!btn) return;
  if (btn.dataset.action === 'preview-evidence' && btn.dataset.evidenceUrl) {
    openEvidencePreview(btn.dataset.evidenceUrl);
  }
});

document.getElementById('studentTable')?.addEventListener('click', event => {
  const btn = event.target.closest('button[data-action]');
  if (!btn) return;
  const { action, studentId } = btn.dataset;
  if (action === 'edit-student' && studentId) editStudent(studentId);
  else if (action === 'delete-student' && studentId) deleteStudent(studentId, loadData);
});

document.getElementById('analyzeVideoBtn')?.addEventListener('click', analyzeUploadedVideo);
document.getElementById('startCameraBtn')?.addEventListener('click', startFaceCamera);
document.getElementById('captureFaceBtn')?.addEventListener('click', enrollFace);
document.getElementById('identifyFaceBtn')?.addEventListener('click', identifyFace);
document.getElementById('startSurveillanceBtn')?.addEventListener('click', startSurveillance);
document.getElementById('stopSurveillanceBtn')?.addEventListener('click', stopSurveillance);
document.getElementById('saveEditStudentBtn')?.addEventListener('click', () => saveEditStudent(loadData));

window.addEventListener('hashchange', updateActiveNavigation);
updateActiveNavigation();

const savedTheme = localStorage.getItem('greenEyeTheme') || 'light';
applyTheme(savedTheme);

document.getElementById('themeToggle')?.addEventListener('click', () => {
  const newTheme = document.body.classList.contains('dark-theme') ? 'light' : 'dark';
  localStorage.setItem('greenEyeTheme', newTheme);
  applyTheme(newTheme);
});

document.getElementById('logoutBtn')?.addEventListener('click', () => {
  if (state.eventSource) state.eventSource.close();
  localStorage.removeItem('greeneyeToken');
  localStorage.removeItem('greeneyeRole');
  window.location.replace('/login.html');
});
