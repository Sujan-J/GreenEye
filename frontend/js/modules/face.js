import { state, apiFetch, getJSON, escapeHTML } from './core.js';

export async function loadFaceModels() {
  try {
    console.log('Loading face recognition models...');
    await faceapi.nets.tinyFaceDetector.loadFromUri('/models');
    await faceapi.nets.faceLandmark68Net.loadFromUri('/models');
    await faceapi.nets.faceRecognitionNet.loadFromUri('/models');
    state.faceModelsLoaded = true;
    console.log('Face recognition models loaded successfully.');
  } catch (error) {
    console.error('Failed to load face recognition models:', error);
  }
}

export async function refreshFaceIndex() {
  try {
    state.faceIndexStudents = await getJSON('/api/students/face-index');
  } catch (error) {
    console.warn('Unable to refresh face index:', error.message);
  }
  return state.faceIndexStudents;
}

export async function startFaceCamera() {
  const video = document.getElementById('faceVideo');
  const placeholder = document.getElementById('cameraPlaceholder');
  const captureButton = document.getElementById('captureFaceBtn');
  const identifyButton = document.getElementById('identifyFaceBtn');
  const message = document.getElementById('faceMessage');

  try {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error(
        window.isSecureContext
          ? 'Camera API is not supported in this browser.'
          : 'Live phone camera requires HTTPS (or localhost). Use Photo/Video Upload on plain HTTP.'
      );
    }

    state.faceStream = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user' },
      audio: false
    });

    video.srcObject = state.faceStream;
    video.style.display = 'block';
    placeholder.style.display = 'none';
    captureButton.disabled = false;
    identifyButton.disabled = false;

    message.textContent = 'Camera started. Position your face clearly in the frame.';
    message.className = 'form-message success';
  } catch (error) {
    console.error('Camera error:', error);
    message.textContent = !window.isSecureContext
      ? 'Live phone camera requires HTTPS (or localhost). Use Photo/Video Upload on plain HTTP.'
      : 'Unable to access camera. Please allow camera permission.';
    message.className = 'form-message error';
  }
}

