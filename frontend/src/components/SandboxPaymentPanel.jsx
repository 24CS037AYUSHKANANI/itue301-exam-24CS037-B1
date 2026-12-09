import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import PaymentMethodIcon from './PaymentMethodIcon';
import { getPaymentStatusMeta } from '../utils/paymentMeta';
import { useAuth } from '../context/AuthContext';
import {
  executeSandboxPaymentOutcome,
  fetchAuthorizedDocumentBlob,
  fetchPaymentReceiptPdfBlob,
  retryPaymentTransaction,
} from '../services/api';

const TEST_METHOD_PRESETS = {
  upi: {
    labelKey: 'phase16.sandboxUpiPresetLabel',
    defaultLabel: 'Choose Simulated UPI Handle (Test Only)',
    options: ['swift.sandbox@oktest', 'demo.wallet@paytest', 'test.upi@banktest'],
  },
  debit_card: {
    labelKey: 'phase16.sandboxDebitPresetLabel',
    defaultLabel: 'Choose Test Card Network Profile (No Real Card Numbers)',
    options: ['Visa Test Card •••• 0004', 'Mastercard Test •••• 0008', 'RuPay Sandbox •••• 0012'],
  },
  credit_card: {
    labelKey: 'phase16.sandboxCreditPresetLabel',
    defaultLabel: 'Choose Test Credit Profile (No Real Card Numbers)',
    options: ['Visa Signature Sandbox •••• 1004', 'Mastercard World Test •••• 1008'],
  },
  net_banking: {
    labelKey: 'phase16.sandboxBankPresetLabel',
    defaultLabel: 'Select Test Bank Portal',
    options: ['SwiftTest National Bank', 'Demo Federal Clearing Bank', 'Sandbox Commercial Bank'],
  },
};

