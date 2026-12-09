import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../context/AuthContext';
import {
  assignParcelToDelivery,
  bulkAssignAgentParcels,
  fetchAgentReportBlob,
  getAgentParcels,
} from '../../services/api';
import { formatIstDateOnly, formatIstDateTime } from '../../utils/dateTime';
import { getAssignmentEligibility, getPaymentStatusMeta } from '../../utils/paymentMeta';
import PaymentMethodIcon from '../PaymentMethodIcon';
import ShipmentDetailModal from '../ShipmentDetailModal';
import ToastBanner from '../ToastBanner';

const STATUS_COLOR_MAP = {
  booked: '#1D4ED8',
  'in-transit': '#D97706',
  'out-for-delivery': '#7C3AED',
  delivered: '#16A34A',
  cancelled: '#64748B',
};

function AgentShipmentsSection({ hubs = [], executives = [], onMutated }) {
  const { token } = useAuth();
  const { t, i18n } = useTranslation();

  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('All');
  const [serviceType, setServiceType] = useState('All');
  const [originHubId, setOriginHubId] = useState('All');
  const [assignedFilter, setAssignedFilter] = useState('All');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [sort, setSort] = useState('newest');
  const [page, setPage] = useState(1);

  const [parcels, setParcels] = useState([]);
  const [pagination, setPagination] = useState({ page: 1, totalPages: 1, total: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [actionMsg, setActionMsg] = useState('');

  // Single assign/reassign
  const [assigningId, setAssigningId] = useState(null);
  const [assignBusyId, setAssignBusyId] = useState(null);
  const [inlineErrorByParcel, setInlineErrorByParcel] = useState({});
  const [toast, setToast] = useState(null);
  const [execChoice, setExecChoice] = useState('');
  const [reassignReason, setReassignReason] = useState('');
  const [reassignConfirmed, setReassignConfirmed] = useState(false);

  // Bulk assign
  const [selectedIds, setSelectedIds] = useState([]);
  const [bulkExecId, setBulkExecId] = useState('');
  const [bulkReason, setBulkReason] = useState('');
  const [bulkReport, setBulkReport] = useState(null);
  const [busyBulk, setBusyBulk] = useState(false);

  // Detail modal
  const [inspectedParcel, setInspectedParcel] = useState(null);

  const approvedExecutives = useMemo(
    () => executives.filter((e) => e.approvalStatus === 'approved'),
    [executives]
  );

  const queryParams = useMemo(() => {
    const q = { page, limit: 12, sort };
    if (search.trim()) q.search = search.trim();
    if (status !== 'All') q.status = status;
    if (serviceType !== 'All') q.serviceType = serviceType;
    if (originHubId !== 'All') q.originHubId = originHubId;
    if (assignedFilter !== 'All') q.assignedDeliveryId = assignedFilter;
    if (dateFrom) q.dateFrom = dateFrom;
    if (dateTo) q.dateTo = dateTo;
    return q;
  }, [search, status, serviceType, originHubId, assignedFilter, dateFrom, dateTo, sort, page]);

  const loadParcels = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await getAgentParcels(token, queryParams);
      setParcels(res.parcels || []);
      setPagination(res.pagination || { page: 1, totalPages: 1, total: 0 });
    } catch (err) {
      setError(err.message || 'Failed to load shipments.');
    } finally {
      setLoading(false);
    }
  }, [token, queryParams]);

  useEffect(() => {
    loadParcels();
  }, [loadParcels]);

  function clearFilters() {
    setSearch('');
    setStatus('All');
    setServiceType('All');
    setOriginHubId('All');
    setAssignedFilter('All');
    setDateFrom('');
    setDateTo('');
    setSort('newest');
    setPage(1);
  }

  function toggleSelect(id) {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  }

  function toggleSelectAllVisible() {
    const visibleIds = parcels.map((p) => p._id);
    const allSelected = visibleIds.length > 0 && visibleIds.every((id) => selectedIds.includes(id));
    if (allSelected) {
      setSelectedIds((prev) => prev.filter((id) => !visibleIds.includes(id)));
    } else {
      setSelectedIds((prev) => Array.from(new Set([...prev, ...visibleIds])));
    }
  }

  async function handleSingleAssign(parcel) {
    if (!execChoice || assignBusyId === parcel._id) return;
    const isReassign = Boolean(parcel.assignedDeliveryId);
    if (isReassign && (reassignReason.trim().length < 3 || !reassignConfirmed)) {
      const msg = t(
        'phase16.reassignReasonRequiredErr',
        'Reassignment requires a reason (min 3 chars) and confirmation.'
      );
      setInlineErrorByParcel((prev) => ({ ...prev, [parcel._id]: msg }));
      setError(msg);
      setToast({ type: 'error', message: msg });
      return;
    }
    setAssignBusyId(parcel._id);
    setInlineErrorByParcel((prev) => ({ ...prev, [parcel._id]: '' }));
    setError('');
    setActionMsg('');
    try {
      const res = await assignParcelToDelivery(parcel._id, execChoice, reassignReason.trim(), token);
      const okMsg = res.message || `Updated assignment for ${parcel.trackingId}.`;
      setAssigningId(null);
      setReassignReason('');
      setReassignConfirmed(false);
      setActionMsg(okMsg);
      setToast({ type: 'success', message: okMsg });
      loadParcels();
      if (onMutated) onMutated();
    } catch (err) {
      const errMsg = err.message || t('phase16.assignmentFailedErr', 'Assignment failed.');
      // Preserve assigningId and execChoice so the agent never loses selection context
      setInlineErrorByParcel((prev) => ({ ...prev, [parcel._id]: errMsg }));
      setError(errMsg);
      setToast({ type: 'error', message: errMsg });
    } finally {
      setAssignBusyId(null);
    }
  }

  async function handleBulkAssign() {
    if (selectedIds.length === 0 || !bulkExecId) return;
    setBusyBulk(true);
    setError('');
    setBulkReport(null);
    try {
      const res = await bulkAssignAgentParcels(selectedIds, bulkExecId, bulkReason.trim(), token);
      setBulkReport(res);
      setSelectedIds([]);
      setBulkReason('');
      loadParcels();
      if (onMutated) onMutated();
    } catch (err) {
      setError(err.message || 'Bulk assignment failed.');
    } finally {
      setBusyBulk(false);
    }
  }

  async function handleExportFiltered(format) {
    try {
      const lang = ['gu', 'hi'].includes(String(i18n.language).slice(0, 2))
        ? String(i18n.language).slice(0, 2)
        : 'en';
      const { blob, filename } = await fetchAgentReportBlob(
        'shipments',
        format,
        lang,
        queryParams,
        token
      );
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
    } catch (err) {
      setError(err.message || 'Export failed.');
    }
  }

  return (
    <div className="public-stack" data-testid="agent-shipments-section">
      <div className="card">
        <div className="page-header-row">
          <div>
            <h2>{t('agentNav.shipments', 'Shipment Management')}</h2>
            <p className="subtitle">
              Server-side search, multi-filter dispatch control, and bulk executive assignment ({pagination.total} matching).
            </p>
          </div>
          <div className="action-buttons-inline">
            <button
              type="button"
              className="btn btn-outline btn-sm"
              onClick={() => handleExportFiltered('csv')}
              data-testid="shipments-export-csv"
            >
              {t('common.exportCsv', 'Export CSV')}
            </button>
            <button
              type="button"
              className="btn btn-outline btn-sm"
              onClick={() => handleExportFiltered('pdf')}
              data-testid="shipments-export-pdf"
            >
              {t('common.exportPdf', 'Export PDF')}
            </button>
          </div>
        </div>

        <div className="info-banner-subtle" style={{ marginTop: '0.75rem' }}>
          {t(
            'agentOps.statusControlNotice',
            'Operational transitions (In Transit, Out for Delivery, Delivered) are executed solely by the assigned Delivery Executive.'
          )}
        </div>

        <div className="enterprise-filter-grid" style={{ marginTop: '0.9rem' }}>
          <input
            type="search"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Search Tracking ID, customer, city..."
            data-testid="agent-shipments-search"
          />
          <select
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              setPage(1);
            }}
            data-testid="agent-shipments-status"
          >
            <option value="All">All Statuses</option>
            {['booked', 'in-transit', 'out-for-delivery', 'delivered', 'cancelled'].map((s) => (
              <option key={s} value={s}>
                {t(`status.${s}`, { defaultValue: s })}
              </option>
            ))}
          </select>
          <select
            value={serviceType}
            onChange={(e) => {
              setServiceType(e.target.value);
              setPage(1);
            }}
          >
            <option value="All">All Services</option>
            <option value="standard">Standard</option>
            <option value="express">Express</option>
          </select>
          <select
            value={originHubId}
            onChange={(e) => {
              setOriginHubId(e.target.value);
              setPage(1);
            }}
          >
            <option value="All">All Origin Hubs</option>
            {hubs.map((h) => (
              <option key={h._id} value={h._id}>
                {h.name} ({h.city})
              </option>
            ))}
          </select>
          <select
            value={assignedFilter}
            onChange={(e) => {
              setAssignedFilter(e.target.value);
              setPage(1);
            }}
          >
            <option value="All">Any Executive</option>
            <option value="unassigned">Unassigned Only</option>
            {approvedExecutives.map((ex) => (
              <option key={ex._id} value={ex._id}>
                {ex.name}
              </option>
            ))}
          </select>
          <select value={sort} onChange={(e) => setSort(e.target.value)}>
            <option value="newest">Newest First</option>
            <option value="oldest">Oldest First</option>
            <option value="charge_desc">Charge: High → Low</option>
            <option value="charge_asc">Charge: Low → High</option>
            <option value="weight_desc">Weight: Heavy → Light</option>
          </select>
          <input
            type="date"
            value={dateFrom}
            onChange={(e) => {
              setDateFrom(e.target.value);
              setPage(1);
            }}
            aria-label="From date"
          />
          <input
            type="date"
            value={dateTo}
            onChange={(e) => {
              setDateTo(e.target.value);
              setPage(1);
            }}
            aria-label="To date"
          />
          <button type="button" className="btn btn-outline btn-sm" onClick={clearFilters}>
            {t('common.clear', 'Clear')}
          </button>
        </div>

        {/* Bulk Assignment Toolbar */}
        {selectedIds.length > 0 && (
          <div className="bulk-action-bar" data-testid="bulk-assign-toolbar">
            <strong>{selectedIds.length} shipment(s) selected</strong>
            <select
              value={bulkExecId}
              onChange={(e) => setBulkExecId(e.target.value)}
              data-testid="bulk-exec-select"
            >
              <option value="">Select approved executive...</option>
              {approvedExecutives.map((ex) => (
                <option key={ex._id} value={ex._id}>
                  {ex.name} ({ex.availabilityStatus})
                </option>
              ))}
            </select>
            <input
              type="text"
              value={bulkReason}
              onChange={(e) => setBulkReason(e.target.value)}
              placeholder="Reason (required if reassigning)"
              data-testid="bulk-reason-input"
            />
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={!bulkExecId || busyBulk}
              onClick={handleBulkAssign}
              data-testid="bulk-assign-submit"
            >
              {busyBulk ? 'Assigning...' : 'Bulk Assign Selected'}
            </button>
          </div>
        )}

        {error && (
          <div className="alert alert-error" role="alert" style={{ marginTop: '0.75rem' }}>
            <span>{error}</span>
            {parcels.length === 0 && (
              <button
                type="button"
                className="btn btn-outline btn-xs"
                style={{ marginLeft: '0.75rem' }}
                onClick={loadParcels}
              >
                {t('common.retry', 'Retry')}
              </button>
            )}
          </div>
        )}
        {actionMsg && (
          <div className="alert alert-success" role="status" style={{ marginTop: '0.75rem' }}>
            {actionMsg}
          </div>
        )}
        {bulkReport && (
          <div className="info-banner-subtle" style={{ marginTop: '0.75rem' }} data-testid="bulk-assign-result">
            <div>
              Bulk batch finished — Assigned: <strong>{bulkReport.summary.assigned}</strong>, Reassigned:{' '}
              <strong>{bulkReport.summary.reassigned}</strong>, Skipped:{' '}
              <strong>{bulkReport.summary.skipped}</strong>, Failed:{' '}
              <strong>{bulkReport.summary.failed}</strong>
            </div>
            {(bulkReport.results || []).some((r) => !['assigned', 'reassigned'].includes(r.status)) && (
              <ul className="bulk-issue-list">
                {bulkReport.results
                  .filter((r) => !['assigned', 'reassigned'].includes(r.status))
                  .slice(0, 6)
                  .map((r) => (
                    <li key={r.parcelId}>
                      <strong>{r.trackingId}:</strong> {r.message}
                    </li>
                  ))}
              </ul>
            )}
          </div>
        )}

        <div className="table-wrap" style={{ marginTop: '0.9rem' }}>
          {loading ? (
            <div className="skeleton-stack">
              <div className="skeleton-line" />
              <div className="skeleton-line" />
            </div>
          ) : (
            <table className="data-table">
              <thead>
                <tr>
                  <th>
                    <input
                      type="checkbox"
                      onChange={toggleSelectAllVisible}
                      checked={parcels.length > 0 && parcels.every((p) => selectedIds.includes(p._id))}
                      aria-label="Select all visible shipments"
                    />
                  </th>
                  <th>Tracking ID</th>
                  <th>Customer</th>
                  <th>Route</th>
                  <th>Charge &amp; Payment</th>
                  <th>Status</th>
                  <th>Assigned Executive</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {parcels.length === 0 ? (
                  <tr>
                    <td colSpan="8" className="muted-label">
                      {error
                        ? t('phase16.shipmentsUnavailableErr', 'Shipment data is temporarily unavailable. Click Retry above.')
                        : 'No shipments match the selected criteria.'}
                    </td>
                  </tr>
                ) : (
                  parcels.map((parcel) => {
                    const eligibility = getAssignmentEligibility(parcel, t);
                    const payMeta = getPaymentStatusMeta(parcel.paymentStatus, t);
                    const isReassign = Boolean(parcel.assignedDeliveryId);
                    const rowBusy = assignBusyId === parcel._id;
                    const rowError = inlineErrorByParcel[parcel._id];
                    return (
                      <tr key={parcel._id} data-testid={`agent-parcel-row-${parcel.trackingId}`}>
                        <td>
                          <input
                            type="checkbox"
                            checked={selectedIds.includes(parcel._id)}
                            onChange={() => toggleSelect(parcel._id)}
                            data-testid={`select-parcel-${parcel.trackingId}`}
                          />
                        </td>
                        <td>
                          <strong>{parcel.trackingId}</strong>
                          <div className="muted-label">{parcel.serviceType} · {parcel.weightKg}kg</div>
                          <div className="muted-label">{formatIstDateOnly(parcel.createdAt, i18n.language)}</div>
                        </td>
                        <td>
                          <div>{parcel.customerId?.name || 'Customer'}</div>
                          <div className="muted-label">{parcel.customerId?.phone || ''}</div>
                        </td>
                        <td>
                          {parcel.originHubId?.city || '-'} → {parcel.destinationCity}
                        </td>
                        <td>
                          <div><strong>₹{parcel.charge}</strong></div>
                          <div className="payment-cell-badge-row">
                            <span className="pay-method-mini">
                              <PaymentMethodIcon method={parcel.paymentMethod} size={14} />
                              <span>{String(parcel.paymentMethod || 'N/A').toUpperCase()}</span>
                            </span>
                            <span
                              className={`pay-status-badge variant-${payMeta.variant}`}
                              data-testid={`shipment-pay-badge-${parcel.trackingId}`}
                            >
                              <span aria-hidden="true">{payMeta.symbol}</span>
                              <span>{payMeta.label}</span>
                            </span>
                          </div>
                        </td>
                        <td>
                          <span
                            className="status-pill"
                            style={{ backgroundColor: STATUS_COLOR_MAP[parcel.status] || '#64748B' }}
                          >
                            {t(`status.${parcel.status}`, { defaultValue: parcel.status })}
                          </span>
                        </td>
                        <td>
                          {parcel.assignedDeliveryId ? (
                            <div>
                              <strong>{parcel.assignedDeliveryId.name}</strong>
                              <div className="muted-label">{parcel.assignedDeliveryId.availabilityStatus}</div>
                            </div>
                          ) : (
                            <span className="muted-label">Unassigned</span>
                          )}

                          {eligibility.unpaidPrepaid && (
                            <div
                              className="assign-blocked-hint"
                              role="note"
                              data-testid={`assign-blocked-hint-${parcel.trackingId}`}
                            >
                              {eligibility.reason}
                            </div>
                          )}

                          {!eligibility.terminal && assigningId === parcel._id && (
                            <div className="assign-inline-box" style={{ marginTop: '0.4rem' }}>
                              <select
                                value={execChoice}
                                disabled={rowBusy}
                                onChange={(e) => {
                                  setExecChoice(e.target.value);
                                  setInlineErrorByParcel((prev) => ({ ...prev, [parcel._id]: '' }));
                                }}
                                data-testid={`shipments-assign-select-${parcel.trackingId}`}
                              >
                                <option value="">Select Executive...</option>
                                {approvedExecutives.map((ex) => (
                                  <option key={ex._id} value={ex._id}>
                                    {ex.name} ({ex.availabilityStatus})
                                  </option>
                                ))}
                              </select>
                              {isReassign && (
                                <>
                                  <input
                                    type="text"
                                    value={reassignReason}
                                    disabled={rowBusy}
                                    onChange={(e) => setReassignReason(e.target.value)}
                                    placeholder="Reassignment reason (min 3 chars)"
                                  />
                                  <label className="reassign-check-label">
                                    <input
                                      type="checkbox"
                                      disabled={rowBusy}
                                      checked={reassignConfirmed}
                                      onChange={(e) => setReassignConfirmed(e.target.checked)}
                                    />
                                    <span>Confirm revoking previous executive access</span>
                                  </label>
                                </>
                              )}
                              <div className="table-action-row">
                                <button
                                  type="button"
                                  className="btn btn-primary btn-xs"
                                  disabled={rowBusy || !execChoice || !eligibility.eligible}
                                  onClick={() => handleSingleAssign(parcel)}
                                  data-testid={`shipments-assign-confirm-${parcel.trackingId}`}
                                >
                                  {rowBusy ? t('common.pleaseWait', 'Assigning...') : 'Confirm'}
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-outline btn-xs"
                                  disabled={rowBusy}
                                  onClick={() => {
                                    setAssigningId(null);
                                    setInlineErrorByParcel((prev) => ({ ...prev, [parcel._id]: '' }));
                                  }}
                                >
                                  Cancel
                                </button>
                              </div>
                              {rowError && (
                                <div
                                  className="assign-inline-error"
                                  role="alert"
                                  data-testid={`shipments-assign-error-${parcel.trackingId}`}
                                >
                                  {rowError}
                                </div>
                              )}
                            </div>
                          )}
                        </td>
                        <td>
                          <div className="table-action-row">
                            {!eligibility.terminal && (
                              <button
                                type="button"
                                className="btn btn-amber btn-xs"
                                disabled={!eligibility.eligible}
                                title={eligibility.reason || undefined}
                                onClick={() => {
                                  setAssigningId(parcel._id);
                                  setExecChoice(parcel.assignedDeliveryId?._id || '');
                                  setReassignReason('');
                                  setReassignConfirmed(false);
                                  setInlineErrorByParcel((prev) => ({ ...prev, [parcel._id]: '' }));
                                }}
                                data-testid={`shipments-assign-open-${parcel.trackingId}`}
                              >
                                {isReassign ? 'Reassign' : 'Assign'}
                              </button>
                            )}
                            <button
                              type="button"
                              className="btn btn-outline btn-xs"
                              onClick={() => setInspectedParcel(parcel)}
                            >
                              Inspect
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          )}
        </div>

        {pagination.totalPages > 1 && (
          <div className="pagination-row">
            <button
              type="button"
              className="btn btn-outline btn-sm"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >
              Prev
            </button>
            <span>
              Page {pagination.page} / {pagination.totalPages} ({pagination.total})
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

      {inspectedParcel && (
        <ShipmentDetailModal
          parcel={inspectedParcel}
          onClose={() => setInspectedParcel(null)}
        />
      )}
      <ToastBanner toast={toast} onDismiss={() => setToast(null)} />
    </div>
  );
}

export default AgentShipmentsSection;
