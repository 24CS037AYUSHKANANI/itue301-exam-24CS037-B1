import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import DashboardLayout from '../components/DashboardLayout';
import PaymentMethodIcon from '../components/PaymentMethodIcon';
import SandboxPaymentPanel from '../components/SandboxPaymentPanel';
import ToastBanner from '../components/ToastBanner';
import { useAuth } from '../context/AuthContext';
import {
  fetchAuthorizedDocumentBlob,
  fetchPaymentReceiptPdfBlob,
  fetchRefundConfirmationPdfBlob,
  getMyPaymentDetail,
  getMyPaymentHistory,
  getMyRefunds,
  requestCustomerRefund,
} from '../services/api';
import { formatIstDateTime } from '../utils/dateTime';
import { getPaymentStatusMeta } from '../utils/paymentMeta';

function CustomerPaymentsPage() {
  const { t, i18n } = useTranslation();
  const { token } = useAuth();

  const [search, setSearch] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('All');
  const [status, setStatus] = useState('All');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [sort, setSort] = useState('newest');
  const [page, setPage] = useState(1);

  const [summary, setSummary] = useState(null);
  const [providerMode, setProviderMode] = useState('sandbox');
  const [transactions, setTransactions] = useState([]);
  const [refunds, setRefunds] = useState([]);
  const [pagination, setPagination] = useState({ page: 1, totalPages: 1, total: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [actionMsg, setActionMsg] = useState('');
  const [toast, setToast] = useState(null);

  // Detail, Sandbox Payment & Refund Modals
  const [selectedDetail, setSelectedDetail] = useState(null);
  const [activeSandboxTx, setActiveSandboxTx] = useState(null);
  const [refundTarget, setRefundTarget] = useState(null);
  const [refundType, setRefundType] = useState('full');
  const [refundAmount, setRefundAmount] = useState('');
  const [refundReason, setRefundReason] = useState('');
  const [busy, setBusy] = useState(false);

  const queryParams = useMemo(() => {
    const p = { sort, page, limit: 10 };
    if (search.trim()) p.search = search.trim();
    if (paymentMethod !== 'All') p.paymentMethod = paymentMethod;
    if (status !== 'All') p.status = status;
    if (dateFrom) p.dateFrom = dateFrom;
    if (dateTo) p.dateTo = dateTo;
    return p;
  }, [search, paymentMethod, status, dateFrom, dateTo, sort, page]);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [payRes, rfdRes] = await Promise.all([
        getMyPaymentHistory(token, queryParams),
        getMyRefunds(token),
      ]);
      setSummary(payRes.summary || null);
      setProviderMode(payRes.providerMode || 'sandbox');
      setTransactions(payRes.transactions || []);
      setPagination(payRes.pagination || { page: 1, totalPages: 1, total: 0 });
      setRefunds(rfdRes.refunds || []);
    } catch (err) {
      setError(err.message || 'Unable to load payment records.');
    } finally {
      setLoading(false);
    }
  }, [token, queryParams]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  async function openTransactionDetail(txId) {
    setError('');
    try {
      const res = await getMyPaymentDetail(txId, token);
      setSelectedDetail(res);
    } catch (err) {
      setError(err.message || 'Could not load transaction detail.');
    }
  }

  async function handleSubmitRefund(e) {
    e.preventDefault();
    if (!refundTarget) return;
    setBusy(true);
    setError('');
    setActionMsg('');
    try {
      const res = await requestCustomerRefund(
        {
          parcelId: refundTarget.parcelId?._id || refundTarget.parcelId,
          refundType,
          requestedAmountRupees: refundType === 'partial' ? Number(refundAmount) : undefined,
          reason: refundReason.trim(),
        },
        token
      );
      const okMsg = res.message || 'Refund request submitted.';
      setActionMsg(okMsg);
      setToast({ type: 'success', message: okMsg });
      setRefundTarget(null);
      setRefundReason('');
      setRefundAmount('');
      loadAll();
    } catch (err) {
      const errMsg = err.message || 'Refund request failed.';
      setError(errMsg);
      setToast({ type: 'error', message: errMsg });
    } finally {
      setBusy(false);
    }
  }

  async function openBlobAction(promiseFn, fallbackName, mode = 'download') {
    setError('');
    try {
      const { blob, filename } = await promiseFn();
      const url = URL.createObjectURL(blob);
      if (mode === 'preview') {
        window.open(url, '_blank', 'noopener,noreferrer');
      } else {
        const a = document.createElement('a');
        a.href = url;
        a.download = filename || fallbackName;
        document.body.appendChild(a);
        a.click();
        a.remove();
      }
      setTimeout(() => URL.revokeObjectURL(url), 4000);
    } catch (err) {
      setError(err.message || 'Unable to generate PDF document.');
    }
  }

  return (
    <DashboardLayout>
      <section className="page-container" data-testid="customer-payments-page">
        <div className="page-header-row card">
          <div>
            <h1>{t('phase13.paymentsTitle', 'Customer Payments & Refunds')}</h1>
            <p className="subtitle">
              {t(
                'phase13.paymentsSubtitle',
                'Real payment transactions, gateway receipts, refund requests, and COD balance tracking.'
              )}
            </p>
          </div>
          <div className="action-buttons-inline">
            {providerMode === 'sandbox' && (
              <span className="pill-badge">SANDBOX / TEST MODE</span>
            )}
            <Link to="/book" className="btn btn-amber btn-sm">
              {t('dashboard.bookParcel')}
            </Link>
          </div>
        </div>

        {error && (
          <div className="alert alert-error" role="alert">
            <span>{error}</span>
            <button
              type="button"
              className="btn btn-outline btn-xs"
              style={{ marginLeft: '0.75rem' }}
              onClick={loadAll}
            >
              {t('common.retry', 'Retry')}
            </button>
          </div>
        )}
        {actionMsg && (
          <div className="alert alert-success" role="status">
            {actionMsg}
          </div>
        )}

        {/* Strict Balanced 3 x 2 KPI Grid (6 Summary Cards) — hidden when API unavailable so fake 0s are not shown */}
        {(!error || summary) && (
          <div className="kpi-grid kpi-grid-3" data-testid="customer-payments-kpis">
            <div className="card kpi-card kpi-green">
              <span className="kpi-label">{t('phase16.kpiTotalPaid', 'Total Amount Paid')}</span>
              <strong className="kpi-value">₹{Number(summary?.totalPaidRupees || 0).toFixed(2)}</strong>
            </div>
            <div className="card kpi-card kpi-blue">
              <span className="kpi-label">{t('phase16.kpiSuccessfulCount', 'Successful Payments')}</span>
              <strong className="kpi-value">{summary?.successfulCount ?? 0}</strong>
            </div>
            <div className="card kpi-card kpi-orange">
              <span className="kpi-label">{t('phase16.kpiPendingCount', 'Pending Payments')}</span>
              <strong className="kpi-value">{summary?.pendingCount ?? 0}</strong>
            </div>
            <div className="card kpi-card kpi-grey">
              <span className="kpi-label">{t('phase16.kpiFailedCount', 'Failed Payments')}</span>
              <strong className="kpi-value">{summary?.failedCount ?? 0}</strong>
            </div>
            <div className="card kpi-card kpi-purple">
              <span className="kpi-label">{t('phase16.kpiTotalRefunds', 'Total Refunds Completed')}</span>
              <strong className="kpi-value">₹{Number(summary?.totalRefundsRupees || 0).toFixed(2)}</strong>
            </div>
            <div className="card kpi-card kpi-primary">
              <span className="kpi-label">{t('phase16.kpiOutstandingCod', 'Outstanding COD Amount')}</span>
              <strong className="kpi-value">₹{Number(summary?.outstandingCodRupees || 0).toFixed(2)}</strong>
            </div>
          </div>
        )}

        {/* Filters */}
        <div className="card">
          <div className="filter-controls-bar">
            <input
              type="search"
              placeholder="Search Transaction Ref or Tracking ID..."
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              data-testid="payments-search-input"
            />
            <select
              value={paymentMethod}
              onChange={(e) => {
                setPaymentMethod(e.target.value);
                setPage(1);
              }}
            >
              <option value="All">All Methods</option>
              <option value="upi">UPI</option>
              <option value="debit_card">Debit Card</option>
              <option value="credit_card">Credit Card</option>
              <option value="net_banking">Net Banking</option>
              <option value="cod">COD</option>
            </select>
            <select
              value={status}
              onChange={(e) => {
                setStatus(e.target.value);
                setPage(1);
              }}
            >
              <option value="All">All Statuses</option>
              <option value="paid">Paid</option>
              <option value="pending">Pending</option>
              <option value="failed">Failed</option>
              <option value="cod_pending">COD Pending</option>
              <option value="refund_pending">Refund Pending</option>
              <option value="partially_refunded">Partially Refunded</option>
              <option value="refunded">Refunded</option>
              <option value="cancelled">Cancelled</option>
            </select>
            <input type="date" value={dateFrom} onChange={(e) => { setDateFrom(e.target.value); setPage(1); }} />
            <input type="date" value={dateTo} onChange={(e) => { setDateTo(e.target.value); setPage(1); }} />
            <select value={sort} onChange={(e) => { setSort(e.target.value); setPage(1); }}>
              <option value="newest">Newest First</option>
              <option value="oldest">Oldest First</option>
              <option value="amount_desc">Highest Amount</option>
              <option value="amount_asc">Lowest Amount</option>
            </select>
          </div>
        </div>

        {/* Transactions Table */}
        <div className="card">
          <h2 style={{ marginTop: 0 }}>{t('phase16.txHistoryHeading', 'Payment Transaction History')}</h2>
          {loading ? (
            <div className="skeleton-stack">
              <div className="skeleton-line" />
              <div className="skeleton-line" />
              <div className="skeleton-line" />
            </div>
          ) : error && transactions.length === 0 ? (
            <div className="empty-state">
              <p className="subtitle">{t('phase16.txUnavailableErr', 'Unable to fetch payment records right now.')}</p>
              <button type="button" className="btn btn-primary btn-sm" onClick={loadAll}>
                {t('common.retry', 'Retry')}
              </button>
            </div>
          ) : transactions.length === 0 ? (
            <div className="empty-state">
              <p className="subtitle">{t('phase16.noTxMatches', 'No payment transactions match your filters yet.')}</p>
              <Link to="/book" className="btn btn-primary btn-sm">
                {t('dashboard.bookParcel')}
              </Link>
            </div>
          ) : (
            <div className="table-scroll">
              <table className="data-table" data-testid="customer-payments-table">
                <thead>
                  <tr>
                    <th>Transaction Ref</th>
                    <th>Tracking ID</th>
                    <th>Payment Date</th>
                    <th>Method</th>
                    <th>Amount</th>
                    <th>Status</th>
                    <th>Refund</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {transactions.map((tx) => {
                    const parcelObjId = tx.parcelId?._id || tx.parcelId;
                    const statusMeta = getPaymentStatusMeta(tx.status, t);
                    const canRetry =
                      ['failed', 'expired', 'pending', 'cancelled'].includes(tx.status) &&
                      tx.paymentMethod !== 'cod' &&
                      tx.parcelId?.status !== 'cancelled';
                    const canRefund =
                      ['paid', 'partially_refunded'].includes(tx.status) &&
                      !['requested', 'under_review', 'approved', 'processing'].includes(tx.refund?.status);

                    return (
                      <tr key={tx._id} data-testid={`tx-row-${tx.trackingId}`}>
                        <td>
                          <strong>{tx.transactionRef}</strong>
                          {tx.isSandbox && <div className="muted-label">SANDBOX</div>}
                          {tx.providerPaymentId && (
                            <div className="muted-label" style={{ fontSize: '0.72rem' }}>
                              Ref: {tx.providerPaymentId}
                            </div>
                          )}
                        </td>
                        <td className="tracking-id">{tx.trackingId}</td>
                        <td>{formatIstDateTime(tx.paidAt || tx.createdAt, i18n.language)}</td>
                        <td>
                          <span className="pay-method-mini">
                            <PaymentMethodIcon method={tx.paymentMethod} size={16} />
                            <span>{String(tx.paymentMethod).toUpperCase()}</span>
                          </span>
                        </td>
                        <td>
                          <strong>₹{Number(tx.amountRupees || 0).toFixed(2)}</strong>
                        </td>
                        <td>
                          <span className={`pay-status-badge variant-${statusMeta.variant}`}>
                            <span aria-hidden="true">{statusMeta.symbol}</span>
                            <span>{statusMeta.label}</span>
                          </span>
                        </td>
                        <td>{tx.refund ? `${tx.refund.status} (${tx.refund.refundRef})` : '—'}</td>
                        <td>
                          <div className="action-buttons-inline">
                            <button
                              type="button"
                              className="btn btn-outline btn-xs"
                              onClick={() => openTransactionDetail(tx._id)}
                              data-testid={`tx-inspect-${tx.trackingId}`}
                            >
                              Details
                            </button>
                            {canRetry && (
                              <button
                                type="button"
                                className="btn btn-amber btn-xs"
                                disabled={busy}
                                onClick={() => setActiveSandboxTx(tx)}
                                data-testid={`tx-retry-${tx.trackingId}`}
                              >
                                {tx.status === 'pending'
                                  ? t('phase16.payNowBtn', 'Pay Now')
                                  : t('phase13.retryPaymentBtn', 'Retry')}
                              </button>
                            )}
                            {canRefund && (
                              <button
                                type="button"
                                className="btn btn-outline btn-xs"
                                onClick={() => {
                                  setRefundTarget(tx);
                                  setRefundType('full');
                                  setRefundAmount(String(tx.amountRupees));
                                  setRefundReason('');
                                }}
                                data-testid={`tx-refund-${tx.trackingId}`}
                              >
                                Request Refund
                              </button>
                            )}
                            <button
                              type="button"
                              className="btn btn-outline btn-xs"
                              onClick={() =>
                                openBlobAction(
                                  () => fetchPaymentReceiptPdfBlob(tx._id, token, true),
                                  `Receipt-${tx.transactionRef}.pdf`,
                                  'preview'
                                )
                              }
                            >
                              Preview Receipt
                            </button>
                            <button
                              type="button"
                              className="btn btn-primary btn-xs"
                              onClick={() =>
                                openBlobAction(
                                  () => fetchPaymentReceiptPdfBlob(tx._id, token, false),
                                  `Receipt-${tx.transactionRef}.pdf`
                                )
                              }
                              data-testid={`tx-receipt-pdf-${tx.trackingId}`}
                            >
                              Receipt PDF
                            </button>
                            {parcelObjId && (
                              <button
                                type="button"
                                className="btn btn-outline btn-xs"
                                onClick={() =>
                                  openBlobAction(
                                    () =>
                                      fetchAuthorizedDocumentBlob(parcelObjId, 'invoice', token, {
                                        lang: i18n.language,
                                        disposition: 'attachment',
                                      }),
                                    `Invoice-${tx.trackingId}.pdf`
                                  )
                                }
                              >
                                Invoice PDF
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {pagination.totalPages > 1 && (
            <div className="pagination-bar" style={{ marginTop: '0.85rem' }}>
              <button
                type="button"
                className="btn btn-outline btn-sm"
                disabled={page <= 1}
                onClick={() => setPage((p) => p - 1)}
              >
                Previous
              </button>
              <span>
                Page {pagination.page} of {pagination.totalPages} ({pagination.total} total)
              </span>
              <button
                type="button"
                className="btn btn-outline btn-sm"
                disabled={page >= pagination.totalPages}
                onClick={() => setPage((p) => p + 1)}
              >
                Next
              </button>
            </div>
          )}
        </div>

        {/* Refunds Section */}
        <div className="card">
          <h2 style={{ marginTop: 0 }}>Refund History &amp; Confirmations</h2>
          {refunds.length === 0 ? (
            <p className="muted-label">No refund requests submitted yet.</p>
          ) : (
            <div className="table-scroll">
              <table className="data-table" data-testid="customer-refunds-table">
                <thead>
                  <tr>
                    <th>Refund Ref</th>
                    <th>Tracking ID</th>
                    <th>Type</th>
                    <th>Requested</th>
                    <th>Approved</th>
                    <th>Status</th>
                    <th>Reason</th>
                    <th>Document</th>
                  </tr>
                </thead>
                <tbody>
                  {refunds.map((rf) => (
                    <tr key={rf._id} data-testid={`rfd-row-${rf.refundRef}`}>
                      <td>
                        <strong>{rf.refundRef}</strong>
                        {rf.isSandbox && <div className="muted-label">SANDBOX</div>}
                      </td>
                      <td className="tracking-id">{rf.trackingId}</td>
                      <td>{rf.refundType}</td>
                      <td>₹{Number(rf.requestedAmountRupees || 0).toFixed(2)}</td>
                      <td>₹{Number(rf.approvedAmountRupees || 0).toFixed(2)}</td>
                      <td>
                        <span className="pill-badge">{rf.status}</span>
                      </td>
                      <td>{rf.reason}</td>
                      <td>
                        <button
                          type="button"
                          className="btn btn-outline btn-xs"
                          onClick={() =>
                            openBlobAction(
                              () => fetchRefundConfirmationPdfBlob(rf._id, token, false),
                              `Refund-${rf.refundRef}.pdf`
                            )
                          }
                        >
                          Refund PDF
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Refund Request Modal */}
        {refundTarget && (
          <div className="modal-backdrop" role="presentation" onClick={() => setRefundTarget(null)}>
            <div className="modal-panel card" onClick={(e) => e.stopPropagation()} data-testid="refund-request-modal">
              <div className="modal-header">
                <h3>Request Refund — {refundTarget.trackingId}</h3>
                <button type="button" className="btn btn-outline btn-sm" onClick={() => setRefundTarget(null)}>
                  Close
                </button>
              </div>
              <form onSubmit={handleSubmitRefund} className="form-stack">
                <div className="form-group">
                  <label htmlFor="rfd-type">Refund Type</label>
                  <select
                    id="rfd-type"
                    value={refundType}
                    onChange={(e) => setRefundType(e.target.value)}
                    data-testid="refund-type-select"
                  >
                    <option value="full">Full Eligible Refund (₹{Number(refundTarget.amountRupees || 0).toFixed(2)})</option>
                    <option value="partial">Partial Refund</option>
                  </select>
                </div>
                {refundType === 'partial' && (
                  <div className="form-group">
                    <label htmlFor="rfd-amt">Requested Refund Amount (Max ₹{Number(refundTarget.amountRupees || 0).toFixed(2)})</label>
                    <input
                      id="rfd-amt"
                      type="number"
                      step="0.01"
                      min="1"
                      max={refundTarget.amountRupees}
                      value={refundAmount}
                      onChange={(e) => setRefundAmount(e.target.value)}
                      required
                    />
                  </div>
                )}
                <div className="form-group">
                  <label htmlFor="rfd-reason">Refund Reason *</label>
                  <textarea
                    id="rfd-reason"
                    rows="3"
                    value={refundReason}
                    onChange={(e) => setRefundReason(e.target.value)}
                    placeholder="Explain cancellation / service discrepancy..."
                    data-testid="refund-reason-input"
                    required
                  />
                </div>
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={busy}
                  data-testid="refund-submit-btn"
                >
                  {busy ? t('common.pleaseWait') : 'Submit Refund Request'}
                </button>
              </form>
            </div>
          </div>
        )}

        {/* Transaction Detail Drawer */}
        {selectedDetail?.transaction && (
          <div className="modal-backdrop" role="presentation" onClick={() => setSelectedDetail(null)}>
            <div className="modal-panel card" onClick={(e) => e.stopPropagation()} data-testid="tx-detail-drawer">
              <div className="modal-header">
                <h3>{selectedDetail.transaction.transactionRef}</h3>
                <button type="button" className="btn btn-outline btn-sm" onClick={() => setSelectedDetail(null)}>
                  Close
                </button>
              </div>
              <div className="parcel-details">
                <div className="detail-item">
                  <span className="detail-label">Tracking ID</span>
                  <strong className="detail-value">{selectedDetail.transaction.trackingId}</strong>
                </div>
                <div className="detail-item">
                  <span className="detail-label">Amount</span>
                  <strong className="detail-value">₹{selectedDetail.transaction.amountRupees.toFixed(2)}</strong>
                </div>
                <div className="detail-item">
                  <span className="detail-label">Method</span>
                  <span className="detail-value">{selectedDetail.transaction.paymentMethod}</span>
                </div>
                <div className="detail-item">
                  <span className="detail-label">Provider Order ID</span>
                  <span className="detail-value">{selectedDetail.transaction.providerOrderId || '-'}</span>
                </div>
                <div className="detail-item">
                  <span className="detail-label">Provider Payment ID</span>
                  <span className="detail-value">{selectedDetail.transaction.providerPaymentId || 'Not yet paid'}</span>
                </div>
                <div className="detail-item">
                  <span className="detail-label">Mode / Verification</span>
                  <span className="detail-value">
                    {selectedDetail.transaction.isSandbox ? 'SANDBOX TEST MODE' : 'LIVE GATEWAY'} ·{' '}
                    {selectedDetail.transaction.signatureVerified ? 'Signature Verified' : 'Unverified'}
                  </span>
                </div>
              </div>
            </div>
          </div>
        )}
        {/* Sandbox Checkout Modal for Pending / Failed / Cancelled / Expired Payments */}
        {activeSandboxTx && (
          <div className="modal-backdrop" role="presentation" onClick={() => setActiveSandboxTx(null)}>
            <div className="modal-panel card" onClick={(e) => e.stopPropagation()} data-testid="payments-sandbox-modal">
              <SandboxPaymentPanel
                compact
                paymentTx={activeSandboxTx}
                parcel={activeSandboxTx.parcelId}
                onClose={() => setActiveSandboxTx(null)}
                onUpdated={({ payment }) => {
                  if (payment) {
                    setActiveSandboxTx(payment);
                    if (payment.status === 'paid') {
                      setToast({
                        type: 'success',
                        message: t('phase16.sandboxSuccessMsg', 'Payment verified in Sandbox Test Mode.'),
                      });
                    }
                  }
                  loadAll();
                }}
              />
            </div>
          </div>
        )}

        <ToastBanner toast={toast} onDismiss={() => setToast(null)} />
      </section>
    </DashboardLayout>
  );
}

export default CustomerPaymentsPage;
