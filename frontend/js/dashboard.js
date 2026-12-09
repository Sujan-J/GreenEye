/* ================= FACE API ================= */

let faceModelsLoaded = false;
let identifiedStudentId = null;
let cachedStudents = [];
let cachedViolations = [];
let surveillanceTimer = null;
let surveillanceRecords = [];
// SURVEILLANCE PAGINATION
let surveillanceCurrentPage = 1;
let surveillancePageSize = 10;
let surveillanceRunning = false;
let litterDetectionRunning = false;
let videoAnalysisRunning = false;
let consecutiveSurveillanceFailures = 0;
let liveCameraBaselineReady = false;
let consecutiveClearFrames = 0;
let violationStatusFilter =
  localStorage.getItem('violationStatusFilter') || 'All';
  
async function loadFaceModels() {

    try {

        console.log('Loading face recognition models...');

        await faceapi.nets.tinyFaceDetector.loadFromUri('/models');

        await faceapi.nets.faceLandmark68Net.loadFromUri('/models');

        await faceapi.nets.faceRecognitionNet.loadFromUri('/models');

        faceModelsLoaded = true;

        console.log('Face recognition models loaded successfully.');

    } catch (error) {

        console.error(
            'Failed to load face recognition models:',
            error
        );

    }
}

/* ================= FACE CAMERA ================= */

let faceStream = null;

async function startFaceCamera() {
    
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

        faceStream = await navigator.mediaDevices.getUserMedia({
            video: {
                width: { ideal: 640 },
                height: { ideal: 480 },
                facingMode: 'user'
            },
            audio: false
        });

        video.srcObject = faceStream;

        video.style.display = 'block';
        placeholder.style.display = 'none';

        captureButton.disabled = false;
        identifyButton.disabled = false;

        message.textContent =
            'Camera started. Position your face clearly in the frame.';

        message.className = 'form-message success';

    } catch (error) {

        console.error('Camera error:', error);

        message.textContent =
            !window.isSecureContext
                ? 'Live phone camera requires HTTPS (or localhost). Use Photo/Video Upload on plain HTTP.'
                : 'Unable to access camera. Please allow camera permission.';

        message.className = 'form-message error';
    }
}

/* ================= FACE ENROLLMENT ================= */

async function saveFaceDescriptors(studentId, descriptors, source) {
    const response = await apiFetch(
        `/api/students/${encodeURIComponent(studentId)}`,
        {
            method: 'PUT',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                faceDescriptors: descriptors,
                faceConsentGiven: true,
                faceEnrollmentSource: source
            })
        }
    );

    const result = await response.json();
    if (!response.ok) {
        throw new Error(result.message || 'Unable to save face data');
    }

    const idx = cachedStudents.findIndex(s => s.studentId === studentId);
    if (idx !== -1) {
        cachedStudents[idx] = result;
    }
    return result;
}

async function enrollFace() {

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

    if (!faceModelsLoaded) {
        message.textContent = 'Face recognition models are still loading.';
        message.className = 'form-message error';
        return;
    }

    if (!faceStream) {
        message.textContent = 'Please start the camera first.';
        message.className = 'form-message error';
        return;
    }

    try {

        captureButton.disabled = true;

        message.textContent = 'Detecting face...';
        message.className = 'form-message';

        const detection = await faceapi
            .detectSingleFace(
                video,
                new faceapi.TinyFaceDetectorOptions({
                    inputSize: 416,
                    scoreThreshold: 0.5
                })
            )
            .withFaceLandmarks()
            .withFaceDescriptor();

        if (!detection) {

            message.textContent =
                'No clear face detected. Look directly at the camera and try again.';

            message.className = 'form-message error';

            captureButton.disabled = false;

            return;
        }

        const descriptor = Array.from(detection.descriptor);
        const existingStudent = cachedStudents.find(s => s.studentId === studentId);
        const existingSamples = Array.isArray(existingStudent?.faceDescriptors)
            ? existingStudent.faceDescriptors.filter(d => Array.isArray(d) && d.length === 128)
            : [];
        const combinedSamples = [...existingSamples.slice(-4), descriptor];

        message.textContent =
            `Face detected (${combinedSamples.length} sample(s)). Saving face data...`;

        await saveFaceDescriptors(studentId, combinedSamples, 'webcam');

        status.textContent = 'Face Enrolled ✓';
        status.className = 'face-status enrolled';

        message.textContent =
            `✓ Face enrolled successfully for ${studentId} (${combinedSamples.length} sample(s) saved).`;

        message.className =
            'form-message success';

    } catch (error) {

        console.error(
            'Face enrollment error:',
            error
        );

        message.textContent =
            'Face enrollment failed: ' + error.message;

        message.className =
            'form-message error';

    } finally {

        captureButton.disabled = false;
    }
}

