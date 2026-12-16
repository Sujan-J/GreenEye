import { isPendingViolationStatus, isConfirmedViolationStatus } from './core.js';

export function updateAnalyticsCharts(violations) {
  if (typeof Chart === 'undefined') {
    console.error('Chart.js is not loaded.');
    return;
  }

  const dailyLabels = [];
  const dailyCounts = [];

  for (let i = 6; i >= 0; i--) {
    const date = new Date();
    date.setHours(0, 0, 0, 0);
    date.setDate(date.getDate() - i);

    dailyLabels.push(
      date.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })
    );

    const count = violations.filter(record => {
      if (!record.createdAt) return false;
      const recordDate = new Date(record.createdAt);
      return !isNaN(recordDate.getTime()) && recordDate.toDateString() === date.toDateString();
    }).length;

    dailyCounts.push(count);
  }

  const pendingCount = violations.filter(v => isPendingViolationStatus(v.status)).length;
  const reviewedCount = violations.filter(v => isConfirmedViolationStatus(v.status)).length;
  const otherCount = violations.length - pendingCount - reviewedCount;

  const confidenceRanges = ['0–20%', '21–40%', '41–60%', '61–80%', '81–100%'];
  const confidenceCounts = [0, 0, 0, 0, 0];

  violations.forEach(record => {
    let confidence = Number(record.confidence || 0);
    if (!Number.isFinite(confidence)) return;
    if (confidence <= 1) confidence *= 100;
    if (confidence < 0 || confidence > 100) return;
    const index = Math.min(Math.floor(confidence / 20), 4);
    confidenceCounts[index]++;
  });

  ['dailyDetectionChart', 'reviewStatusChart', 'confidenceChart'].forEach(id => {
    const existingChart = Chart.getChart(id);
    if (existingChart) existingChart.destroy();
  });

  new Chart(document.getElementById('dailyDetectionChart'), {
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
      plugins: { legend: { display: false } },
      scales: { y: { beginAtZero: true, ticks: { precision: 0 } } }
    }
  });

  new Chart(document.getElementById('reviewStatusChart'), {
    type: 'doughnut',
    data: {
      labels: ['Pending Review', 'Confirmed / Reviewed', 'Rejected / Other'],
      datasets: [{
        data: [pendingCount, reviewedCount, otherCount],
        backgroundColor: ['#f59e0b', '#16a34a', '#64748b']
      }]
    },
    options: { responsive: true, maintainAspectRatio: false }
  });

  new Chart(document.getElementById('confidenceChart'), {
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
      scales: { y: { beginAtZero: true, ticks: { precision: 0 } } }
    }
  });
}