export async function saveFaceDescriptors(studentId, descriptors, source) {
  const response = await apiFetch(`/api/students/${encodeURIComponent(studentId)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      faceDescriptors: descriptors,
      faceConsentGiven: true,
      faceEnrollmentSource: source
    })
  });

  const result = await response.json();
  if (!response.ok) {
    throw new Error(result.message || 'Unable to save face data');
  }

  const idx = state.cachedStudents.findIndex(s => s.studentId === studentId);
  if (idx !== -1) state.cachedStudents[idx] = result;
  await refreshFaceIndex();
  return result;
}

export async function enrollFace() {
  const video = document.getElementById('faceVideo');
  const studentSelect = document.getElementById('faceStudentSelect');
  const consentCheckbox = document.getElementById('faceConsentCheckbox');
  const captureButton = document.getElementById('captureFaceBtn');
  const message = document.getElementById('faceMessage');
  const status = document.getElementById('faceStatus');

  const studentId = studentSelect.value;
  if (!studentId) {
    message.textContent = 'Please select a student first.';
    message.className = 'form-message error';
    return;
  }
  if (!consentCheckbox?.checked) {
    message.textContent = 'Please confirm student biometric consent before enrolling.';
    message.className = 'form-message error';
    return;
  }
  if (!state.faceModelsLoaded) {
    message.textContent = 'Face recognition models are still loading.';
    message.className = 'form-message error';
    return;
  }
  if (!state.faceStream) {
    message.textContent = 'Please start the camera first.';
    message.className = 'form-message error';
    return;
  }

  try {
    captureButton.disabled = true;
    message.textContent = 'Detecting face...';
    message.className = 'form-message';

    const detection = await faceapi
      .detectSingleFace(video, new faceapi.TinyFaceDetectorOptions({ inputSize: 416, scoreThreshold: 0.5 }))
      .withFaceLandmarks()
      .withFaceDescriptor();

    if (!detection) {
      message.textContent = 'No clear face detected. Look directly at the camera and try again.';
      message.className = 'form-message error';
      return;
    }

    const descriptor = Array.from(detection.descriptor);
    const existingStudent = state.faceIndexStudents.find(s => s.studentId === studentId)
      || state.cachedStudents.find(s => s.studentId === studentId);
    const existingSamples = Array.isArray(existingStudent?.faceDescriptors)
      ? existingStudent.faceDescriptors.filter(d => Array.isArray(d) && d.length === 128)
      : [];
    const combinedSamples = [...existingSamples.slice(-4), descriptor];

    message.textContent = `Face detected (${combinedSamples.length} sample(s)). Saving face data...`;
    await saveFaceDescriptors(studentId, combinedSamples, 'webcam');

    status.textContent = 'Face Enrolled ✓';
    status.className = 'face-status enrolled';
    message.textContent = `✓ Face enrolled successfully for ${studentId} (${combinedSamples.length} sample(s) saved).`;
    message.className = 'form-message success';
  } catch (error) {
    console.error('Face enrollment error:', error);
    message.textContent = 'Face enrollment failed: ' + error.message;
    message.className = 'form-message error';
  } finally {
    captureButton.disabled = false;
  }
}

export async function enrollFaceFromPhotos() {
  const fileInput = document.getElementById('facePhotoInput');
  const studentSelect = document.getElementById('faceStudentSelect');
  const consentCheckbox = document.getElementById('faceConsentCheckbox');
  const enrollBtn = document.getElementById('enrollPhotoBtn');
  const message = document.getElementById('faceMessage');
  const status = document.getElementById('faceStatus');

  const studentId = studentSelect?.value;
  const files = Array.from(fileInput?.files || []).slice(0, 5);

  if (!studentId) {
    message.textContent = 'Please select a student first.';
    message.className = 'form-message error';
    return;
  }
  if (!consentCheckbox?.checked) {
    message.textContent = 'Please confirm student biometric consent before enrolling.';
    message.className = 'form-message error';
    return;
  }
  if (!state.faceModelsLoaded) {
    message.textContent = 'Face recognition models are still loading.';
    message.className = 'form-message error';
    return;
  }
  if (!files.length) {
    message.textContent = 'Please choose 1 to 5 student photographs first.';
    message.className = 'form-message error';
    return;
  }

  try {
    if (enrollBtn) enrollBtn.disabled = true;
    message.textContent = `Processing ${files.length} photograph(s)...`;
    message.className = 'form-message';

    const descriptors = [];
    for (const file of files) {
      const imgUrl = URL.createObjectURL(file);
      try {
        const img = await new Promise((resolve, reject) => {
          const el = new Image();
          el.onload = () => resolve(el);
          el.onerror = () => reject(new Error(`Unable to decode ${file.name}`));
          el.src = imgUrl;
        });

        const detection = await faceapi
          .detectSingleFace(img, new faceapi.TinyFaceDetectorOptions({ inputSize: 416, scoreThreshold: 0.45 }))
          .withFaceLandmarks()
          .withFaceDescriptor();

        if (detection?.descriptor?.length === 128) {
          descriptors.push(Array.from(detection.descriptor));
        }
      } finally {
        URL.revokeObjectURL(imgUrl);
      }
    }

    if (!descriptors.length) {
      message.textContent = 'No clear face detected in the uploaded photograph(s).';
      message.className = 'form-message error';
      return;
    }

    await saveFaceDescriptors(studentId, descriptors, 'photo');
    status.textContent = 'Face Enrolled ✓';
    status.className = 'face-status enrolled';
    message.textContent = `✓ Photo enrollment completed for ${studentId} (${descriptors.length}/${files.length} usable photo(s)).`;
    message.className = 'form-message success';
    if (fileInput) fileInput.value = '';
  } catch (error) {
    console.error('Photo enrollment error:', error);
    message.textContent = 'Photo enrollment failed: ' + error.message;
    message.className = 'form-message error';
  } finally {
    if (enrollBtn) enrollBtn.disabled = false;
  }
}

export function updateFaceEnrollmentBadge(studentId) {
  const status = document.getElementById('faceStatus');
  if (!status) return;

  const student = state.faceIndexStudents.find(s => s.studentId === studentId)
    || state.cachedStudents.find(s => s.studentId === studentId);
  const enrolled =
    student &&
    ((Array.isArray(student.faceDescriptor) && student.faceDescriptor.length === 128) ||
      (Array.isArray(student.faceDescriptors) && student.faceDescriptors.some(d => Array.isArray(d) && d.length === 128)));

  if (enrolled) {
    status.textContent = 'Face Enrolled ✓';
    status.className = 'face-status enrolled';
  } else {
    status.textContent = 'Not Enrolled';
    status.className = 'face-status';
  }
}

export function matchFaceDescriptor(probeDescriptor, students) {
  const enrolledStudents = students.filter(student => {
    const hasMulti = Array.isArray(student.faceDescriptors) &&
      student.faceDescriptors.some(d => Array.isArray(d) && d.length === 128);
    const hasSingle = Array.isArray(student.faceDescriptor) && student.faceDescriptor.length === 128;
    return hasMulti || hasSingle;
  });

  if (enrolledStudents.length === 0) {
    return { status: 'no_enrolled', match: null, bestDistance: Infinity, secondBestDistance: Infinity };
  }

  let bestMatch = null;
  let bestDistance = Infinity;
  let secondBestDistance = Infinity;

  for (const student of enrolledStudents) {
    const samples = [];
    if (Array.isArray(student.faceDescriptors) && student.faceDescriptors.length) {
      student.faceDescriptors.forEach(d => {
        if (Array.isArray(d) && d.length === 128) samples.push(d);
      });
    }
    if (Array.isArray(student.faceDescriptor) && student.faceDescriptor.length === 128) {
      samples.push(student.faceDescriptor);
    }

    let studentMinDist = Infinity;
    for (const sample of samples) {
      const dist = faceapi.euclideanDistance(probeDescriptor, new Float32Array(sample));
      if (dist < studentMinDist) studentMinDist = dist;
    }

    if (studentMinDist < bestDistance) {
      secondBestDistance = bestDistance;
      bestDistance = studentMinDist;
      bestMatch = student;
    } else if (studentMinDist < secondBestDistance) {
      secondBestDistance = studentMinDist;
    }
  }

  const MATCH_THRESHOLD = 0.52;
  const AMBIGUITY_MARGIN = 0.08;

  if (!bestMatch || bestDistance > MATCH_THRESHOLD) {
    return { status: 'unknown', match: null, bestDistance, secondBestDistance };
  }

  if (
    Number.isFinite(secondBestDistance) &&
    secondBestDistance <= 0.60 &&
    (secondBestDistance - bestDistance) < AMBIGUITY_MARGIN
  ) {
    return { status: 'ambiguous', match: null, bestDistance, secondBestDistance };
  }

  return { status: 'matched', match: bestMatch, bestDistance, secondBestDistance };
}

export async function identifyFaceFromElement(mediaEl) {
  if (!state.faceModelsLoaded || !mediaEl) {
    return { status: 'not_ready', match: null };
  }

  const detection = await faceapi
    .detectSingleFace(mediaEl, new faceapi.TinyFaceDetectorOptions({ inputSize: 416, scoreThreshold: 0.5 }))
    .withFaceLandmarks()
    .withFaceDescriptor();

  if (!detection) {
    return { status: 'no_face', match: null };
  }

  const students = state.faceIndexStudents.length ? state.faceIndexStudents : await refreshFaceIndex();
  return matchFaceDescriptor(detection.descriptor, students);
}

export async function suggestStudentFromCropsBase64(cropsBase64 = []) {
  if (!state.faceModelsLoaded || !Array.isArray(cropsBase64) || !cropsBase64.length) {
    return null;
  }

  await refreshFaceIndex();
  if (!state.faceIndexStudents.length) return null;

  for (const b64 of cropsBase64) {
    if (!b64) continue;
    try {
      const img = await new Promise((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Failed to load candidate face crop.'));
        el.src = `data:image/jpeg;base64,${b64}`;
      });
      const outcome = await identifyFaceFromElement(img);
      if (outcome.status === 'matched' && outcome.match) {
        return outcome.match;
      }
    } catch {
      // Ignore individual unreadable crops
    }
  }
  return null;
}

export async function identifyFace() {
  const video = document.getElementById('faceVideo');
  const message = document.getElementById('faceMessage');
  const identifyButton = document.getElementById('identifyFaceBtn');

  if (!state.faceModelsLoaded) {
    message.textContent = 'Face recognition models are not loaded yet.';
    message.className = 'form-message error';
    return;
  }
  if (!state.faceStream) {
    message.textContent = 'Please start the camera first.';
    message.className = 'form-message error';
    return;
  }

  try {
    identifyButton.disabled = true;
    message.textContent = 'Looking for a registered student...';
    message.className = 'form-message';

    await refreshFaceIndex();
    const outcome = await identifyFaceFromElement(video);

    if (outcome.status === 'no_face') {
      state.identifiedStudentId = null;
      message.textContent = 'No clear face detected. Please face the camera.';
      message.className = 'form-message error';
      return;
    }
    if (outcome.status === 'no_enrolled') {
      state.identifiedStudentId = null;
      message.textContent = 'No students have enrolled face data yet.';
      message.className = 'form-message error';
      return;
    }
    if (outcome.status === 'ambiguous') {
      state.identifiedStudentId = null;
      message.innerHTML = `
        <strong>⚠ Ambiguous Match — Marked Unknown</strong><br>
        Two enrolled students matched too closely (${outcome.bestDistance.toFixed(3)} vs ${outcome.secondBestDistance.toFixed(3)}).
      `;
      message.className = 'form-message error';
      return;
    }
    if (outcome.status === 'matched' && outcome.match) {
      state.identifiedStudentId = outcome.match.studentId;
      message.innerHTML = `
        <strong>✓ Suggested Match (Requires Admin Review)</strong><br>
        ${escapeHTML(outcome.match.studentId)} - ${escapeHTML(outcome.match.name)}<br>
        Match distance: ${outcome.bestDistance.toFixed(3)}
      `;
      message.className = 'form-message success';
    } else {
      state.identifiedStudentId = null;
      message.innerHTML = `
        <strong>⚠ Unknown Person</strong><br>
        No registered student matched this face.<br>
        Closest distance: ${Number.isFinite(outcome.bestDistance) ? outcome.bestDistance.toFixed(3) : '-'}
      `;
      message.className = 'form-message error';
    }
  } catch (error) {
    console.error('Face identification error:', error);
    message.textContent = 'Face identification failed: ' + error.message;
    message.className = 'form-message error';
  } finally {
    identifyButton.disabled = false;
  }
}
