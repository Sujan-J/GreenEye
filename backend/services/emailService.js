import nodemailer from 'nodemailer';
import NotificationLog from '../models/NotificationLog.js';

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function isSmtpConfigured() {
  return Boolean(
    process.env.SMTP_HOST &&
    process.env.SMTP_USER &&
    process.env.SMTP_PASS
  );
}

function createTransporter() {
  if (process.env.GREENEYE_EMAIL_DRYRUN === 'true') {
    return nodemailer.createTransport({ jsonTransport: true });
  }

  if (!isSmtpConfigured()) {
    return null;
  }

  return nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT || 587),
    secure: process.env.SMTP_SECURE === 'true',
    auth: {
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASS
    }
  });
}

async function sendAndLogEmail({
  recipientEmail,
  recipientRole,
  eventType,
  relatedId,
  subject,
  text,
  html
}) {
  if (!recipientEmail) {
    return { status: 'Skipped (Not Configured)', reason: 'Missing recipient email' };
  }

  const transporter = createTransporter();
  if (!transporter) {
    await NotificationLog.create({
      recipientEmail,
      recipientRole,
      eventType,
      relatedId,
      subject,
      status: 'Skipped (Not Configured)',
      errorMessage: 'SMTP_HOST, SMTP_USER, or SMTP_PASS is not configured in environment.'
    }).catch(() => {});
    return { status: 'Skipped (Not Configured)' };
  }

  try {
    const fromAddress = process.env.SMTP_FROM || process.env.SMTP_USER || 'no-reply@greeneye.local';
    const info = await transporter.sendMail({
      from: fromAddress,
      to: recipientEmail,
      subject,
      text,
      html
    });

    await NotificationLog.create({
      recipientEmail,
      recipientRole,
      eventType,
      relatedId,
      subject,
      status: 'Sent',
      messageId: info?.messageId || ''
    }).catch(() => {});

    return { status: 'Sent', messageId: info?.messageId || '' };
  } catch (error) {
    console.error(`Email notification failed (${eventType}):`, error.message);

    await NotificationLog.create({
      recipientEmail,
      recipientRole,
      eventType,
      relatedId,
      subject,
      status: 'Failed',
      errorMessage: error.message
    }).catch(() => {});

    return { status: 'Failed', error: error.message };
  }
}

export async function notifyViolationApproved(student, violation) {
  if (!student?.email) return { status: 'Skipped (Not Configured)' };
  return sendAndLogEmail({
    recipientEmail: student.email,
    recipientRole: 'student',
    eventType: 'VIOLATION_APPROVED',
    relatedId: violation.violationId,
    subject: `[GreenEye] Confirmed Littering Violation: ${violation.violationId}`,
    text:
      `Hello ${student.name},\n\n` +
      `An administrator has reviewed and confirmed violation ${violation.violationId}.\n` +
      `Location: ${violation.location}\n` +
      `Date: ${new Date(violation.createdAt).toLocaleString()}\n` +
      `Please log in to the GreenEye Student Portal to review the evidence, pay the fine, or submit an appeal.\n`,
    html:
      `<p>Hello <strong>${escapeHtml(student.name)}</strong>,</p>` +
      `<p>An administrator has reviewed and confirmed violation <strong>${escapeHtml(violation.violationId)}</strong>.</p>` +
      `<p><strong>Location:</strong> ${escapeHtml(violation.location)}</p>` +
      `<p>Please log in to the GreenEye Student Portal to review the evidence, pay the fine, or submit an appeal.</p>`
  });
}

