import { apiFetch, getJSON, escapeHTML, getStatusBadgeClass } from './core.js';

export async function loadAppeals() {
  const table = document.getElementById('appealsTable');
  if (!table) return;
  try {
    const appeals = await getJSON('/api/appeals');
    if (!appeals.length) {
      table.innerHTML = '<tr><td colspan="8" class="empty">No student appeals submitted yet.</td></tr>';
      return;
    }
    table.innerHTML = appeals.map(a => {
      const v = a.violation;
      const evBtns = [];
      if (v?.evidenceImage) {
        evBtns.push(`<button type="button" class="secondary-btn" data-action="preview-evidence" data-evidence-url="${escapeHTML(v.evidenceImage)}" data-media-type="image">🖼</button>`);
      }
      if (v?.evidenceVideo) {
        evBtns.push(`<button type="button" class="secondary-btn" data-action="preview-evidence" data-evidence-url="${escapeHTML(v.evidenceVideo)}" data-media-type="video">🎬</button>`);
      }
      const isOpen = ['Pending', 'Under Review'].includes(a.status);
      const actionBtns = isOpen
        ? `
          <button type="button" class="secondary-btn" data-action="appeal-review" data-id="${escapeHTML(a._id)}">Under Review</button>
          <button type="button" class="primary-btn" data-action="appeal-approve" data-id="${escapeHTML(a._id)}">Approve</button>
          <button type="button" class="delete-btn table-btn" data-action="appeal-reject" data-id="${escapeHTML(a._id)}">Reject</button>
        `
        : 'Closed';

      return `
        <tr>
          <td>${escapeHTML(a.appealId)}</td>
          <td>${escapeHTML(a.violationId)}</td>
          <td>${escapeHTML(a.studentId)}<br><small>${escapeHTML(a.studentName || '')}</small></td>
          <td>${escapeHTML(a.reason)}${a.evidenceNote ? `<br><small>Note: ${escapeHTML(a.evidenceNote)}</small>` : ''}</td>
          <td>${evBtns.length ? evBtns.join(' ') : '—'}</td>
          <td><span class="status-badge ${getStatusBadgeClass(a.status)}">${escapeHTML(a.status)}</span></td>
          <td>${escapeHTML(a.adminDecision || '-')}</td>
          <td>${actionBtns}</td>
        </tr>
      `;
    }).join('');
  } catch (error) {
    console.error('Appeals load error:', error);
    table.innerHTML = '<tr><td colspan="8" class="empty">Unable to load appeals.</td></tr>';
  }
}

export async function handleAppealDecision(appealId, status, onUpdated) {
  let adminDecision = '';
  if (status === 'Approved' || status === 'Rejected') {
    adminDecision = prompt(`Enter administrative decision note for ${status} appeal:`);
    if (adminDecision === null) return;
    if (!adminDecision.trim()) {
      alert('Administrative decision note is required.');
      return;
    }
  }
  try {
    const res = await apiFetch(`/api/appeals/${encodeURIComponent(appealId)}/decision`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status, adminDecision: adminDecision.trim() })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.message || 'Appeal decision update failed.');
    await loadAppeals();
    await loadNotificationLogs();
    if (onUpdated) await onUpdated();
  } catch (error) {
    alert(error.message);
  }
}

export async function loadNotificationLogs() {
  const table = document.getElementById('notificationsTable');
  if (!table) return;
  try {
    const logs = await getJSON('/api/notifications');
    if (!logs.length) {
      table.innerHTML = '<tr><td colspan="7" class="empty">No email notification events recorded yet.</td></tr>';
      return;
    }
    table.innerHTML = logs.map(l => `
      <tr>
        <td>${escapeHTML(l.eventType)}</td>
        <td>${escapeHTML(l.recipientEmail)} (${escapeHTML(l.recipientRole)})</td>
        <td>${escapeHTML(l.relatedId || '-')}</td>
        <td>${escapeHTML(l.subject)}</td>
        <td><span class="status-badge ${getStatusBadgeClass(l.status)}">${escapeHTML(l.status)}</span></td>
        <td>${escapeHTML(l.errorMessage || l.messageId || 'OK')}</td>
        <td>${escapeHTML(l.createdAt ? new Date(l.createdAt).toLocaleString() : '-')}</td>
      </tr>
    `).join('');
  } catch (error) {
    console.error('Notification logs error:', error);
    table.innerHTML = '<tr><td colspan="7" class="empty">Unable to load notification logs.</td></tr>';
  }
}
