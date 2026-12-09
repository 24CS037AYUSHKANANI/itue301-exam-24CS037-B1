import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../context/AuthContext';
import { assignParcelToDelivery, getAgentDispatch } from '../../services/api';
import { formatIstDateTime } from '../../utils/dateTime';
import { getAssignmentEligibility, getPaymentStatusMeta } from '../../utils/paymentMeta';
import PaymentMethodIcon from '../PaymentMethodIcon';
import ToastBanner from '../ToastBanner';

function AgentDispatchSection({ onMutated }) {
  const { token } = useAuth();
  const { t, i18n } = useTranslation();

  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [actionMsg, setActionMsg] = useState('');
  const [assignBusyId, setAssignBusyId] = useState(null);
  const [inlineErrorByParcel, setInlineErrorByParcel] = useState({});
  const [toast, setToast] = useState(null);
  const [selectedByParcel, setSelectedByParcel] = useState({});
  const [reasonByParcel, setReasonByParcel] = useState({});
  const [confirmByParcel, setConfirmByParcel] = useState({});

  const loadDispatch = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await getAgentDispatch(token);
      setData(res);
    } catch (err) {
      setError(err.message || 'Unable to load dispatch center.');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    loadDispatch();
  }, [loadDispatch]);

  async function handleDispatchAssign(parcel, isReassign = false) {
    if (assignBusyId === parcel._id) return;
    const execId = selectedByParcel[parcel._id];
    const reason = (reasonByParcel[parcel._id] || '').trim();
    if (!execId) {
      const msg = t('phase16.selectExecFirstErr', 'Please select a delivery executive first.');
      setInlineErrorByParcel((prev) => ({ ...prev, [parcel._id]: msg }));
      setError(msg);
      setToast({ type: 'error', message: msg });
      return;
    }
    if (isReassign && (reason.length < 3 || !confirmByParcel[parcel._id])) {
      const msg = t(
        'phase16.reassignReasonRequiredErr',
        'Reassignment requires a reason (min 3 chars) and explicit confirmation.'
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
      const res = await assignParcelToDelivery(parcel._id, execId, reason, token);
      const okMsg = res.message || `Assigned ${parcel.trackingId}.`;
      setActionMsg(okMsg);
      setToast({ type: 'success', message: okMsg });
      setReasonByParcel((prev) => ({ ...prev, [parcel._id]: '' }));
      setConfirmByParcel((prev) => ({ ...prev, [parcel._id]: false }));
      loadDispatch();
      if (onMutated) onMutated();
    } catch (err) {
      const errMsg = err.message || t('phase16.assignmentFailedErr', 'Assignment failed.');
      // Preserve selectedByParcel[parcel._id] on error
      setInlineErrorByParcel((prev) => ({ ...prev, [parcel._id]: errMsg }));
      setError(errMsg);
      setToast({ type: 'error', message: errMsg });
    } finally {
      setAssignBusyId(null);
    }
  }

  return (
    <div className="public-stack" data-testid="agent-dispatch-center">
      <div className="card">
        <div className="page-header-row">
          <div>
            <h2>{t('agentNav.dispatch', 'Dispatch Assignment Center')}</h2>
            <p className="subtitle">
              Unassigned queue with advisory executive recommendations and real workload visibility. Agent approval required for all assignments.
            </p>
          </div>
          <button type="button" className="btn btn-outline btn-sm" onClick={loadDispatch}>
            Refresh Dispatch
          </button>
        </div>
        {error && (
          <div className="alert alert-error" role="alert" style={{ marginTop: '0.75rem' }}>
            <span>{error}</span>
            {!data && (
              <button
                type="button"
                className="btn btn-outline btn-xs"
                style={{ marginLeft: '0.75rem' }}
                onClick={loadDispatch}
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
      </div>

      <div className="two-col-grid">
        {/* Executive Capacity Roster */}
        <div className="card">
          <h3>Approved Delivery Executives ({data?.executives?.length || 0})</h3>
          {loading ? (
            <div className="skeleton-line" />
          ) : (
            <div className="table-wrap" style={{ marginTop: '0.65rem' }}>
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Executive</th>
                    <th>Status</th>
                    <th>Service Area</th>
                    <th>Active Load</th>
                    <th>Completed</th>
                  </tr>
                </thead>
                <tbody>
                  {(data?.executives || []).map((ex) => (
                    <tr key={ex._id}>
                      <td>
                        <strong>{ex.name}</strong>
                        <div className="muted-label">{ex.phone || ex.email}</div>
                      </td>
                      <td>
                        <span className="pill-badge">{ex.availabilityStatus}</span>
                      </td>
                      <td>
                        {ex.city || '-'} {ex.operationalArea ? `· ${ex.operationalArea}` : ''}
                      </td>
                      <td>
                        <strong>{ex.activeWorkload}</strong>
                      </td>
                      <td>{ex.completedDeliveries}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Unassigned Shipments with Advisory Recommendations */}
        <div className="card">
          <h3>Unassigned Shipments Queue ({data?.unassignedQueue?.length || 0})</h3>
          {loading ? (
            <div className="skeleton-line" />
          ) : (data?.unassignedQueue || []).length === 0 ? (
            <p className="muted-label" style={{ marginTop: '0.65rem' }}>
              All active non-terminal shipments currently have assigned Delivery Executives.
            </p>
          ) : (
            <div className="public-stack" style={{ marginTop: '0.65rem' }}>
              {data.unassignedQueue.map((parcel) => {
                const topRec = data.recommendations?.[parcel._id]?.topCandidates?.[0];
                const eligibility = getAssignmentEligibility(parcel, t);
                const payMeta = getPaymentStatusMeta(parcel.paymentStatus, t);
                const itemBusy = assignBusyId === parcel._id;
                const itemErr = inlineErrorByParcel[parcel._id];
                return (
                  <div
                    key={parcel._id}
                    className="dispatch-queue-item"
                    data-testid={`dispatch-item-${parcel.trackingId}`}
                  >
                    <div className="page-header-row">
                      <div>
                        <strong>{parcel.trackingId}</strong> ({parcel.serviceType})
                        <div className="muted-label">
                          {parcel.originHubId?.city} → {parcel.destinationCity} · Status: {parcel.status}
                        </div>
                      </div>
                      <div className="action-buttons-inline">
                        <span className="pay-method-mini">
                          <PaymentMethodIcon method={parcel.paymentMethod} size={14} />
                          <span>{String(parcel.paymentMethod || 'N/A').toUpperCase()}</span>
                        </span>
                        <span className={`pay-status-badge variant-${payMeta.variant}`}>
                          <span aria-hidden="true">{payMeta.symbol}</span>
                          <span>{payMeta.label}</span>
                        </span>
                        <span className="pill-badge">Unassigned</span>
                      </div>
                    </div>

                    {eligibility.unpaidPrepaid && (
                      <div
                        className="assign-blocked-hint"
                        role="note"
                        style={{ marginTop: '0.45rem' }}
                        data-testid={`dispatch-blocked-hint-${parcel.trackingId}`}
                      >
                        {eligibility.reason}
                      </div>
                    )}

                    {topRec && eligibility.eligible && (
                      <div className="info-banner-subtle" style={{ marginTop: '0.45rem' }}>
                        <strong>Advisory Recommendation:</strong> {topRec.name} (
                        {topRec.criteria.join(' · ')})
                        <button
                          type="button"
                          className="btn btn-outline btn-xs"
                          style={{ marginLeft: '0.5rem' }}
                          disabled={itemBusy}
                          onClick={() =>
                            setSelectedByParcel((prev) => ({
                              ...prev,
                              [parcel._id]: topRec.executiveId,
                            }))
                          }
                        >
                          Use Suggested
                        </button>
                      </div>
                    )}

                    <div className="action-buttons-inline" style={{ marginTop: '0.5rem' }}>
                      <select
                        value={selectedByParcel[parcel._id] || ''}
                        disabled={itemBusy || !eligibility.eligible}
                        onChange={(e) => {
                          setSelectedByParcel((prev) => ({
                            ...prev,
                            [parcel._id]: e.target.value,
                          }));
                          setInlineErrorByParcel((prev) => ({ ...prev, [parcel._id]: '' }));
                        }}
                        data-testid={`dispatch-select-${parcel.trackingId}`}
                      >
                        <option value="">Choose Executive...</option>
                        {(data.executives || []).map((ex) => (
                          <option key={ex._id} value={ex._id}>
                            {ex.name} ({ex.availabilityStatus}, Load: {ex.activeWorkload})
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        disabled={itemBusy || !eligibility.eligible || !selectedByParcel[parcel._id]}
                        title={eligibility.reason || undefined}
                        onClick={() => handleDispatchAssign(parcel, false)}
                        data-testid={`dispatch-assign-btn-${parcel.trackingId}`}
                      >
                        {itemBusy ? t('common.pleaseWait', 'Assigning...') : 'Assign Shipment'}
                      </button>
                    </div>
                    {itemErr && (
                      <div
                        className="assign-inline-error"
                        role="alert"
                        style={{ marginTop: '0.4rem' }}
                        data-testid={`dispatch-error-${parcel.trackingId}`}
                      >
                        {itemErr}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Active Assigned Reassignment Queue */}
      <div className="card">
        <h3>Active Assigned Shipments ({data?.activeAssignedQueue?.length || 0})</h3>
        <div className="table-wrap" style={{ marginTop: '0.65rem' }}>
          <table className="data-table">
            <thead>
              <tr>
                <th>Tracking ID</th>
                <th>Status</th>
                <th>Current Executive</th>
                <th>Assigned At (IST)</th>
                <th>Controlled Reassignment</th>
              </tr>
            </thead>
            <tbody>
              {(data?.activeAssignedQueue || []).map((parcel) => (
                <tr key={parcel._id}>
                  <td>
                    <strong>{parcel.trackingId}</strong>
                    <div className="muted-label">{parcel.destinationCity}</div>
                  </td>
                  <td>{parcel.status}</td>
                  <td>
                    <strong>{parcel.assignedDeliveryId?.name}</strong>
                    <div className="muted-label">{parcel.assignedDeliveryId?.phone}</div>
                  </td>
                  <td>{parcel.assignedAt ? formatIstDateTime(parcel.assignedAt, i18n.language) : '-'}</td>
                  <td>
                    <div className="assign-inline-box">
                      <select
                        value={selectedByParcel[parcel._id] || ''}
                        onChange={(e) =>
                          setSelectedByParcel((prev) => ({
                            ...prev,
                            [parcel._id]: e.target.value,
                          }))
                        }
                      >
                        <option value="">Select new executive...</option>
                        {(data.executives || [])
                          .filter((ex) => String(ex._id) !== String(parcel.assignedDeliveryId?._id))
                          .map((ex) => (
                            <option key={ex._id} value={ex._id}>
                              {ex.name} ({ex.availabilityStatus}, Load: {ex.activeWorkload})
                            </option>
                          ))}
                      </select>
                      <input
                        type="text"
                        value={reasonByParcel[parcel._id] || ''}
                        onChange={(e) =>
                          setReasonByParcel((prev) => ({
                            ...prev,
                            [parcel._id]: e.target.value,
                          }))
                        }
                        placeholder="Mandatory reassignment reason..."
                      />
                      <label className="reassign-check-label">
                        <input
                          type="checkbox"
                          checked={Boolean(confirmByParcel[parcel._id])}
                          onChange={(e) =>
                            setConfirmByParcel((prev) => ({
                              ...prev,
                              [parcel._id]: e.target.checked,
                            }))
                          }
                        />
                        <span>Confirm revoking previous executive access</span>
                      </label>
                      <button
                        type="button"
                        className="btn btn-amber btn-xs"
                        disabled={assignBusyId === parcel._id}
                        onClick={() => handleDispatchAssign(parcel, true)}
                      >
                        {assignBusyId === parcel._id ? t('common.pleaseWait', 'Saving...') : 'Reassign'}
                      </button>
                    </div>
                    {inlineErrorByParcel[parcel._id] && (
                      <div className="assign-inline-error" role="alert" style={{ marginTop: '0.35rem' }}>
                        {inlineErrorByParcel[parcel._id]}
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <ToastBanner toast={toast} onDismiss={() => setToast(null)} />
    </div>
  );
}

export default AgentDispatchSection;