export async function notifyFineIssued(student, violation) {
  if (!student?.email) return { status: 'Skipped (Not Configured)' };
  return sendAndLogEmail({
    recipientEmail: student.email,
    recipientRole: 'student',
    eventType: 'FINE_ISSUED',
    relatedId: violation.violationId,
    subject: `[GreenEye] Fine Issued (₹${violation.fineAmount}) - ${violation.violationId}`,
    text:
      `Hello ${student.name},\n\n` +
      `A fine of ₹${violation.fineAmount} has been issued for confirmed violation ${violation.violationId}.\n` +
      `Status: ${violation.paymentStatus}\n` +
      `You can view the UPI QR code or submit an appeal in the GreenEye Student Portal.\n`,
    html:
      `<p>Hello <strong>${escapeHtml(student.name)}</strong>,</p>` +
      `<p>A fine of <strong>₹${escapeHtml(violation.fineAmount)}</strong> has been issued for confirmed violation <strong>${escapeHtml(violation.violationId)}</strong>.</p>` +
      `<p>You can view the UPI QR code or submit an appeal in the GreenEye Student Portal.</p>`
  });
}

export async function notifyAppealSubmitted(adminEmail, student, violation, appeal) {
  const targetEmail = adminEmail || process.env.ADMIN_EMAIL;
  return sendAndLogEmail({
    recipientEmail: targetEmail,
    recipientRole: 'admin',
    eventType: 'APPEAL_SUBMITTED',
    relatedId: appeal.appealId,
    subject: `[GreenEye] New Student Appeal ${appeal.appealId} (${student.studentId})`,
    text:
      `Student ${student.name} (${student.studentId}) submitted an appeal for violation ${violation.violationId}.\n\n` +
      `Reason: ${appeal.reason}\n` +
      `Review it in the GreenEye Admin Dashboard.\n`,
    html:
      `<p>Student <strong>${escapeHtml(student.name)} (${escapeHtml(student.studentId)})</strong> submitted an appeal for violation <strong>${escapeHtml(violation.violationId)}</strong>.</p>` +
      `<p><strong>Reason:</strong> ${escapeHtml(appeal.reason)}</p>`
  });
}

export async function notifyAppealDecision(student, violation, appeal) {
  if (!student?.email) return { status: 'Skipped (Not Configured)' };
  return sendAndLogEmail({
    recipientEmail: student.email,
    recipientRole: 'student',
    eventType: 'APPEAL_DECISION',
    relatedId: appeal.appealId,
    subject: `[GreenEye] Appeal ${appeal.appealId} ${appeal.status}`,
    text:
      `Hello ${student.name},\n\n` +
      `Your appeal ${appeal.appealId} for violation ${violation.violationId} has been updated to: ${appeal.status}.\n` +
      `Admin Decision: ${appeal.adminDecision || 'N/A'}\n`,
    html:
      `<p>Hello <strong>${escapeHtml(student.name)}</strong>,</p>` +
      `<p>Your appeal <strong>${escapeHtml(appeal.appealId)}</strong> for violation <strong>${escapeHtml(violation.violationId)}</strong> is now <strong>${escapeHtml(appeal.status)}</strong>.</p>` +
      `<p><strong>Admin Decision:</strong> ${escapeHtml(appeal.adminDecision || 'N/A')}</p>`
  });
}

export async function notifyPaymentConfirmed(student, violation) {
  if (!student?.email) return { status: 'Skipped (Not Configured)' };
  return sendAndLogEmail({
    recipientEmail: student.email,
    recipientRole: 'student',
    eventType: 'PAYMENT_CONFIRMED',
    relatedId: violation.violationId,
    subject: `[GreenEye] Payment Confirmed - ${violation.violationId}`,
    text:
      `Hello ${student.name},\n\n` +
      `Your fine payment of ₹${violation.fineAmount} for violation ${violation.violationId} has been verified as Paid.\n` +
      `Reference: ${violation.paymentReference || 'Manual Admin Verification'}\n`,
    html:
      `<p>Hello <strong>${escapeHtml(student.name)}</strong>,</p>` +
      `<p>Your fine payment of <strong>₹${escapeHtml(violation.fineAmount)}</strong> for violation <strong>${escapeHtml(violation.violationId)}</strong> has been verified as <strong>Paid</strong>.</p>` +
      `<p><strong>Reference:</strong> ${escapeHtml(violation.paymentReference || 'Manual Admin Verification')}</p>`
  });
}