async function enrollFaceFromPhotos() {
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
    if (!faceModelsLoaded) {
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
                    .detectSingleFace(
                        img,
                        new faceapi.TinyFaceDetectorOptions({
                            inputSize: 416,
                            scoreThreshold: 0.45
                        })
                    )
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

function updateFaceEnrollmentBadge(studentId) {
  const status = document.getElementById('faceStatus');
  if (!status) return;

  const student = cachedStudents.find(s => s.studentId === studentId);
  const enrolled =
    student &&
    Array.isArray(student.faceDescriptor) &&
    student.faceDescriptor.length === 128;

  if (enrolled) {
    status.textContent = 'Face Enrolled ✓';
    status.className = 'face-status enrolled';
  } else {
    status.textContent = 'Not Enrolled';
    status.className = 'face-status';
  }
}

function syncViolationFilterButtons() {
  document.querySelectorAll('[data-violation-filter]').forEach(btn => {
    btn.classList.toggle(
      'active',
      btn.dataset.violationFilter === violationStatusFilter
    );
  });
}

function setViolationStatusFilter(status) {
  violationStatusFilter = status;
  localStorage.setItem('violationStatusFilter', status);
  syncViolationFilterButtons();
  renderViolationsTable(cachedViolations);
}

/* ================= FACE IDENTIFICATION ================= */

function matchFaceDescriptor(probeDescriptor, students) {
    const enrolledStudents = students.filter(student => {
        const hasMulti = Array.isArray(student.faceDescriptors) &&
            student.faceDescriptors.some(d => Array.isArray(d) && d.length === 128);
        const hasSingle = Array.isArray(student.faceDescriptor) &&
            student.faceDescriptor.length === 128;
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

async function identifyFaceFromElement(mediaEl) {
    if (!faceModelsLoaded || !mediaEl) {
        return { status: 'not_ready', match: null };
    }

    const detection = await faceapi
        .detectSingleFace(
            mediaEl,
            new faceapi.TinyFaceDetectorOptions({
                inputSize: 416,
                scoreThreshold: 0.5
            })
        )
        .withFaceLandmarks()
        .withFaceDescriptor();

    if (!detection) {
        return { status: 'no_face', match: null };
    }

    const students = cachedStudents.length ? cachedStudents : await getJSON('/api/students');
    return matchFaceDescriptor(detection.descriptor, students);
}

async function identifyFace() {

    const video =
        document.getElementById('faceVideo');

    const message =
        document.getElementById('faceMessage');

    const identifyButton =
        document.getElementById('identifyFaceBtn');

    if (!faceModelsLoaded) {

        message.textContent =
            'Face recognition models are not loaded yet.';

        message.className =
            'form-message error';

        return;
    }

    if (!faceStream) {

        message.textContent =
            'Please start the camera first.';

        message.className =
            'form-message error';

        return;
    }

    try {

        identifyButton.disabled = true;

        message.textContent =
            'Looking for a registered student...';

        message.className =
            'form-message';

        // Refresh student descriptors so latest enrollments are included
        cachedStudents = await getJSON('/api/students');

        const outcome = await identifyFaceFromElement(video);

        if (outcome.status === 'no_face') {

            identifiedStudentId = null;

            message.textContent =
                'No clear face detected. Please face the camera.';

            message.className =
                'form-message error';

            return;
        }

        if (outcome.status === 'no_enrolled') {

            identifiedStudentId = null;

            message.textContent =
                'No students have enrolled face data yet.';

            message.className =
                'form-message error';

            return;
        }

        if (outcome.status === 'ambiguous') {

            identifiedStudentId = null;

            message.innerHTML = `
                <strong>⚠ Ambiguous Match — Marked Unknown</strong><br>
                Two enrolled students matched too closely (${outcome.bestDistance.toFixed(3)} vs ${outcome.secondBestDistance.toFixed(3)}).
            `;

            message.className =
                'form-message error';

            return;
        }

        if (outcome.status === 'matched' && outcome.match) {

            identifiedStudentId = outcome.match.studentId;

            message.innerHTML = `
                <strong>✓ Suggested Match (Requires Admin Review)</strong><br>
                ${escapeHTML(outcome.match.studentId)}
                -
                ${escapeHTML(outcome.match.name)}
                <br>
                Match distance:
                ${outcome.bestDistance.toFixed(3)}
            `;

            message.className =
                'form-message success';

        } else {

            identifiedStudentId = null;

            message.innerHTML = `
                <strong>⚠ Unknown Person</strong><br>
                No registered student matched this face.
                <br>
                Closest distance:
                ${Number.isFinite(outcome.bestDistance) ? outcome.bestDistance.toFixed(3) : '-'}
            `;

            message.className =
                'form-message error';
        }

    } catch (error) {

        console.error(
            'Face identification error:',
            error
        );

        message.textContent =
            'Face identification failed: ' +
            error.message;

        message.className =
            'form-message error';

    } finally {

        identifyButton.disabled = false;
    }
}

async function analyzeUploadedVideo() {
  const fileInput =
    document.getElementById(
      'videoFileInput'
    );

  const message =
    document.getElementById(
      'videoAnalysisMessage'
    );

  const studentId =
    document.getElementById(
      'videoStudentId'
    ).value.trim();

  const file = fileInput.files[0];

  if (!file) {
    message.textContent =
      'Please choose a video first.';

    message.className =
      'form-message error';

    return;
  }

  const formData = new FormData();

  formData.append('file', file);

  if (studentId) {
    formData.append(
      'suggestedStudentId',
      studentId
    );
  }

  const selectedCameraId = document.getElementById('cameraSelect')?.value;
  if (selectedCameraId) {
    formData.append('cameraId', selectedCameraId);
  }

  const analyzeBtn =
    document.getElementById('analyzeVideoBtn');

  message.textContent =
    'Analyzing video. Please wait...';

  message.className =
    'form-message';

  if (analyzeBtn) {
    analyzeBtn.disabled = true;
  }

  videoAnalysisRunning = true;

  try {
    const response = await apiFetch(
      '/api/violations/analyze-video',
      {
        method: 'POST',
        body: formData
      }
    );

    const result = await response.json();

    if (!response.ok) {
      throw new Error(
        result.message ||
        'Video analysis failed'
      );
    }

    if (result.duplicate) {
      message.textContent =
          '⚠️ Duplicate video or recent violation already recorded. Existing record kept.';

      message.className =
          'form-message';

    } else if (result.eventDetected) {
      const personNote = result.aiResult?.personDetected
          ? ` (${result.aiResult.personCount} person detected)`
          : '';
      message.textContent =
          `🚨 Suspected littering event at ` +
          `${result.detectedAtSeconds}s${personNote}. ` +
          'Evidence image and review record created.';

      message.className =
          'form-message success';

      await Promise.all([
        loadData(),
        loadSurveillanceActivity(true)
      ]);

    } else if (result.litterDetected) {
      message.textContent =
          `ℹ ${result.message || 'No new persistent littering event detected.'}`;

      message.className =
          'form-message';

    } else {
      message.textContent =
          '✅ No litter or littering event detected.';

      message.className =
          'form-message success';
    }
  } catch (error) {
    message.textContent =
      'Video detection failed: ' +
      error.message;

    message.className =
      'form-message error';
  } finally {
    videoAnalysisRunning = false;
    if (analyzeBtn) {
      analyzeBtn.disabled = false;
    }
  }
}

/* ================= EXISTING DASHBOARD CODE ================= */

async function apiFetch(url, options = {}) {
    const token = localStorage.getItem('greeneyeToken');

    const headers = new Headers(options.headers || {});

    if (token) {
        headers.set('Authorization', `Bearer ${token}`);
    }

    const response = await fetch(url, {
        ...options,
        headers
    });

    if (response.status === 401) {
        localStorage.removeItem('greeneyeToken');
        window.location.replace('/login.html');
        throw new Error('Session expired. Please log in again.');
    }

    return response;
}

async function getJSON(url) {
    const response = await apiFetch(url);

    if (!response.ok) {
        throw new Error(`Request failed: ${response.status}`);
    }

    return response.json();
}


/* ================= GREENEYE ANALYTICS CHARTS ================= */

function updateAnalyticsCharts(violations) {

    if (typeof Chart === 'undefined') {
        console.error('Chart.js is not loaded.');
        return;
    }

    // 1. DAILY DETECTION TRENDS (LAST 7 DAYS)

    const dailyLabels = [];
    const dailyCounts = [];

    for (let i = 6; i >= 0; i--) {
        const date = new Date();
        date.setHours(0, 0, 0, 0);
        date.setDate(date.getDate() - i);

        dailyLabels.push(
            date.toLocaleDateString('en-IN', {
                day: '2-digit',
                month: 'short'
            })
        );

        const count = violations.filter(record => {
            if (!record.createdAt) return false;

            const recordDate = new Date(record.createdAt);

            return !isNaN(recordDate.getTime()) &&
                recordDate.toDateString() === date.toDateString();
        }).length;

        dailyCounts.push(count);
    }

    // 2. REVIEW STATUS

    const isPendingStatus = s => ['Pending Admin Review', 'Suspected Littering', 'Pending Review'].includes(s);
    const isReviewedStatus = s => ['Confirmed Violation', 'Reviewed', 'Approved', 'Paid'].includes(s);

    const pendingCount = violations.filter(
        v => isPendingStatus(v.status)
    ).length;

    const reviewedCount = violations.filter(
        v => isReviewedStatus(v.status)
    ).length;

    const otherCount = violations.length -
        pendingCount - reviewedCount;

    // 3. CONFIDENCE DISTRIBUTION

    const confidenceRanges = [
        '0–20%',
        '21–40%',
        '41–60%',
        '61–80%',
        '81–100%'
    ];

    const confidenceCounts = [0, 0, 0, 0, 0];

    violations.forEach(record => {

        let confidence = Number(record.confidence || 0);

        if (!Number.isFinite(confidence)) return;

        if (confidence <= 1) {
            confidence *= 100;
        }

        if (confidence < 0 || confidence > 100) return;

        const index = Math.min(
            Math.floor(confidence / 20),
            4
        );

        confidenceCounts[index]++;
    });

    // DESTROY OLD CHARTS BEFORE RECREATING

    const chartIds = [
        'dailyDetectionChart',
        'reviewStatusChart',
        'confidenceChart'
    ];

    chartIds.forEach(id => {
        const existingChart = Chart.getChart(id);

        if (existingChart) {
            existingChart.destroy();
        }
    });

    // DAILY DETECTION LINE CHART

    new Chart(
        document.getElementById('dailyDetectionChart'),
        {
            type: 'line',

            data: {
                labels: dailyLabels,
                datasets: [{
                    label: 'Detections',
                    data: dailyCounts,
                    borderColor: '#16a34a',
                    backgroundColor: 'rgba(22, 163, 74, 0.15)',
                    fill: true,
                    tension: 0.35
                }]
            },

            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    legend: {
                        display: false
                    }
                },
                scales: {
                    y: {
                        beginAtZero: true,
                        ticks: {
                            precision: 0
                        }
                    }
                }
            }
        }
    );

    // REVIEW STATUS DOUGHNUT CHART

    new Chart(
        document.getElementById('reviewStatusChart'),
        {
            type: 'doughnut',

            data: {
                labels: [
                    'Pending Review',
                    'Reviewed',
                    'Other'
                ],

                datasets: [{
                    data: [
                        pendingCount,
                        reviewedCount,
                        otherCount
                    ],
                    backgroundColor: [
                        '#f59e0b',
                        '#16a34a',
                        '#64748b'
                    ]
                }]
            },

            options: {
                responsive: true,
                maintainAspectRatio: false
            }
        }
    );

    // CONFIDENCE BAR CHART

    new Chart(
        document.getElementById('confidenceChart'),
        {
            type: 'bar',

            data: {
                labels: confidenceRanges,

                datasets: [{
                    label: 'Number of Detections',
                    data: confidenceCounts,
                    backgroundColor: '#3b82f6',
                    borderRadius: 6
                }]
            },

            options: {
                responsive: true,
                maintainAspectRatio: false,
                scales: {
                    y: {
                        beginAtZero: true,
                        ticks: {
                            precision: 0
                        }
                    }
                }
            }
        }
    );
}

/* ================= LOAD DASHBOARD ================= */

function getStatusBadgeClass(status) {
    if (['Confirmed Violation', 'Approved', 'Reviewed', 'Paid', 'Sent'].includes(status)) {
        return 'badge-confirmed';
    }
    if (['Rejected Violation', 'Rejected', 'Unpaid', 'Failed'].includes(status)) {
        return 'badge-rejected';
    }
    if (['Pending Admin Review', 'Suspected Littering', 'Pending Review', 'Pending', 'Under Review'].includes(status)) {
        return 'badge-pending';
    }
    return 'badge-neutral';
}

function matchesViolationStatusFilter(status, filter) {
    if (filter === 'All') return true;
    if (filter === 'Pending Admin Review') {
        return ['Pending Admin Review', 'Suspected Littering', 'Pending Review'].includes(status);
    }
    if (filter === 'Confirmed Violation') {
        return ['Confirmed Violation', 'Approved', 'Reviewed', 'Paid'].includes(status);
    }
    if (filter === 'Rejected Violation') {
        return ['Rejected Violation', 'Rejected'].includes(status);
    }
    return status === filter;
}

function renderViolationsTable(violations) {
    const violationTable =
        document.getElementById('violationTable');

    if (!violationTable) return;

    const filteredViolations = violations
        .filter(v => matchesViolationStatusFilter(v.status, violationStatusFilter))
        .slice(0, 10);

    if (filteredViolations.length === 0) {
        violationTable.innerHTML = `
            <tr>
                <td colspan="8" class="empty">
                    ${
                        violations.length === 0
                            ? 'No violations recorded yet.'
                            : `No violations with status "${escapeHTML(violationStatusFilter)}".`
                    }
                </td>
            </tr>
        `;
        return;
    }

    violationTable.innerHTML = filteredViolations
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

            const isPending = ['Pending Admin Review', 'Suspected Littering', 'Pending Review'].includes(v.status);
            const isConfirmed = ['Confirmed Violation', 'Approved', 'Reviewed'].includes(v.status);

            const evidenceImageHtml = v.evidenceImage
                ? (() => {
                    const imagePath = String(v.evidenceImage).trim();
                    const imageUrl =
                        imagePath.startsWith('http://') ||
                        imagePath.startsWith('https://')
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

async function loadData() {

    try {

        const [students, violations] = await Promise.all([
            getJSON('/api/students'),
            getJSON('/api/violations')
        ]);

        cachedStudents = students;
        cachedViolations = violations;

        updateAnalyticsCharts(violations);

        /* Dashboard counts */

        document.getElementById('studentCount').textContent =
            students.length;

        document.getElementById('violationCount').textContent =
            violations.length;

        document.getElementById('pendingCount').textContent =
            violations.filter(
                v => ['Pending Admin Review', 'Suspected Littering', 'Pending Review'].includes(v.status)
            ).length;

        document.getElementById('fineCount').textContent =
            violations.filter(
                v => Number(v.fineAmount) > 0
            ).length;

        const paidFines = violations
            .filter(
                v => v.paymentStatus === 'Paid'
            )
            .reduce(
                (total, v) =>
                total + Number(v.fineAmount || 0),
                0
            );

            const unpaidFines = violations
            .filter(
                v => v.paymentStatus !== 'Paid'
            )
            .reduce(
                (total, v) =>
                total + Number(v.fineAmount || 0),
                0
            );

            const totalFineAmount =
                paidFines + unpaidFines;

            document
            .getElementById('fineTotalAmount')
            .textContent = `₹${totalFineAmount}`;

            document
            .getElementById('finePaidAmount')
            .textContent = `₹${paidFines}`;

            document
            .getElementById('fineUnpaidAmount')
            .textContent = `₹${unpaidFines}`;

            document
            .getElementById('reportTotalViolations')
            .textContent = violations.length;

            document
            .getElementById('reportPendingReview')
            .textContent = violations.filter(
                v => ['Pending Admin Review', 'Suspected Littering', 'Pending Review'].includes(v.status)
            ).length;

            document
            .getElementById('reportPaidFines')
            .textContent = `₹${paidFines}`;

            document
            .getElementById('reportUnpaidFines')
            .textContent = `₹${unpaidFines}`;

            const pendingReviewCount =
            violations.filter(
                v => ['Pending Admin Review', 'Suspected Littering', 'Pending Review'].includes(v.status)
            ).length;

            const reviewedCount =
            violations.filter(
                v => ['Confirmed Violation', 'Reviewed', 'Approved', 'Paid'].includes(v.status)
            ).length;

            const pendingPercentage =
            violations.length
                ? Math.round(
                    (pendingReviewCount /
                    violations.length) * 100
                )
                : 0;

            document
            .getElementById('pendingReviewBar')
            .style.width = `${pendingPercentage}%`;

            document
            .getElementById('pendingReviewBar')
            .textContent =
                `${pendingPercentage}% Pending`;

            document
            .getElementById('reviewStatusText')
            .textContent =
                `${pendingReviewCount} pending review • ` +
                `${reviewedCount} reviewed`;

        /* Violations table */

        syncViolationFilterButtons();
        renderViolationsTable(violations);

        /* Student table */

        loadStudentsTable(students);


    } catch (error) {

        console.error(
            'Dashboard loading error:',
            error
        );


        document.getElementById('violationTable').innerHTML = `
            <tr>
                <td colspan="8" class="empty">
                    Unable to load violation data.
                </td>
            </tr>
        `;

        document.getElementById('studentTable').innerHTML = `
            <tr>
                <td colspan="7" class="empty">
                    Unable to load student data.
                </td>
            </tr>
        `;
    }
}


async function loadProtectedEvidenceThumbnail(img) {
    if (img.dataset.retrying === 'true') return;

    img.dataset.retrying = 'true';

    try {
        const imageUrl = img.dataset.evidenceUrl;

        const response = await apiFetch(imageUrl);

        if (!response.ok) {
            throw new Error('Unable to load evidence thumbnail.');
        }

        const blob = await response.blob();

        img.src = URL.createObjectURL(blob);

    } catch (error) {
        console.error('Thumbnail loading error:', error);
        img.style.display = 'none';

        const errorMessage = img.nextElementSibling;

        if (errorMessage) {
            errorMessage.style.display = 'inline-block';
        }
    }
}


/* ================= LOAD TEST RECORDS ================= */

async function loadTestRecords() {
    const table = document.getElementById('testRecordsTable');

    if (!table) return;

    table.innerHTML = `
        <tr>
            <td colspan="7" class="empty">Loading test records...</td>
        </tr>
    `;

    try {
        const records = await getJSON('/api/violations/test-records');
        
        document.getElementById('testRecordCount').textContent =
            records.length;

        if (!records.length) {
            table.innerHTML = `
                <tr>
                    <td colspan="7" class="empty">No test records found.</td>
                </tr>
            `;
            return;
        }

        table.innerHTML = records.map(record => {
            const confidence = Number(record.confidence || 0);
            const confidenceText = confidence <= 1
                ? `${(confidence * 100).toFixed(1)}%`
                : `${confidence.toFixed(1)}%`;

            const date = record.createdAt
                ? new Date(record.createdAt).toLocaleString()
                : '-';

            
            const evidence = record.evidenceImage
                ? `<button
                        type="button"
                        data-action="preview-evidence"
                        data-evidence-url="${escapeHTML(record.evidenceImage)}"
                        style="
                            background: #146c43;
                            color: white;
                            border: none;
                            padding: 6px 10px;
                            border-radius: 5px;
                            cursor: pointer;
                        "
                    >
                        View Evidence
                </button>`
                : '—';

            return `
                <tr>
                    <td>${escapeHTML(record.violationId || '-')}</td>
                    <td>${escapeHTML(record.type || 'Test')}</td>
                    <td>${confidenceText}</td>
                    <td>${evidence}</td>
                    <td>${escapeHTML(record.status || '-')}</td>
                    <td>${escapeHTML(date)}</td>
                    <td>
                        <button
                            type="button"
                            data-action="delete-test-record"
                            data-id="${escapeHTML(record._id)}"
                            style="
                                background: #dc3545;
                                color: white;
                                border: none;
                                padding: 6px 10px;
                                border-radius: 5px;
                                cursor: pointer;
                            "
                        >
                            🗑 Delete
                        </button>
                    </td>
                </tr>
            `;
        }).join('');

    } catch (error) {
        console.error('Test records loading error:', error);

        table.innerHTML = `
            <tr>
                <td colspan="7" class="empty">
                    Unable to load test records. Check whether test mode is enabled.
                </td>
            </tr>
        `;
    }
}

/* ============ SURVEILLANCE ACTIVITY ============ */

async function loadSurveillanceActivity(silent = false) {
    const table = document.getElementById('surveillanceTable');

    if (!table) return;

    if (!silent) {
        table.innerHTML = `
            <tr>
                <td colspan="7" class="empty">Loading surveillance activity...</td>
            </tr>
        `;
    }

    try {
        surveillanceRecords = await getJSON('/api/violations');
        // UPDATE SURVEILLANCE STATISTICS

        const total = surveillanceRecords.length;

        const pending = surveillanceRecords.filter(
            record => record.status === 'Pending Review'
        ).length;

        const reviewed = surveillanceRecords.filter(
            record => record.status === 'Reviewed'
        ).length;

        const averageConfidence = total
            ? surveillanceRecords.reduce((sum, record) => {
                const value = Number(record.confidence || 0);
                return sum + (value <= 1 ? value * 100 : value);
            }, 0) / total
            : 0;

        document.getElementById('surveillanceTotal').textContent = total;

        document.getElementById('surveillancePending').textContent = pending;

        document.getElementById('surveillanceReviewed').textContent = reviewed;

        document.getElementById('surveillanceConfidence').textContent =
            averageConfidence.toFixed(1) + '%';

        if (!surveillanceRecords.length) {
            document.getElementById('surveillancePageInfo').textContent = 'Page 1 of 1';
            document.getElementById('surveillancePrev').disabled = true;
            document.getElementById('surveillanceNext').disabled = true;
            table.innerHTML = `
                <tr>
                    <td colspan="7" class="empty">No surveillance records found.</td>
                </tr>
            `;
            return;
        }

        filterSurveillanceActivity();

    } catch (error) {
        console.error('Surveillance activity error:', error);

        table.innerHTML = `
            <tr>
                <td colspan="7" class="empty">Unable to load surveillance activity.</td>
            </tr>
        `;
    }
}

function filterSurveillanceActivity() {
    const search = (
        document.getElementById('surveillanceSearch')?.value || ''
    ).toLowerCase();

    const status = document.getElementById('surveillanceStatus')?.value || '';
    const type = document.getElementById('surveillanceType')?.value || '';

    const startDate =
        document.getElementById('surveillanceStartDate')?.value || '';

    const endDate =
        document.getElementById('surveillanceEndDate')?.value || '';


    const filteredRecords = surveillanceRecords.filter(record => {
        const matchesSearch =
            (record.violationId || '').toLowerCase().includes(search) ||
            (record.studentId || '').toLowerCase().includes(search);

        const matchesStatus = !status || record.status === status;
        const matchesType = !type || record.type === type;

        // DATE RANGE FILTER
        const recordDate = record.createdAt
            ? new Date(record.createdAt)
            : null;

        const startBoundary = startDate
            ? new Date(startDate + 'T00:00:00')
            : null;

        const endBoundary = endDate
            ? new Date(endDate + 'T00:00:00')
            : null;

        if (endBoundary) {
            endBoundary.setDate(endBoundary.getDate() + 1);
        }

        const matchesStartDate =
            !startBoundary ||
            (recordDate && recordDate >= startBoundary);

        const matchesEndDate =
            !endBoundary ||
            (recordDate && recordDate < endBoundary);

        return matchesSearch &&
            matchesStatus &&
            matchesType &&
            matchesStartDate &&
            matchesEndDate;

    });

    const table = document.getElementById('surveillanceTable');
    // Calculate pagination
    const totalRecords = filteredRecords.length;

    const totalPages = Math.max(
        1,
        Math.ceil(totalRecords / surveillancePageSize)
    );

    surveillanceCurrentPage = Math.min(
        surveillanceCurrentPage,
        totalPages
    );

    const startIndex =
        (surveillanceCurrentPage - 1) * surveillancePageSize;

    const paginatedRecords = filteredRecords.slice(
        startIndex,
        startIndex + surveillancePageSize
    );

    // Update pagination information
    document.getElementById('surveillancePageInfo').textContent =
        `Page ${surveillanceCurrentPage} of ${totalPages}`;

    document.getElementById('surveillancePrev').disabled =
        surveillanceCurrentPage === 1;

    document.getElementById('surveillanceNext').disabled =
        surveillanceCurrentPage === totalPages;

    if (!filteredRecords.length) {
        table.innerHTML = `
            <tr>
                <td colspan="7" class="empty">No matching records found.</td>
            </tr>
        `;
        return;
    }

    table.innerHTML = paginatedRecords.map(record => {
        const confidence = Number(record.confidence || 0);
        const confidenceText = confidence <= 1
            ? (confidence * 100).toFixed(1) + '%'
            : confidence.toFixed(1) + '%';

        const date = record.createdAt
            ? new Date(record.createdAt).toLocaleString()
            : '-';

        const evidence = record.evidenceImage
            ? `<button type="button" data-action="preview-evidence" data-evidence-url="${escapeHTML(record.evidenceImage)}" class="secondary-btn">View Evidence</button>`
            : '—';

        return `
            <tr>
                <td>${escapeHTML(record.violationId || '-')}</td>
                <td>${escapeHTML(record.studentId || '-')}</td>
                <td>${escapeHTML(record.type || '-')}</td>
                <td>${confidenceText}</td>
                <td>${evidence}</td>
                <td>${escapeHTML(record.status || '-')}</td>
                <td>${escapeHTML(date)}</td>
            </tr>
        `;
    }).join('');
}


// CHANGE SURVEILLANCE PAGE
function changeSurveillancePage(direction) {
    surveillanceCurrentPage += direction;
    filterSurveillanceActivity();
}

// CHANGE RECORDS PER PAGE
function changeSurveillancePageSize() {
    const selectedSize = Number(
        document.getElementById('surveillancePageSize').value
    );

    if (![10, 20, 50].includes(selectedSize)) return;

    surveillancePageSize = selectedSize;
    surveillanceCurrentPage = 1;

    filterSurveillanceActivity();
}

function exportSurveillanceCSV() {

    const search = (
        document.getElementById('surveillanceSearch')?.value || ''
    ).toLowerCase();

    const status =
        document.getElementById('surveillanceStatus')?.value || '';

    const type =
        document.getElementById('surveillanceType')?.value || '';

    const startDate =
        document.getElementById('surveillanceStartDate')?.value || '';

    const endDate =
        document.getElementById('surveillanceEndDate')?.value || '';

    // Validate date range
    if (startDate && endDate && startDate > endDate) {
        alert('Start Date cannot be after End Date.');
        return;
    }

    const startBoundary = startDate
        ? new Date(startDate + 'T00:00:00')
        : null;

    const endBoundary = endDate
        ? new Date(endDate + 'T00:00:00')
        : null;

    if (endBoundary) {
        endBoundary.setDate(endBoundary.getDate() + 1);
    }

    const records = surveillanceRecords.filter(record => {

        const matchesSearch =
            (record.violationId || '').toLowerCase().includes(search) ||
            (record.studentId || '').toLowerCase().includes(search);

        const matchesStatus =
            !status || record.status === status;

        const matchesType =
            !type || record.type === type;

        const recordDate = record.createdAt
            ? new Date(record.createdAt)
            : null;

        const matchesStartDate =
            !startBoundary ||
            (recordDate && recordDate >= startBoundary);

        const matchesEndDate =
            !endBoundary ||
            (recordDate && recordDate < endBoundary);

        return matchesSearch &&
            matchesStatus &&
            matchesType &&
            matchesStartDate &&
            matchesEndDate;
    });

    if (!records.length) {
        alert('No surveillance records to export.');
        return;
    }

    const headers = [
        'Violation ID',
        'Student ID',
        'Type',
        'Confidence',
        'Status',
        'Date'
    ];

    const safeCSV = value => {
        let text = String(value ?? '');

        if (/^[\s]*[=+\-@]/.test(text)) {
            text = "'" + text;
        }

        return '"' + text.replace(/"/g, '""') + '"';
    };

    const rows = records.map(record => [
        record.violationId,
        record.studentId,
        record.type,
        (Number(record.confidence || 0) <= 1
            ? Number(record.confidence || 0) * 100
            : Number(record.confidence || 0)).toFixed(1) + '%',
        record.status,
        record.createdAt
            ? new Date(record.createdAt).toLocaleString()
            : '-'
    ]);

    const csv = [
        headers,
        ...rows
    ].map(row => row.map(safeCSV).join(',')).join('\n');

    const blob = new Blob(
        ['\uFEFF' + csv],
        { type: 'text/csv;charset=utf-8;' }
    );

    const url = URL.createObjectURL(blob);

    const link = document.createElement('a');
    link.href = url;
    link.download = 'GreenEye_Surveillance_Report.csv';
    link.click();

    URL.revokeObjectURL(url);
}

/* ================= PROTECTED CSV DOWNLOAD ================= */

async function downloadProtectedCSV() {
    try {
        const response = await apiFetch('/api/violations/export/csv');

        if (!response.ok) {
            throw new Error('Unable to download CSV report.');
        }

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

function clearSurveillanceFilters() {
    document.getElementById('surveillanceSearch').value = '';
    document.getElementById('surveillanceStatus').value = '';
    document.getElementById('surveillanceType').value = '';

    // Clear date filters
    document.getElementById('surveillanceStartDate').value = '';
    document.getElementById('surveillanceEndDate').value = '';

    // Reset pagination
    surveillanceCurrentPage = 1;

    filterSurveillanceActivity();
}


/* ================= DELETE TEST RECORD ================= */

async function deleteTestRecord(id) {
    const confirmed = confirm(
        'Are you sure you want to delete this test record?'
    );

    if (!confirmed) return;

    try {
        const response = await apiFetch(
            `/api/violations/test-records/${encodeURIComponent(id)}`,
            {
                method: 'DELETE'
            }
        );

        const result = await response.json();

        if (!response.ok) {
            throw new Error(
                result.message || 'Unable to delete test record.'
            );
        }

        alert('Test record deleted successfully.');

        await loadTestRecords();

    } catch (error) {
        console.error('Delete test record error:', error);
        alert('Delete failed: ' + error.message);
    }
}

/* ================= EVIDENCE IMAGE PREVIEW ================= */

let evidencePreviewObjectUrl = null;

async function openEvidencePreview(mediaUrl, mediaType = 'image') {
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

            if (!response.ok) {
                throw new Error('Unable to load evidence media.');
            }

            const blob = await response.blob();

            if (evidencePreviewObjectUrl) {
                URL.revokeObjectURL(evidencePreviewObjectUrl);
            }

            evidencePreviewObjectUrl = URL.createObjectURL(blob);
            finalUrl = evidencePreviewObjectUrl;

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

function closeEvidencePreview() {
    const modal = document.getElementById('evidenceModal');
    const image = document.getElementById('evidencePreviewImage');
    const video = document.getElementById('evidencePreviewVideo');

    modal.style.display = 'none';
    image.src = '';
    if (video) {
        video.pause();
        video.src = '';
    }

    if (evidencePreviewObjectUrl) {
        URL.revokeObjectURL(evidencePreviewObjectUrl);
        evidencePreviewObjectUrl = null;
    }
}

let activeReviewViolationId = null;

function openReviewModal(violationId) {
    const violation = cachedViolations.find(v => v._id === violationId);
    if (!violation) return;

    activeReviewViolationId = violationId;
    const summary = document.getElementById('reviewViolationSummary');
    const select = document.getElementById('reviewStudentSelect');
    const fineInput = document.getElementById('reviewFineInput');
    const notesInput = document.getElementById('reviewNotesInput');

    if (summary) {
        summary.textContent = `${violation.violationId} • ${violation.location} • Suggested: ${violation.suggestedStudentId || 'None'}`;
    }

    if (select) {
        select.innerHTML = '<option value="">-- Select Verified Student --</option>' +
            cachedStudents.map(s =>
                `<option value="${escapeHTML(s.studentId)}">${escapeHTML(s.studentId)} - ${escapeHTML(s.name)}</option>`
            ).join('');
        select.value = violation.studentId || violation.suggestedStudentId || '';
    }

    if (fineInput) {
        fineInput.value = Number(violation.fineAmount) > 0 ? violation.fineAmount : 100;
    }
    if (notesInput) {
        notesInput.value = '';
    }

    document.getElementById('reviewModal').style.display = 'flex';
}

function closeReviewModal() {
    activeReviewViolationId = null;
    document.getElementById('reviewModal').style.display = 'none';
}

async function submitViolationReview(decision) {
    if (!activeReviewViolationId) return;
    try {
        const studentId = document.getElementById('reviewStudentSelect')?.value || '';
        const fineAmount = Number(document.getElementById('reviewFineInput')?.value || 100);
        const reviewNotes = document.getElementById('reviewNotesInput')?.value || '';

        const response = await apiFetch(
            `/api/violations/${encodeURIComponent(activeReviewViolationId)}/review`,
            {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ decision, studentId, fineAmount, reviewNotes })
            }
        );
        const result = await response.json();
        if (!response.ok) {
            throw new Error(result.message || 'Review update failed.');
        }

        closeReviewModal();
        await Promise.all([
            loadData(),
            loadSurveillanceActivity(true),
            loadNotificationLogs()
        ]);
    } catch (error) {
        alert('Review failed: ' + error.message);
    }
}

async function openAdminQrModal(violationId) {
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

function closeQrModal() {
    document.getElementById('qrModal').style.display = 'none';
}

async function markFinePaid(id) {
  const ref = prompt('Enter UPI/Cash transaction reference (optional):', `MANUAL-${Date.now()}`);
  if (ref === null) return;
  try {
    const response = await apiFetch(
      `/api/violations/${encodeURIComponent(id)}/payment`,
      {
        method: 'PATCH',

        headers: {
          'Content-Type': 'application/json'
        },

        body: JSON.stringify({
          paymentStatus: 'Paid',
          paymentReference: ref.trim()
        })
      }
    );

    const result = await response.json();

    if (!response.ok) {
      throw new Error(
        result.message ||
        'Could not update payment'
      );
    }

    await Promise.all([
      loadData(),
      loadSurveillanceActivity(true),
      loadNotificationLogs()
    ]);

  } catch (error) {
    alert(
      'Could not mark fine as paid: ' +
      error.message
    );
  }
}

async function markViolationReviewed(id) {
  try {
    const response = await apiFetch(
      `/api/violations/${encodeURIComponent(id)}/status`,
      {
        method: 'PATCH',

        headers: {
          'Content-Type': 'application/json'
        },

        body: JSON.stringify({
          status: 'Reviewed'
        })
      }
    );

    const result = await response.json();

    if (!response.ok) {
      throw new Error(
        result.message || 'Unable to update violation'
      );
    }

    await Promise.all([
      loadData(),
      loadSurveillanceActivity(true)
    ]);

  } catch (error) {
    alert(
      'Could not update violation: ' + error.message
    );
  }
}

/* ================= STUDENT TABLE ================= */

function loadStudentsTable(students) {

    const studentTable =
        document.getElementById('studentTable');

    const faceStudentSelect =
        document.getElementById('faceStudentSelect');

    if (faceStudentSelect) {
        const previousSelection = faceStudentSelect.value;

        faceStudentSelect.innerHTML = `
            <option value="">
                Select a registered student
            </option>
        `;

        students.forEach(student => {

            const option =
                document.createElement('option');

            option.value = student.studentId;

            option.textContent =
                `${student.studentId} - ${student.name}`;

            faceStudentSelect.appendChild(option);
        });

        if (previousSelection) {
            faceStudentSelect.value = previousSelection;
        }
        updateFaceEnrollmentBadge(faceStudentSelect.value);
    }

    if (!students.length) {

        studentTable.innerHTML = `
            <tr>
                <td colspan="7" class="empty">
                    No students registered yet.
                </td>
            </tr>
        `;

        return;
    }


    studentTable.innerHTML =
        students
            .map(student => {

                return `
                    <tr>

                        <td>
                            <strong>
                                ${escapeHTML(student.studentId)}
                            </strong>
                        </td>

                        <td>
                            ${escapeHTML(student.name)}
                        </td>

                        <td>
                            ${escapeHTML(
                                student.department || 'CSE'
                            )}
                        </td>

                        <td>
                            ${student.semester || '-'}
                        </td>

                        <td>
                            ${escapeHTML(student.email)}
                        </td>

                        <td>
                            ${escapeHTML(student.phone || '-')}
                        </td>

                        <td>

                            <button
                                type="button"
                                class="table-btn edit-btn"
                                data-action="edit-student"
                                data-student-id="${escapeHTML(student.studentId)}"
                            >
                                ✏️
                            </button>

                            <button
                                type="button"
                                class="table-btn delete-btn"
                                data-action="delete-student"
                                data-student-id="${escapeHTML(student.studentId)}"
                            >
                                🗑️
                            </button>

                        </td>

                    </tr>
                `;

            })
            .join('');
}


/* ================= REGISTER STUDENT ================= */

document
    .getElementById('studentForm')
    .addEventListener('submit', async function (event) {

        event.preventDefault();


        const form = event.target;

        const formMessage =
            document.getElementById('formMsg');


        const data =
            Object.fromEntries(
                new FormData(form)
            );


        data.semester =
            Number(data.semester);


        try {

            formMessage.textContent =
                'Registering student...';

            formMessage.className =
                'form-message';


            const response = await apiFetch(
                '/api/students',
                {
                    method: 'POST',

                    headers: {
                        'Content-Type':
                            'application/json'
                    },

                    body: JSON.stringify(data)
                }
            );


            const result =
                await response.json();


            if (!response.ok) {
                throw new Error(
                    result.message ||
                    'Unable to register student'
                );
            }


            formMessage.textContent =
                '✓ Student registered successfully.';

            formMessage.className =
                'form-message success';


            form.reset();


            /* Restore default semester */

            form.querySelector(
                '[name="semester"]'
            ).value = '7';


            /* Reload dashboard */

            await loadData();


        } catch (error) {

            console.error(error);


            formMessage.textContent =
                error.message;


            formMessage.className =
                'form-message error';
        }

    });


/* ================= HTML SAFETY ================= */

function escapeHTML(value) {

    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}

/* ================= YOLO LITTER DETECTION ================= */

async function detectLitterFromCamera(
  isSuspectedEvent = false,
  preCapturedBlob = null
) {

    if (litterDetectionRunning) {
        console.log('Litter detection already running. Skipping this cycle.');
        return;
    }

    litterDetectionRunning = true;

    const video =
        document.getElementById('faceVideo');

    const message =
        document.getElementById('faceMessage');

    try {

        // Check camera
        if (!faceStream) {
            message.textContent =
                'Please start the camera first.';
            message.className =
                'form-message error';
            return;
        }

        let blob = preCapturedBlob;

        if (!blob) {
            message.textContent =
                'Capturing image and checking for litter...';

            message.className =
                'form-message';

            // Create temporary canvas
            const canvas =
                document.createElement('canvas');

            canvas.width = video.videoWidth || 640;
            canvas.height = video.videoHeight || 480;

            const ctx =
                canvas.getContext('2d');

            // Capture current camera frame
            ctx.drawImage(
                video,
                0,
                0,
                canvas.width,
                canvas.height
            );

            // Convert frame to image blob
            blob =
                await new Promise(resolve =>
                    canvas.toBlob(
                        resolve,
                        'image/jpeg',
                        0.90
                    )
                );

            if (!blob) {
                throw new Error(
                    'Unable to capture camera image.'
                );
            }
        }


        // Re-identify current face in camera frame so we never lock permanently onto an earlier student
        let currentSuggestedStudentId = null;
        if (faceModelsLoaded) {
            try {
                const faceOutcome = await identifyFaceFromElement(video);
                if (faceOutcome.status === 'matched' && faceOutcome.match) {
                    currentSuggestedStudentId = faceOutcome.match.studentId;
                }
            } catch (e) {
                console.warn('Live face re-identification skipped:', e.message);
            }
        }
        identifiedStudentId = currentSuggestedStudentId;

        // Send image to GreenEye backend
        const formData =
            new FormData();

        formData.append(
            'file',
            blob,
            'camera-frame.jpg'
        );

        if (currentSuggestedStudentId) {
            formData.append(
                'suggestedStudentId',
                currentSuggestedStudentId
            );
        }

        const selectedCameraId = document.getElementById('cameraSelect')?.value;
        if (selectedCameraId) {
            formData.append('cameraId', selectedCameraId);
        }

        if (isSuspectedEvent) {
            formData.append(
                'eventType',
                'suspected_littering'
            );
        }

        message.textContent =
            'AI is checking the image...';


        const response =
            await apiFetch(
                '/api/violations/analyze',
                {
                    method: 'POST',
                    body: formData
                }
            );


        const result =
            await response.json();


        if (!response.ok) {
            throw new Error(
                result.message ||
                'AI analysis failed'
            );
        }


        if (result.litterDetected) {

            if (result.duplicate) {

                message.innerHTML =
                    `<strong>⚠️ Recent Violation</strong><br>
                    Suggested Match: ${escapeHTML(identifiedStudentId || 'Unidentified')}
                    <br>
                    This incident was already recorded.`;

            } else {

                message.innerHTML =
                    `<strong>🚨 Suspected Littering Logged (Pending Admin Review)</strong><br>
                    Suggested Match: ${escapeHTML(identifiedStudentId || 'Unidentified')}`;

            }

            message.className =
                'form-message success';

            console.log(
                'GreenEye violation result:',
                result
            );

            await loadData();

        } else {

            message.textContent =
                '✅ No litter detected in captured frame.';
            message.className =
                'form-message';

        }


    } catch (error) {

        console.error(
            'Camera litter detection error:',
            error
        );

        message.textContent =
            'Litter detection failed: ' +
            error.message;

        message.className =
            'form-message error';
    } finally {
        litterDetectionRunning = false;
    }
    
}

/* ================= START ================= */

/* ================= AUTO SURVEILLANCE ================= */

function startSurveillance() {

    if (surveillanceRunning) {
        return;
    }

    if (!faceStream) {

        const message =
            document.getElementById('faceMessage');

        message.textContent =
            'Please start the camera first.';

        message.className =
            'form-message error';

        return;
    }

    liveCameraBaselineReady = false;
    consecutiveClearFrames = 0;
    consecutiveSurveillanceFailures = 0;
    surveillanceRunning = true;

    const startButton =
        document.getElementById(
            'startSurveillanceBtn'
        );

    const stopButton =
        document.getElementById(
            'stopSurveillanceBtn'
        );

    startButton.disabled = true;
    stopButton.disabled = false;

    const message =
        document.getElementById('faceMessage');

    message.textContent =
        '🟢 Live surveillance running (establishing clear baseline)...';

    message.className =
        'form-message success';

    surveillanceCycle();

}
    
function recordLiveVerificationClip(stream, durationMs = 3500) {
  return new Promise((resolve, reject) => {
    if (typeof MediaRecorder === 'undefined' || !stream) {
      resolve(null);
      return;
    }

    const mimeCandidates = [
      'video/webm;codecs=vp8',
      'video/webm',
      'video/mp4'
    ];
    const supportedMime = mimeCandidates.find(
      m => typeof MediaRecorder.isTypeSupported === 'function' && MediaRecorder.isTypeSupported(m)
    );

    const chunks = [];
    let recorder;
    try {
      recorder = supportedMime
        ? new MediaRecorder(stream, { mimeType: supportedMime })
        : new MediaRecorder(stream);
    } catch (err) {
      resolve(null);
      return;
    }

    recorder.ondataavailable = event => {
      if (event.data && event.data.size > 0) {
        chunks.push(event.data);
      }
    };

    recorder.onerror = event => {
      reject(event.error || new Error('MediaRecorder failed.'));
    };

    recorder.onstop = () => {
      if (!chunks.length) {
        resolve(null);
        return;
      }
      const finalType = recorder.mimeType || supportedMime || 'video/webm';
      resolve(new Blob(chunks, { type: finalType }));
    };

    recorder.start();
    setTimeout(() => {
      if (recorder.state !== 'inactive') {
        recorder.stop();
      }
    }, durationMs);
  });
}

async function checkLiveCameraForNewLitter() {
  const video =
    document.getElementById('faceVideo');

  const message =
    document.getElementById('faceMessage');

  if (!video || video.readyState < 2 || !video.videoWidth || !video.videoHeight) {
    throw new Error('Camera stream is still initializing.');
  }

  const canvas =
    document.createElement('canvas');

  canvas.width = video.videoWidth || 640;
  canvas.height = video.videoHeight || 480;

  const ctx = canvas.getContext('2d');

  ctx.drawImage(
    video,
    0,
    0,
    canvas.width,
    canvas.height
  );

  const blob = await new Promise(resolve =>
    canvas.toBlob(
      resolve,
      'image/jpeg',
      0.9
    )
  );

  if (!blob) {
    throw new Error(
      'Unable to capture camera image.'
    );
  }

  const formData = new FormData();

  formData.append(
    'file',
    blob,
    'live-check.jpg'
  );

  const response = await apiFetch(
    '/api/violations/check-litter',
    {
      method: 'POST',
      body: formData
    }
  );

  const result = await response.json();

  if (!response.ok) {
    throw new Error(
      result.message || 'Live litter check failed'
    );
  }

  if (!result.litterDetected) {
    consecutiveClearFrames += 1;
    if (consecutiveClearFrames < 2) {
      message.textContent = 'Clear frame found; confirming baseline...';
      return;
    }
    liveCameraBaselineReady = true;

    message.textContent =
      '✅ Clear camera baseline established.';

    message.className =
      'form-message success';

    return;
  }

  if (!liveCameraBaselineReady) {
    consecutiveClearFrames = 0;
    message.textContent =
      'Litter is already visible. Waiting for a clear baseline.';

    message.className =
      'form-message';

    return;
  }

  liveCameraBaselineReady = false;
  consecutiveClearFrames = 0;

  message.textContent =
    '🎬 Potential litter spotted. Recording 3.5s verification video...';

  message.className =
    'form-message';

  // Record a short video clip to confirm litter actually remains left behind
  const clipBlob = await recordLiveVerificationClip(faceStream, 3500);
  if (clipBlob) {
    let currentSuggestedStudentId = null;
    if (faceModelsLoaded) {
      try {
        const faceOutcome = await identifyFaceFromElement(video);
        if (faceOutcome.status === 'matched' && faceOutcome.match) {
          currentSuggestedStudentId = faceOutcome.match.studentId;
        }
      } catch (e) {
        console.warn('Live face re-identification skipped:', e.message);
      }
    }
    identifiedStudentId = currentSuggestedStudentId;

    const videoForm = new FormData();
    const ext = (clipBlob.type || '').includes('mp4') ? 'mp4' : 'webm';
    videoForm.append('file', clipBlob, `live-event.${ext}`);
    videoForm.append('liveBaselineCleared', 'true');
    if (currentSuggestedStudentId) {
      videoForm.append('suggestedStudentId', currentSuggestedStudentId);
    }
    const selectedCameraId = document.getElementById('cameraSelect')?.value;
    if (selectedCameraId) {
      videoForm.append('cameraId', selectedCameraId);
    }

    const vidRes = await apiFetch('/api/violations/analyze-video', {
      method: 'POST',
      body: videoForm
    });
    const vidData = await vidRes.json();
    if (!vidRes.ok) {
      throw new Error(vidData.message || 'Live video verification failed.');
    }

    if (vidData.eventDetected) {
      message.innerHTML =
        `<strong>🚨 Suspected Littering Video Logged (Pending Admin Review)</strong><br>` +
        `Suggested Match: ${escapeHTML(currentSuggestedStudentId || 'Unidentified')}`;
      message.className = 'form-message error';
      await Promise.all([loadData(), loadSurveillanceActivity(true)]);
    } else {
      message.textContent =
        `✅ ${vidData.message || 'No littering event confirmed in video (no violation recorded).'}`;
      message.className = 'form-message success';
    }
    return;
  }

  await detectLitterFromCamera(true, blob);
}

    async function surveillanceCycle() {

        if (!surveillanceRunning) {
            return;
        }

        if (faceStream) {
            if (videoAnalysisRunning) {
                const message = document.getElementById('faceMessage');
                if (message) {
                    message.textContent = '🎬 Video analysis in progress; live surveillance check paused...';
                    message.className = 'form-message';
                }
            } else {
                try {
                    await checkLiveCameraForNewLitter();
                    consecutiveSurveillanceFailures = 0;
                } catch (error) {
                    consecutiveSurveillanceFailures += 1;
                    console.error('Surveillance cycle error:', error);
                    const message = document.getElementById('faceMessage');
                    if (consecutiveSurveillanceFailures === 1) {
                        message.textContent = '⏳ Waiting for AI service response (retrying automatically in 5s)...';
                        message.className = 'form-message';
                    } else {
                        message.textContent = 'Surveillance check failed: ' + error.message;
                        message.className = 'form-message error';
                    }
                }
            }
        }

        if (surveillanceRunning) {
            surveillanceTimer = setTimeout(
                surveillanceCycle,
                5000
            );
        }
    }


function stopSurveillance() {

    surveillanceRunning = false;
    liveCameraBaselineReady = false;
    consecutiveClearFrames = 0;

    if (surveillanceTimer) {

        clearTimeout(surveillanceTimer);
        surveillanceTimer = null;

    }

    const startButton =
        document.getElementById(
            'startSurveillanceBtn'
        );

    const stopButton =
        document.getElementById(
            'stopSurveillanceBtn'
        );

    startButton.disabled = false;
    stopButton.disabled = true;

    const message =
        document.getElementById('faceMessage');

    message.textContent =
        '⏹ Surveillance stopped.';

    message.className =
        'form-message';

    console.log(
        'GreenEye surveillance stopped.'
    );
}

async function loadCameras() {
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

async function addCamera() {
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

async function loadAppeals() {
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
                    <td>${escapeHTML(a.reason)}</td>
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

async function handleAppealDecision(appealId, status) {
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
        await Promise.all([loadAppeals(), loadData(), loadNotificationLogs()]);
    } catch (error) {
        alert(error.message);
    }
}

async function loadNotificationLogs() {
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

if (!localStorage.getItem('greeneyeToken')) {
    window.location.replace('/login.html');
} else if (localStorage.getItem('greeneyeRole') === 'student') {
    window.location.replace('/student.html');
} else {
    loadData();
    loadFaceModels();
    loadCameras();
    loadTestRecords();
    loadSurveillanceActivity();
    loadAppeals();
    loadNotificationLogs();

    // AUTO REFRESH SURVEILLANCE EVERY 10 SECONDS
    setInterval(() => {
        loadSurveillanceActivity(true);
    }, 10000);
}

document
  .getElementById('faceStudentSelect')
  ?.addEventListener('change', event => {
      updateFaceEnrollmentBadge(event.target.value);
  });

document
  .getElementById('violationTable')
  ?.addEventListener('click', event => {
      const btn = event.target.closest('button[data-action]');
      if (!btn) return;
      const { action, id, evidenceUrl, mediaType } = btn.dataset;
      if (action === 'mark-paid' && id) {
          markFinePaid(id);
      } else if (action === 'open-review' && id) {
          openReviewModal(id);
      } else if (action === 'show-qr' && id) {
          openAdminQrModal(id);
      } else if (action === 'mark-reviewed' && id) {
          markViolationReviewed(id);
      } else if (action === 'preview-evidence' && evidenceUrl) {
          openEvidencePreview(evidenceUrl, mediaType || 'image');
      }
  });

document
  .getElementById('appealsTable')
  ?.addEventListener('click', event => {
      const btn = event.target.closest('button[data-action]');
      if (!btn) return;
      const { action, id, evidenceUrl, mediaType } = btn.dataset;
      if (action === 'appeal-review' && id) {
          handleAppealDecision(id, 'Under Review');
      } else if (action === 'appeal-approve' && id) {
          handleAppealDecision(id, 'Approved');
      } else if (action === 'appeal-reject' && id) {
          handleAppealDecision(id, 'Rejected');
      } else if (action === 'preview-evidence' && evidenceUrl) {
          openEvidencePreview(evidenceUrl, mediaType || 'image');
      }
  });

document
  .getElementById('confirmViolationBtn')
  ?.addEventListener('click', () => submitViolationReview('Confirmed Violation'));

document
  .getElementById('rejectViolationBtn')
  ?.addEventListener('click', () => submitViolationReview('Rejected Violation'));

document
  .getElementById('enrollPhotoBtn')
  ?.addEventListener('click', enrollFaceFromPhotos);

document
  .getElementById('addCameraBtn')
  ?.addEventListener('click', addCamera);

document
  .getElementById('testRecordsTable')
  ?.addEventListener('click', event => {
      const btn = event.target.closest('button[data-action]');
      if (!btn) return;
      const { action, id, evidenceUrl } = btn.dataset;
      if (action === 'delete-test-record' && id) {
          deleteTestRecord(id);
      } else if (action === 'preview-evidence' && evidenceUrl) {
          openEvidencePreview(evidenceUrl);
      }
  });

document
  .getElementById('surveillanceTable')
  ?.addEventListener('click', event => {
      const btn = event.target.closest('button[data-action]');
      if (!btn) return;
      if (btn.dataset.action === 'preview-evidence' && btn.dataset.evidenceUrl) {
          openEvidencePreview(btn.dataset.evidenceUrl);
      }
  });

document
  .getElementById('studentTable')
  ?.addEventListener('click', event => {
      const btn = event.target.closest('button[data-action]');
      if (!btn) return;
      const { action, studentId } = btn.dataset;
      if (action === 'edit-student' && studentId) {
          editStudent(studentId);
      } else if (action === 'delete-student' && studentId) {
          deleteStudent(studentId);
      }
  });

document
  .getElementById('analyzeVideoBtn')
  ?.addEventListener(
    'click',
    analyzeUploadedVideo
  );

document
    .getElementById('startCameraBtn')
    .addEventListener('click', startFaceCamera);

document
    .getElementById('captureFaceBtn')
    .addEventListener('click', enrollFace);

document
    .getElementById('identifyFaceBtn')
    .addEventListener('click', identifyFace);

document
    .getElementById('startSurveillanceBtn')
    .addEventListener(
        'click',
        startSurveillance
    );

document
    .getElementById('stopSurveillanceBtn')
    .addEventListener(
        'click',
        stopSurveillance
    );

let editingStudentId = null;

async function editStudent(studentId) {
    try {
        const student = await getJSON(
            `/api/students/${encodeURIComponent(studentId)}`
        );

        editingStudentId = student.studentId;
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

function closeEditStudentModal() {
    editingStudentId = null;
    const modal = document.getElementById('editStudentModal');
    if (modal) modal.style.display = 'none';
}

async function saveEditStudent() {
    if (!editingStudentId) return;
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

        const response = await apiFetch(
            `/api/students/${encodeURIComponent(editingStudentId)}`,
            {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            }
        );

        const result = await response.json();
        if (!response.ok) {
            throw new Error(result.message || 'Unable to update student');
        }

        closeEditStudentModal();
        await loadData();
    } catch (error) {
        console.error(error);
        msg.textContent = error.message;
        msg.className = 'form-message error';
    } finally {
        if (saveBtn) saveBtn.disabled = false;
    }
}

document
  .getElementById('saveEditStudentBtn')
  ?.addEventListener('click', saveEditStudent);

async function deleteStudent(studentId) {

    const confirmed = confirm(
        `Are you sure you want to delete student ${studentId}?`
    );


    if (!confirmed) {
        return;
    }


    try {

        const response = await apiFetch(
            `/api/students/${encodeURIComponent(studentId)}`,
            {
                method: 'DELETE'
            }
        );


        const result =
            await response.json();


        if (!response.ok) {
            throw new Error(
                result.message ||
                'Unable to delete student'
            );
        }


        alert('Student deleted successfully.');

        await loadData();


    } catch (error) {

        console.error(error);

        alert(
            `Delete failed: ${error.message}`
        );
    }
}

function updateActiveNavigation() {
  const currentHash =
    window.location.hash || '#dashboard';

  document
    .querySelectorAll('.sidebar nav a')
    .forEach(link => {
      link.classList.toggle(
        'active',
        link.getAttribute('href') ===
          currentHash
      );
    });
}

window.addEventListener(
  'hashchange',
  updateActiveNavigation
);

updateActiveNavigation();

/* ================= THEME SWITCHER ================= */

const themeToggle =
    document.getElementById('themeToggle');

function applyTheme(theme) {

    if (theme === 'dark') {

        document.body.classList.add(
            'dark-theme'
        );

        themeToggle.textContent =
            '☀️ Light Mode';

    } else {

        document.body.classList.remove(
            'dark-theme'
        );

        themeToggle.textContent =
            '🌙 Dark Mode';
    }
}


const savedTheme =
    localStorage.getItem('greenEyeTheme') ||
    'light';

applyTheme(savedTheme);


themeToggle.addEventListener(
    'click',
    () => {

        const isDark =
            document.body.classList.contains(
                'dark-theme'
            );

        const newTheme =
            isDark ? 'light' : 'dark';

        localStorage.setItem(
            'greenEyeTheme',
            newTheme
        );

        applyTheme(newTheme);
    }
);

/* ================= ADMIN LOGOUT ================= */

const logoutBtn = document.getElementById('logoutBtn');

if (logoutBtn) {
    logoutBtn.addEventListener('click', () => {
        localStorage.removeItem('greeneyeToken');
        localStorage.removeItem('greeneyeRole');

        window.location.replace('/login.html');
    });
}

/* ================= SAFE AI LITTER TEST ================= */

async function runSafeLitterTest() {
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
        const response = await apiFetch(
            '/api/violations/analyze-test-save',
            {
                method: 'POST',
                body: formData
            }
        );

        const result = await response.json();

        if (!response.ok) {
            throw new Error(
                result.message || 'AI test failed.'
            );
        }

        if (result.litterDetected) {
            message.textContent =
                'Success! Litter detected. Test record saved with ₹0 fine.';

            message.className = 'form-message success';

            await loadTestRecords();
        } else {
            message.textContent =
                'Test completed. No litter detected, so no record was created.';

            message.className = 'form-message';
        }

    } catch (error) {
        console.error('Safe AI test error:', error);

        message.textContent =
            'Test failed: ' + error.message;

        message.className = 'form-message error';
    }
}
