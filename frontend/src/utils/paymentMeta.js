export const ONLINE_PAYMENT_METHODS = ['upi', 'debit_card', 'credit_card', 'net_banking'];

export function buildPaymentMethodOptions(t, { codDisabled = false, codMaxRupees = 15000 } = {}) {
  return [
    {
      id: 'upi',
      group: 'prepaid',
      name: t('phase16.methodUpiTitle', 'UPI Payment'),
      subtitle: t(
        'phase16.methodUpiSub',
        'Google Pay, PhonePe, Paytm and other UPI apps (examples only — sandbox test mode).'
      ),
      badge: t('phase16.sandboxBadge', 'Sandbox Test'),
      disabled: false,
      disabledReason: '',
    },
    {
      id: 'debit_card',
      group: 'prepaid',
      name: t('phase16.methodDebitTitle', 'Debit Card'),
      subtitle: t(
        'phase16.methodDebitSub',
        'Visa, Mastercard & RuPay debit cards supported via hosted sandbox test checkout.'
      ),
      badge: t('phase16.sandboxBadge', 'Sandbox Test'),
      disabled: false,
      disabledReason: '',
    },
    {
      id: 'credit_card',
      group: 'prepaid',
      name: t('phase16.methodCreditTitle', 'Credit Card'),
      subtitle: t(
        'phase16.methodCreditSub',
        'Pay with major credit cards in simulated test mode — no card numbers stored.'
      ),
      badge: t('phase16.sandboxBadge', 'Sandbox Test'),
      disabled: false,
      disabledReason: '',
    },
    {
      id: 'net_banking',
      group: 'prepaid',
      name: t('phase16.methodNetBankTitle', 'Net Banking'),
      subtitle: t(
        'phase16.methodNetBankSub',
        'Direct bank portal authorization simulated in sandbox test mode.'
      ),
      badge: t('phase16.sandboxBadge', 'Sandbox Test'),
      disabled: false,
      disabledReason: '',
    },
    {
      id: 'cod',
      group: 'cod',
      name: t('phase16.methodCodTitle', 'Cash on Delivery (COD)'),
      subtitle: t(
        'phase16.methodCodSub',
        'Pay shipping charges in cash at physical delivery handover — dispatch starts right away.'
      ),
      badge: t('phase16.payOnDeliveryBadge', 'Pay on Delivery'),
      disabled: Boolean(codDisabled),
      disabledReason: codDisabled
        ? t('phase16.codLimitReason', {
            max: codMaxRupees,
            defaultValue: `Cash on Delivery is available up to ₹${codMaxRupees} only.`,
          })
        : '',
    },
  ];
}

export function getPaymentStatusMeta(status, t) {
  const s = String(status || 'pending').toLowerCase();
  const map = {
    paid: {
      variant: 'success',
      symbol: '✓',
      label: t ? t('phase16.payStatusPaid', 'Paid') : 'Paid',
    },
    pending: {
      variant: 'warning',
      symbol: '◔',
      label: t ? t('phase16.payStatusPending', 'Payment Pending') : 'Payment Pending',
    },
    processing: {
      variant: 'info',
      symbol: '◔',
      label: t ? t('phase16.payStatusProcessing', 'Processing') : 'Processing',
    },
    failed: {
      variant: 'danger',
      symbol: '!',
      label: t ? t('phase16.payStatusFailed', 'Failed') : 'Failed',
    },
    cancelled: {
      variant: 'muted',
      symbol: '✕',
      label: t ? t('phase16.payStatusCancelled', 'Cancelled') : 'Cancelled',
    },
    expired: {
      variant: 'muted',
      symbol: '⏱',
      label: t ? t('phase16.payStatusExpired', 'Expired') : 'Expired',
    },
    cod_pending: {
      variant: 'cod',
      symbol: '₹',
      label: t ? t('phase16.payStatusCodPending', 'COD Awaiting') : 'COD Awaiting',
    },
    cod_collected: {
      variant: 'info',
      symbol: '₹',
      label: t ? t('phase16.payStatusCodCollected', 'COD Collected') : 'COD Collected',
    },
    cod_remitted: {
      variant: 'info',
      symbol: '₹',
      label: t ? t('phase16.payStatusCodRemitted', 'COD Remitted') : 'COD Remitted',
    },
    cod_reconciled: {
      variant: 'success',
      symbol: '✓',
      label: t ? t('phase16.payStatusCodReconciled', 'COD Reconciled') : 'COD Reconciled',
    },
    refund_pending: {
      variant: 'warning',
      symbol: '↺',
      label: t ? t('phase16.payStatusRefundPending', 'Refund Pending') : 'Refund Pending',
    },
    partially_refunded: {
      variant: 'info',
      symbol: '↺',
      label: t ? t('phase16.payStatusPartRefunded', 'Partially Refunded') : 'Partially Refunded',
    },
    refunded: {
      variant: 'muted',
      symbol: '↺',
      label: t ? t('phase16.payStatusRefunded', 'Refunded') : 'Refunded',
    },
    historical_unknown: {
      variant: 'muted',
      symbol: '•',
      label: t ? t('phase16.payStatusLegacy', 'Legacy') : 'Legacy',
    },
  };
  return map[s] || map.pending;
}

/**
 * Mirrors backend agentController.assignParcelToDelivery eligibility rules strictly:
 * - Terminal parcels (delivered / cancelled) cannot be assigned.
 * - Online prepaid parcels require verified paymentStatus === 'paid'.
 * - Eligible COD parcels and legacy parcels remain assignable cleanly.
 */
export function getAssignmentEligibility(parcel, t) {
  if (!parcel) {
    return { eligible: false, terminal: true, unpaidPrepaid: false, reason: '' };
  }

  if (['delivered', 'cancelled'].includes(parcel.status)) {
    return {
      eligible: false,
      terminal: true,
      unpaidPrepaid: false,
      reason: t
        ? t('phase16.assignBlockedTerminal', {
            status: parcel.status,
            defaultValue: `Cannot assign parcel with status '${parcel.status}'.`,
          })
        : `Cannot assign parcel with status '${parcel.status}'.`,
    };
  }

  const isOnlinePrepaid = ONLINE_PAYMENT_METHODS.includes(parcel.paymentMethod);
  const paymentStatus = parcel.paymentStatus || 'historical_unknown';

  if (isOnlinePrepaid && paymentStatus !== 'paid') {
    const msg = t
      ? t('phase16.assignBlockedUnpaid', {
          trackingId: parcel.trackingId,
          status: paymentStatus,
          defaultValue: `Prepaid parcel ${parcel.trackingId} cannot be assigned until customer payment is verified (current status: '${paymentStatus}').`,
        })
      : `Prepaid parcel ${parcel.trackingId} cannot be assigned until customer payment is verified (current status: '${paymentStatus}').`;

    return {
      eligible: false,
      terminal: false,
      unpaidPrepaid: true,
      reason: msg,
    };
  }

  return {
    eligible: true,
    terminal: false,
    unpaidPrepaid: false,
    reason: '',
  };
}
