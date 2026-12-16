import { state, apiFetch, getJSON, escapeHTML } from './core.js';
import { updateFaceEnrollmentBadge, refreshFaceIndex } from './face.js';

export function loadStudentsTable(students) {
  const studentTable = document.getElementById('studentTable');
  const faceStudentSelect = document.getElementById('faceStudentSelect');

  if (faceStudentSelect) {
    const previousSelection = faceStudentSelect.value;
    faceStudentSelect.innerHTML = `<option value="">Select a registered student</option>`;
    students.forEach(student => {
      const option = document.createElement('option');
      option.value = student.studentId;
      option.textContent = `${student.studentId} - ${student.name}`;
      faceStudentSelect.appendChild(option);
    });
    if (previousSelection) faceStudentSelect.value = previousSelection;
    updateFaceEnrollmentBadge(faceStudentSelect.value);
  }

  if (!students.length) {
    studentTable.innerHTML = `<tr><td colspan="7" class="empty">No students registered yet.</td></tr>`;
    return;
  }

  studentTable.innerHTML = students
    .map(student => `
      <tr>
        <td><strong>${escapeHTML(student.studentId)}</strong></td>
        <td>${escapeHTML(student.name)}</td>
        <td>${escapeHTML(student.department || 'CSE')}</td>
        <td>${student.semester || '-'}</td>
        <td>${escapeHTML(student.email)}</td>
        <td>${escapeHTML(student.phone || '-')}</td>
        <td>
          <button type="button" class="table-btn edit-btn" data-action="edit-student" data-student-id="${escapeHTML(student.studentId)}">✏️</button>
          <button type="button" class="table-btn delete-btn" data-action="delete-student" data-student-id="${escapeHTML(student.studentId)}">🗑️</button>
        </td>
      </tr>
    `)
    .join('');
}

export async function editStudent(studentId) {
  try {
    const student = await getJSON(`/api/students/${encodeURIComponent(studentId)}`);
    state.editingStudentId = student.studentId;
    document.getElementById('editStudentIdLabel').textContent = student.studentId;
    document.getElementById('editStudentName').value = student.name || '';
    document.getElementById('editStudentEmail').value = student.email || '';
    document.getElementById('editStudentPhone').value = student.phone || '';
    document.getElementById('editStudentDepartment').value = student.department || 'CSE';
    document.getElementById('editStudentSemester').value = String(student.semester || 7);
    document.getElementById('editStudentPassword').value = '';
    document.getElementById('editResetFaceCheckbox').checked = false;
    document.getElementById('editStudentMsg').textContent = '';
    document.getElementById('editStudentModal').style.display = 'flex';
  } catch (error) {
    console.error(error);
    alert(`Unable to open student editor: ${error.message}`);
  }
}

export function closeEditStudentModal() {
  state.editingStudentId = null;
  const modal = document.getElementById('editStudentModal');
  if (modal) modal.style.display = 'none';
}

export async function saveEditStudent(onSaved) {
  if (!state.editingStudentId) return;
  const msg = document.getElementById('editStudentMsg');
  const saveBtn = document.getElementById('saveEditStudentBtn');

  const payload = {
    name: document.getElementById('editStudentName').value.trim(),
    email: document.getElementById('editStudentEmail').value.trim(),
    phone: document.getElementById('editStudentPhone').value.trim(),
    department: document.getElementById('editStudentDepartment').value,
    semester: Number(document.getElementById('editStudentSemester').value)
  };

  const newPassword = document.getElementById('editStudentPassword').value.trim();
  if (newPassword) {
    if (newPassword.length < 6) {
      msg.textContent = 'Portal password must be at least 6 characters.';
      msg.className = 'form-message error';
      return;
    }
    payload.password = newPassword;
  }

  if (document.getElementById('editResetFaceCheckbox').checked) {
    payload.faceDescriptors = [];
    payload.faceConsentGiven = false;
    payload.faceEnrollmentSource = null;
  }

  try {
    if (saveBtn) saveBtn.disabled = true;
    msg.textContent = 'Saving changes...';
    msg.className = 'form-message';

    const response = await apiFetch(`/api/students/${encodeURIComponent(state.editingStudentId)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.message || 'Unable to update student');

    closeEditStudentModal();
    await refreshFaceIndex();
    if (onSaved) await onSaved();
  } catch (error) {
    console.error(error);
    msg.textContent = error.message;
    msg.className = 'form-message error';
  } finally {
    if (saveBtn) saveBtn.disabled = false;
  }
}

export async function deleteStudent(studentId, onDeleted) {
  if (!confirm(`Are you sure you want to delete student ${studentId}?`)) return;
  try {
    const response = await apiFetch(`/api/students/${encodeURIComponent(studentId)}`, { method: 'DELETE' });
    const result = await response.json();
    if (!response.ok) throw new Error(result.message || 'Unable to delete student');
    alert('Student deleted successfully.');
    await refreshFaceIndex();
    if (onDeleted) await onDeleted();
  } catch (error) {
    console.error(error);
    alert(`Delete failed: ${error.message}`);
  }
}

export function initStudentForm(onCreated) {
  document.getElementById('studentForm')?.addEventListener('submit', async event => {
    event.preventDefault();
    const form = event.target;
    const formMessage = document.getElementById('formMsg');
    const data = Object.fromEntries(new FormData(form));
    data.semester = Number(data.semester);

    try {
      formMessage.textContent = 'Registering student...';
      formMessage.className = 'form-message';

      const response = await apiFetch('/api/students', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data)
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.message || 'Unable to register student');

      formMessage.textContent = '✓ Student registered successfully.';
      formMessage.className = 'form-message success';
      form.reset();
      form.querySelector('[name="semester"]').value = '7';
      if (onCreated) await onCreated();
    } catch (error) {
      console.error(error);
      formMessage.textContent = error.message;
      formMessage.className = 'form-message error';
    }
  });
}
