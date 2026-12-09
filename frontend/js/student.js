function getBadgeClass(status) {
  if (['Confirmed Violation', 'Approved', 'Paid'].includes(status)) return 'badge-confirmed';
  if (['Rejected Violation', 'Rejected', 'Unpaid'].includes(status)) return 'badge-rejected';
  if (['Pending', 'Under Review'].includes(status)) return 'badge-pending';
  return 'badge-neutral';
}

function escapeHTML(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

async function apiFetch(url, options = {}) {
  const token = localStorage.getItem('greeneyeToken');
  const headers = new Headers(options.headers || {});
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  const response = await fetch(url, { ...options, headers });
  if (response.status === 401 || response.status === 403) {
    localStorage.removeItem('greeneyeToken');
    localStorage.removeItem('greeneyeRole');
    window.location.replace('/login.html');
    throw new Error('Authentication required.');
  }
  return response;
}

function applyTheme(theme) {
  const btn = document.getElementById('themeToggle');
  if (theme === 'dark') {
    document.body.classList.add('dark-theme');
    if (btn) btn.textContent = '☀️ Light Mode';
  } else {
    document.body.classList.remove('dark-theme');
    if (btn) btn.textContent = '🌙 Dark Mode';
  }
}

async function loadStudentPortal() {
  try {
    const [meRes, violRes, appealRes] = await Promise.all([
      apiFetch('/api/student/me'),
      apiFetch('/api/student/violations'),
      apiFetch('/api/student/appeals')
    ]);

    const student = await meRes.json();
    const violations = await violRes.json();
    const appeals = await appealRes.json();

    document.getElementById('studentProfileName').textContent = student.name || 'Student';
    document.getElementById('studentProfileId').textContent = `${student.studentId} • ${student.department}`;
    document.getElementById('studentAvatar').textContent = (student.name || 'S').charAt(0).toUpperCase();

    const unpaid = violations
      .filter(v => v.paymentStatus !== 'Paid')
      .reduce((acc, v) => acc + Number(v.fineAmount || 0), 0);
    const paid = violations
      .filter(v => v.paymentStatus === 'Paid')
      .reduce((acc, v) => acc + Number(v.fineAmount || 0), 0);

    document.getElementById('studentViolationCount').textContent = violations.length;
    document.getElementById('studentUnpaidAmount').textContent = `₹${unpaid}`;
    document.getElementById('studentPaidAmount').textContent = `₹${paid}`;
    document.getElementById('studentAppealCount').textContent = appeals.length;

    const vTable = document.getElementById('studentViolationsTable');
    if (!violations.length) {
      vTable.innerHTML = '<tr><td colspan="7" class="empty">No confirmed violations assigned to your account.</td></tr>';
    } else {
      vTable.innerHTML = violations.map(v => {
        const evidenceBtns = [];
        if (v.evidenceImage) {
          evidenceBtns.push(`<button type="button" class="secondary-btn" data-action="preview-img" data-url="${escapeHTML(v.evidenceImage)}">🖼 Image</button>`);
        }
        if (v.evidenceVideo) {
          evidenceBtns.push(`<button type="button" class="secondary-btn" data-action="preview-vid" data-url="${escapeHTML(v.evidenceVideo)}">🎬 Video</button>`);
        }
        const canRespond =
          (v.status === 'Confirmed Violation' || v.status === 'Approved') &&
          v.paymentStatus !== 'Paid' &&
          v.studentDecision === 'Pending';

        const qrBtn = v.fineGenerated && v.fineAmount > 0 && v.paymentStatus !== 'Paid'
          ? `<button type="button" class="primary-btn" data-action="show-qr" data-id="${escapeHTML(v._id)}">📱 Pay UPI</button>`
          : '';

        const acceptBtn = canRespond
          ? `<button type="button" class="secondary-btn" data-action="accept-fine" data-id="${escapeHTML(v._id)}">✓ Accept</button>`
          : '';

        const appealBtn = canRespond
          ? `<button type="button" class="delete-btn table-btn" data-action="submit-appeal" data-id="${escapeHTML(v._id)}">⚖️ Appeal</button>`
          : '';

        return `
          <tr>
            <td>${escapeHTML(v.violationId)}</td>
            <td>${escapeHTML(v.cameraId ? `${v.cameraId} (${v.location})` : v.location)}</td>
            <td>₹${Number(v.fineAmount || 0)}</td>
            <td><span class="status-badge ${getBadgeClass(v.paymentStatus || 'Unpaid')}">${escapeHTML(v.paymentStatus || 'Unpaid')}</span>${v.paymentReference ? `<br><small>${escapeHTML(v.paymentReference)}</small>` : ''}</td>
            <td>${evidenceBtns.length ? evidenceBtns.join(' ') : '—'}</td>
            <td><span class="status-badge ${getBadgeClass(v.status)}">${escapeHTML(v.status)}</span> <small>(${escapeHTML(v.studentDecision || 'Pending')})</small></td>
            <td>${qrBtn} ${acceptBtn} ${appealBtn}</td>
          </tr>
        `;
      }).join('');
    }

    const aTable = document.getElementById('studentAppealsTable');
    if (!appeals.length) {
      aTable.innerHTML = '<tr><td colspan="6" class="empty">No appeals submitted yet.</td></tr>';
    } else {
      aTable.innerHTML = appeals.map(a => `
        <tr>
          <td>${escapeHTML(a.appealId)}</td>
          <td>${escapeHTML(a.violationId)}</td>
          <td>${escapeHTML(a.reason)}</td>
          <td><span class="status-badge ${getBadgeClass(a.status)}">${escapeHTML(a.status)}</span></td>
          <td>${escapeHTML(a.adminDecision || 'Awaiting review')}</td>
          <td>${escapeHTML(a.createdAt ? new Date(a.createdAt).toLocaleString() : '-')}</td>
        </tr>
      `).join('');
    }
  } catch (error) {
    console.error('Student portal error:', error);
  }
}

function openEvidenceModal(type, url) {
  const modal = document.getElementById('evidenceModal');
  const img = document.getElementById('evidencePreviewImage');
  const vid = document.getElementById('evidencePreviewVideo');
  const title = document.getElementById('evidenceModalTitle');

  img.style.display = 'none';
  vid.style.display = 'none';
  vid.pause();
  vid.src = '';
  img.src = '';

  if (type === 'video') {
    title.textContent = 'Evidence Video';
    vid.src = url;
    vid.style.display = 'block';
  } else {
    title.textContent = 'Evidence Image';
    img.src = url;
    img.style.display = 'block';
  }
  modal.style.display = 'flex';
}

function closeEvidenceModal() {
  const modal = document.getElementById('evidenceModal');
  const vid = document.getElementById('evidencePreviewVideo');
  const img = document.getElementById('evidencePreviewImage');
  vid.pause();
  vid.src = '';
  img.src = '';
  modal.style.display = 'none';
}

async function openQrModal(violationObjectId) {
  try {
    const res = await apiFetch(`/api/student/violations/${encodeURIComponent(violationObjectId)}/payment-qr`);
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

function closeQrModal() {
  document.getElementById('qrModal').style.display = 'none';
}

async function acceptFine(violationObjectId) {
  if (!confirm('Accept this violation and fine?')) return;
  const res = await apiFetch(`/api/student/violations/${encodeURIComponent(violationObjectId)}/accept`, {
    method: 'POST'
  });
  const data = await res.json();
  if (!res.ok) {
    alert(data.message || 'Failed to accept fine.');
    return;
  }
  await loadStudentPortal();
}

async function submitAppeal(violationObjectId) {
  const reason = prompt('Enter mandatory appeal reason explaining why you are rejecting this fine:');
  if (reason === null) return;
  if (reason.trim().length < 5) {
    alert('Please provide at least 5 characters explaining your appeal.');
    return;
  }
  const res = await apiFetch('/api/student/appeals', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ violationObjectId, reason: reason.trim() })
  });
  const data = await res.json();
  if (!res.ok) {
    alert(data.message || 'Failed to submit appeal.');
    return;
  }
  alert(`Appeal ${data.appeal.appealId} submitted.`);
  await loadStudentPortal();
}

if (!localStorage.getItem('greeneyeToken') || localStorage.getItem('greeneyeRole') !== 'student') {
  window.location.replace('/login.html');
} else {
  applyTheme(localStorage.getItem('greenEyeTheme') || 'light');
  loadStudentPortal();

  document.getElementById('themeToggle')?.addEventListener('click', () => {
    const next = document.body.classList.contains('dark-theme') ? 'light' : 'dark';
    localStorage.setItem('greenEyeTheme', next);
    applyTheme(next);
  });

  document.getElementById('logoutBtn')?.addEventListener('click', () => {
    localStorage.removeItem('greeneyeToken');
    localStorage.removeItem('greeneyeRole');
    window.location.replace('/login.html');
  });

  document.getElementById('studentViolationsTable')?.addEventListener('click', event => {
    const btn = event.target.closest('button[data-action]');
    if (!btn) return;
    const { action, id, url } = btn.dataset;
    if (action === 'preview-img' && url) openEvidenceModal('image', url);
    else if (action === 'preview-vid' && url) openEvidenceModal('video', url);
    else if (action === 'show-qr' && id) openQrModal(id);
    else if (action === 'accept-fine' && id) acceptFine(id);
    else if (action === 'submit-appeal' && id) submitAppeal(id);
  });
}
