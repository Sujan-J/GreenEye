import QRCode from 'qrcode';

export function getDefaultFineAmount() {
  const parsed = Number(process.env.DEFAULT_FINE_AMOUNT || 100);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 100;
}

export async function generateUpiPaymentPayload(violation) {
  const upiId = (process.env.UPI_ID || 'greeneye.campus@upi').trim();
  const payeeName = (process.env.UPI_PAYEE_NAME || 'GreenEye Campus').trim();
  const amount = Number(violation.fineAmount || 0).toFixed(2);
  const note = `GreenEye Fine ${violation.violationId}`;

  const params = new URLSearchParams({
    pa: upiId,
    pn: payeeName,
    am: amount,
    cu: 'INR',
    tn: note
  });

  const upiUri = `upi://pay?${params.toString()}`;
  const qrDataUrl = await QRCode.toDataURL(upiUri, {
    width: 240,
    margin: 2
  });

  return {
    upiConfigured: Boolean(process.env.UPI_ID),
    upiId,
    payeeName,
    amount: Number(amount),
    currency: 'INR',
    note,
    upiUri,
    qrDataUrl,
    verificationMode: 'Manual Admin Verification'
  };
}