function SandboxPaymentPanel({
  paymentTx,
  parcel,
  onUpdated,
  onClose,
  compact = false,
}) {
  const { t, i18n } = useTranslation();
  const { token } = useAuth();

  const [busyAction, setBusyAction] = useState(''); // 'success' | 'fail' | 'cancel' | 'retry' | 'pdf'
  const [payErr, setPayErr] = useState('');
  const [payMsg, setPayMsg] = useState('');
  const [selectedTestProfile, setSelectedTestProfile] = useState(() => {
    const preset = TEST_METHOD_PRESETS[paymentTx?.paymentMethod];
    return preset ? preset.options[0] : '';
  });

  if (!paymentTx) return null;

  const statusMeta = getPaymentStatusMeta(paymentTx.status, t);
  const payableRupees = Number((paymentTx.amountPaise || 0) / 100).toFixed(2);
  const preset = TEST_METHOD_PRESETS[paymentTx.paymentMethod];
  const isPaid = paymentTx.status === 'paid';
  const isActionablePending = ['pending', 'processing'].includes(paymentTx.status) && paymentTx.isSandbox;
  const isRetryable = ['failed', 'expired', 'cancelled'].includes(paymentTx.status) && parcel?.status !== 'cancelled';

  async function triggerOutcome(outcome) {
    if (!paymentTx?._id || busyAction) return;
    setBusyAction(outcome);
    setPayErr('');
    setPayMsg('');
    try {
      const reason =
        outcome === 'fail'
          ? `Simulated decline using ${selectedTestProfile || paymentTx.paymentMethod}.`
          : outcome === 'cancel'
            ? 'Customer cancelled sandbox checkout session.'
            : '';
      const res = await executeSandboxPaymentOutcome(paymentTx._id, outcome, reason, token);
      const nextTx = res.payment || paymentTx;
      const nextParcel = res.parcel || parcel;
      if (onUpdated) {
        onUpdated({ payment: nextTx, parcel: nextParcel });
      }
      if (outcome === 'success') {
        setPayMsg(res.message || t('phase16.sandboxSuccessMsg', 'Payment authorized successfully in Sandbox Test Mode.'));
      } else if (outcome === 'cancel') {
        setPayErr(res.message || t('phase16.sandboxCancelledMsg', 'Payment session cancelled. You may safely retry anytime.'));
      } else {
        setPayErr(res.message || t('phase16.sandboxFailedMsg', 'Simulated payment failure recorded. Retry below without creating a duplicate booking.'));
      }
    } catch (err) {
      if (err.data?.payment && onUpdated) {
        onUpdated({ payment: err.data.payment, parcel });
      }
      setPayErr(err.message || t('phase16.paymentVerifyErr', 'Payment verification failed. Please retry.'));
    } finally {
      setBusyAction('');
    }
  }

  async function handleRetry() {
    if (!paymentTx?._id || busyAction) return;
    setBusyAction('retry');
    setPayErr('');
    setPayMsg('');
    try {
      const res = await retryPaymentTransaction(paymentTx._id, paymentTx.paymentMethod, token);
      if (res.payment && onUpdated) {
        onUpdated({
          payment: res.payment,
          parcel: parcel ? { ...parcel, paymentStatus: 'pending' } : parcel,
        });
      }
      setPayMsg(res.message || t('phase16.retryReadyMsg', 'Payment session refreshed. Complete authorization below.'));
    } catch (err) {
      setPayErr(err.message || t('phase16.retryErrMsg', 'Unable to start payment retry session.'));
    } finally {
      setBusyAction('');
    }
  }

  async function handleDownloadReceipt() {
    if (!paymentTx?._id || busyAction) return;
    setBusyAction('pdf');
    setPayErr('');
    try {
      const { blob, filename } = await fetchPaymentReceiptPdfBlob(paymentTx._id, token, false);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename || `Receipt-${paymentTx.transactionRef}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
    } catch (err) {
      setPayErr(err.message || 'Unable to download receipt PDF.');
    } finally {
      setBusyAction('');
    }
  }

  async function handleDownloadInvoice() {
    const pid = parcel?._id || paymentTx.parcelId?._id || paymentTx.parcelId;
    if (!pid || busyAction) return;
    setBusyAction('pdf');
    setPayErr('');
    try {
      const { blob, filename } = await fetchAuthorizedDocumentBlob(pid, 'invoice', token, {
        lang: i18n.language,
        disposition: 'attachment',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename || `Invoice-${paymentTx.trackingId}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
    } catch (err) {
      setPayErr(err.message || 'Unable to download invoice PDF.');
    } finally {
      setBusyAction('');
    }
  }

  return (
    <div className="sandbox-checkout-panel" data-testid="sandbox-checkout-card">
      <div className="sandbox-panel-header">
        <div className="sandbox-method-title">
          <span className="sandbox-method-icon-box">
            <PaymentMethodIcon method={paymentTx.paymentMethod} size={22} />
          </span>
          <div>
            <h3 style={{ margin: 0 }}>{t('phase13.checkoutTitle', 'Authorize Booking Payment')}</h3>
            <small className="muted-label">
              {paymentTx.isSandbox
                ? t(
                    'phase16.sandboxNoChargeNotice',
                    'Sandbox / Test Mode — Simulated verification only; no real money is charged.'
                  )
                : `Live Gateway Order: ${paymentTx.providerOrderId}`}
            </small>
          </div>
        </div>

        <div className="action-buttons-inline">
          {paymentTx.isSandbox && (
            <span className="pay-mode-tag pay-mode-sandbox" data-testid="sandbox-mode-pill">
              SANDBOX / TEST MODE
            </span>
          )}
          <span
            className={`pay-status-badge variant-${statusMeta.variant}`}
            data-testid="checkout-tx-status-pill"
          >
            <span aria-hidden="true">{statusMeta.symbol}</span>
            <span>{statusMeta.label}</span>
          </span>
          {onClose && (
            <button type="button" className="btn btn-outline btn-xs" onClick={onClose}>
              {t('common.close', 'Close')}
            </button>
          )}
        </div>
      </div>

      {payErr && (
        <div className="alert alert-error" role="alert" data-testid="sandbox-pay-error">
          {payErr}
        </div>
      )}
      {payMsg && (
        <div className="alert alert-success" role="status" data-testid="sandbox-pay-success">
          {payMsg}
        </div>
      )}

      {/* Pending prepaid warning */}
      {['pending', 'processing'].includes(paymentTx.status) && !payMsg && !payErr && (
        <div className="checkout-policy-panel" data-testid="payment-pending-notice">
          <strong>{t('phase16.paymentPendingTitle', 'Payment Pending Verification')}:</strong>{' '}
          <span>
            {t(
              'phase16.paymentPendingDesc',
              'Prepaid parcel assignment to a Delivery Executive remains disabled until this payment is verified.'
            )}
          </span>
        </div>
      )}

      <div className="sandbox-meta-grid">
        <div>
          <span className="detail-label">{t('booking.trackingIdLabel', 'Tracking ID')}</span>
          <strong className="detail-value">{paymentTx.trackingId || parcel?.trackingId}</strong>
        </div>
        <div>
          <span className="detail-label">{t('phase16.txRefLabel', 'Transaction Reference')}</span>
          <strong className="detail-value">{paymentTx.transactionRef}</strong>
        </div>
        {paymentTx.providerPaymentId && (
          <div>
            <span className="detail-label">{t('phase16.providerPayRef', 'Payment Reference')}</span>
            <strong className="detail-value">{paymentTx.providerPaymentId}</strong>
          </div>
        )}
        <div>
          <span className="detail-label">{t('phase16.serverPayableLabel', 'Authoritative Payable Amount')}</span>
          <strong className="detail-value charge-value">₹{payableRupees}</strong>
        </div>
      </div>

      {/* Simulated method-specific interface without collecting real credentials */}
      {isActionablePending && preset && (
        <div className="sandbox-simulator-box">
          <div className="form-group" style={{ marginBottom: '0.65rem' }}>
            <label htmlFor={`sbx-preset-${paymentTx._id}`}>
              {t(preset.labelKey, preset.defaultLabel)}
            </label>
            <select
              id={`sbx-preset-${paymentTx._id}`}
              value={selectedTestProfile}
              onChange={(e) => setSelectedTestProfile(e.target.value)}
              disabled={Boolean(busyAction)}
            >
              {preset.options.map((opt) => (
                <option key={opt} value={opt}>
                  {opt}
                </option>
              ))}
            </select>
            <small className="muted-label">
              {t(
                'phase16.noRealCredentialsNote',
                'Never enter real card numbers, CVVs, UPI PINs, or bank passwords. All simulation options verify through server HMAC confirmation.'
              )}
            </small>
          </div>

          <div className="sandbox-action-row">
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={Boolean(busyAction)}
              onClick={() => triggerOutcome('success')}
              data-testid="sandbox-pay-success-btn"
            >
              {busyAction === 'success'
                ? t('common.pleaseWait', 'Please wait...')
                : t('phase13.paySuccessSandboxBtn', 'Authorize Payment (Sandbox)')}
            </button>
            <button
              type="button"
              className="btn btn-outline btn-sm"
              disabled={Boolean(busyAction)}
              onClick={() => triggerOutcome('fail')}
              data-testid="sandbox-pay-fail-btn"
            >
              {busyAction === 'fail'
                ? t('common.pleaseWait', 'Please wait...')
                : t('phase13.payFailSandboxBtn', 'Simulate Payment Failure')}
            </button>
            <button
              type="button"
              className="btn btn-outline btn-sm"
              disabled={Boolean(busyAction)}
              onClick={() => triggerOutcome('cancel')}
              data-testid="sandbox-pay-cancel-btn"
            >
              {busyAction === 'cancel'
                ? t('common.pleaseWait', 'Please wait...')
                : t('phase16.cancelPaymentSessionBtn', 'Cancel Payment Session')}
            </button>
          </div>
        </div>
      )}

      {isRetryable && (
        <div className="sandbox-action-row" style={{ marginTop: '0.65rem' }}>
          <button
            type="button"
            className="btn btn-amber btn-sm"
            disabled={Boolean(busyAction)}
            onClick={handleRetry}
            data-testid="sandbox-pay-retry-btn"
          >
            {busyAction === 'retry'
              ? t('common.pleaseWait', 'Please wait...')
              : t('phase13.retryPaymentBtn', 'Retry Payment')}
          </button>
          <span className="muted-label">
            {t(
              'phase16.retrySameParcelHint',
              'Retries payment for this exact booking without creating a duplicate parcel.'
            )}
          </span>
        </div>
      )}

      {isPaid && (
        <div className="sandbox-verified-footer" data-testid="payment-verified-footer">
          <div className="pay-verified-pill-row">
            <span className="pay-status-badge variant-success">
              ✓ {t('phase16.dispatchEligibleBadge', 'Payment Verified — Eligible for Dispatch Assignment')}
            </span>
          </div>
          <div className="action-buttons-inline">
            <button
              type="button"
              className="btn btn-primary btn-xs"
              disabled={Boolean(busyAction)}
              onClick={handleDownloadReceipt}
              data-testid="checkout-download-receipt-btn"
            >
              {t('phase13.downloadReceiptBtn', 'Receipt PDF')}
            </button>
            <button
              type="button"
              className="btn btn-outline btn-xs"
              disabled={Boolean(busyAction)}
              onClick={handleDownloadInvoice}
              data-testid="checkout-download-invoice-btn"
            >
              {t('phase16.downloadInvoiceBtn', 'Invoice PDF')}
            </button>
            {!compact && (
              <Link to="/customer/payments" className="btn btn-outline btn-xs">
                {t('phase13.paymentsNav', 'My Payments')}
              </Link>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export default SandboxPaymentPanel;
