import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import AgentCharts from '../components/AgentCharts';
import AgentDispatchSection from '../components/agent/AgentDispatchSection';
import AgentShipmentsSection from '../components/agent/AgentShipmentsSection';
import { AgentCustomersSection, AgentHubsSection } from '../components/agent/AgentCustomersHubsSection';
import {
  AgentAnalyticsSection,
  AgentAuditLogsSection,
  AgentEarningsMonitorSection,
  AgentExceptionsSection,
  AgentReportsSection,
} from '../components/agent/AgentExceptionsAnalyticsSection';
import PaymentMethodIcon from '../components/PaymentMethodIcon';
import ShipmentDetailModal from '../components/ShipmentDetailModal';
import ToastBanner from '../components/ToastBanner';
import { useAuth } from '../context/AuthContext';
import {
  assignParcelToDelivery,
  getAgentOverview,
  getAllParcels,
  getDeliveryExecutivesForAgent,
  getHubs,
  reviewDeliveryExecutive,
  toggleHubOperational,
} from '../services/api';
import { formatIstDateOnly, formatIstDateTime } from '../utils/dateTime';
import { getAssignmentEligibility, getPaymentStatusMeta } from '../utils/paymentMeta';

const STATUS_COLOR_MAP = {
  booked: '#1D4ED8',
  'in-transit': '#D97706',
  'out-for-delivery': '#7C3AED',
  delivered: '#16A34A',
  cancelled: '#64748B',
};

function AgentPanel({ activeSection = 'overview' }) {
  const { token, logout } = useAuth();
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();

  const [overview, setOverview] = useState(null);
  const [parcels, setParcels] = useState([]);
  const [hubs, setHubs] = useState([]);
  const [executives, setExecutives] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [actionMessage, setActionMessage] = useState('');

  // Parcel filters & assignment state
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('All');
  const [serviceFilter, setServiceFilter] = useState('All');
  const [assigningParcelId, setAssigningParcelId] = useState(null);
  const [assignBusyParcelId, setAssignBusyParcelId] = useState(null);
  const [inlineAssignErrorByParcel, setInlineAssignErrorByParcel] = useState({});
  const [toast, setToast] = useState(null);
  const [selectedExecByParcel, setSelectedExecByParcel] = useState({});
  const [reassignReasonByParcel, setReassignReasonByParcel] = useState({});
  const [reassignConfirmedByParcel, setReassignConfirmedByParcel] = useState({});

  // Delivery Executive management state
  const [execSearch, setExecSearch] = useState('');
  const [execApprovalFilter, setExecApprovalFilter] = useState('All');
  const [reviewActionTarget, setReviewActionTarget] = useState(null); // { id, action, name }
  const [reviewReason, setReviewReason] = useState('');

  // Directory, hub confirmation & inspection modal
  const [directoryTab, setDirectoryTab] = useState('customers');
  const [confirmHubId, setConfirmHubId] = useState(null);
  const [inspectedParcel, setInspectedParcel] = useState(null);

  async function refreshOperations() {
    try {
      const [ov, execRes] = await Promise.all([
        getAgentOverview(token),
        getDeliveryExecutivesForAgent(token),
      ]);
      setOverview(ov);
      setExecutives(execRes.executives || []);
    } catch {
      // Keep existing state if secondary refresh fails
    }
  }

  useEffect(() => {
    let ignore = false;

    async function loadAgentData() {
      setLoading(true);
      setError('');
      try {
        const [overviewRes, parcelRes, hubRes, execRes] = await Promise.all([
          getAgentOverview(token),
          getAllParcels(token),
          getHubs(),
          getDeliveryExecutivesForAgent(token),
        ]);

        if (!ignore) {
          setOverview(overviewRes);
          setParcels(parcelRes.parcels || []);
          setHubs(hubRes.hubs || []);
          setExecutives(execRes.executives || []);
        }
      } catch (err) {
        if (err.status === 401) {
          logout();
          navigate('/agent/login', { replace: true });
          return;
        }
        if (!ignore) {
          setError(err.message || 'Unable to load agent operations data.');
        }
      } finally {
        if (!ignore) {
          setLoading(false);
        }
      }
    }

    loadAgentData();
    return () => {
      ignore = true;
    };
  }, [token, logout, navigate]);

  useEffect(() => {
    if (activeSection === 'executives') {
      const el = document.getElementById('delivery-team');
      if (el) el.scrollIntoView({ behavior: 'smooth' });
    }
  }, [activeSection]);

  async function handleAssignParcel(parcel) {
    const parcelId = parcel._id;
    if (assignBusyParcelId === parcelId) return;
    const execId = selectedExecByParcel[parcelId];
    if (!execId) {
      const msg = t('phase16.selectExecFirstErr', 'Please select an approved delivery executive first.');
      setInlineAssignErrorByParcel((prev) => ({ ...prev, [parcelId]: msg }));
      setError(msg);
      setToast({ type: 'error', message: msg });
      return;
    }
    const isReassignment = Boolean(parcel.assignedDeliveryId);
    const reasonText = (reassignReasonByParcel[parcelId] || '').trim();
    if (isReassignment) {
      if (reasonText.length < 3) {
        const msg = t('agentOps.reassignReasonLabel', 'Reassignment reason (minimum 3 characters) is required.');
        setInlineAssignErrorByParcel((prev) => ({ ...prev, [parcelId]: msg }));
        setError(msg);
        setToast({ type: 'error', message: msg });
        return;
      }
      if (!reassignConfirmedByParcel[parcelId]) {
        const msg = t('agentOps.reassignConfirmCheck', 'Please confirm revoking the previous executive access before reassigning.');
        setInlineAssignErrorByParcel((prev) => ({ ...prev, [parcelId]: msg }));
        setError(msg);
        setToast({ type: 'error', message: msg });
        return;
      }
    }
    setAssignBusyParcelId(parcelId);
    setInlineAssignErrorByParcel((prev) => ({ ...prev, [parcelId]: '' }));
    setError('');
    setActionMessage('');
    try {
      const res = await assignParcelToDelivery(parcelId, execId, reasonText, token);
      const updated = res.parcel;
      const okMsg = res.message || `Assigned ${updated.trackingId}.`;
      setParcels((prev) => prev.map((p) => (p._id === updated._id ? updated : p)));
      setAssigningParcelId(null);
      setReassignReasonByParcel((prev) => ({ ...prev, [parcelId]: '' }));
      setReassignConfirmedByParcel((prev) => ({ ...prev, [parcelId]: false }));
      setActionMessage(okMsg);
      setToast({ type: 'success', message: okMsg });
      refreshOperations();
    } catch (err) {
      if (err.status === 401) {
        logout();
        navigate('/agent/login', { replace: true });
        return;
      }
      const errMsg = err.message || 'Failed to assign delivery executive.';
      // Keep assigningParcelId and selectedExecByParcel[parcelId] intact on recoverable error
      setInlineAssignErrorByParcel((prev) => ({ ...prev, [parcelId]: errMsg }));
      setError(errMsg);
      setToast({ type: 'error', message: errMsg });
    } finally {
      setAssignBusyParcelId(null);
    }
  }

  async function handleReviewExecutive(execId, action, reasonText = '') {
    setError('');
    setActionMessage('');
    try {
      const res = await reviewDeliveryExecutive(execId, action, reasonText, token);
      const updatedExec = res.executive;
      setExecutives((prev) =>
        prev.map((ex) => (ex._id === updatedExec._id ? updatedExec : ex))
      );
      setReviewActionTarget(null);
      setReviewReason('');
      setActionMessage(res.message || `Executive status updated to ${updatedExec.approvalStatus}.`);
      refreshOperations();
    } catch (err) {
      setError(err.message || 'Failed to update delivery executive approval.');
    }
  }

  async function handleToggleHub(hubId) {
    setError('');
    setActionMessage('');
    try {
      const data = await toggleHubOperational(hubId, token);
      const updatedHub = data.hub;
      setHubs((prev) => prev.map((h) => (h._id === updatedHub._id ? updatedHub : h)));
      setConfirmHubId(null);
      setActionMessage(
        `${updatedHub.name} is now ${updatedHub.isOperational ? 'Operational' : 'Offline'}.`
      );
      refreshOperations();
    } catch (err) {
      if (err.status === 401) {
        logout();
        navigate('/agent/login', { replace: true });
        return;
      }
      setError(err.message || 'Failed to toggle hub status.');
    }
  }

  function jumpToParcelFilter(targetStatus) {
    setStatusFilter(targetStatus);
    setServiceFilter('All');
    setSearchQuery('');
    const el = document.getElementById('parcels');
    if (el) el.scrollIntoView({ behavior: 'smooth' });
  }

  function jumpToSection(sectionId) {
    const el = document.getElementById(sectionId);
    if (el) el.scrollIntoView({ behavior: 'smooth' });
  }

  const approvedExecutives = executives.filter((e) => e.approvalStatus === 'approved');

  const filteredParcels = parcels.filter((p) => {
    if (statusFilter !== 'All' && p.status !== statusFilter) return false;
    if (serviceFilter !== 'All' && p.serviceType !== serviceFilter) return false;
    if (searchQuery.trim()) {
      const q = searchQuery.trim().toLowerCase();
      const matchTracking = (p.trackingId || '').toLowerCase().includes(q);
      const matchCust = (p.customerId?.name || '').toLowerCase().includes(q);
      const matchExec = (p.assignedDeliveryId?.name || '').toLowerCase().includes(q);
      if (!matchTracking && !matchCust && !matchExec) return false;
    }
    return true;
  });

  const filteredExecutives = executives.filter((ex) => {
    if (execApprovalFilter !== 'All' && ex.approvalStatus !== execApprovalFilter) return false;
    if (execSearch.trim()) {
      const q = execSearch.trim().toLowerCase();
      return (
        (ex.name || '').toLowerCase().includes(q) ||
        (ex.email || '').toLowerCase().includes(q) ||
        (ex.deliveryProfile?.city || '').toLowerCase().includes(q) ||
        (ex.deliveryProfile?.operationalArea || '').toLowerCase().includes(q)
      );
    }
    return true;
  });

  const stats = overview?.stats || {};
  const kpiItems = [
    { label: t('dashboard.totalParcels'), value: stats.totalParcels ?? 0, tone: 'primary' },
    { label: "Today's Bookings", value: stats.todayBookings ?? 0, tone: 'blue' },
    { label: 'Pending Assignments', value: stats.pendingAssignments ?? 0, tone: 'orange' },
    { label: t('dashboard.inTransit'), value: stats.inTransit ?? 0, tone: 'orange' },
    { label: t('dashboard.outForDelivery'), value: stats.outForDelivery ?? 0, tone: 'purple' },
    { label: t('dashboard.delivered'), value: stats.delivered ?? 0, tone: 'green' },
    { label: t('dashboard.cancelled'), value: stats.cancelled ?? 0, tone: 'grey' },
    { label: 'Overdue Shipments', value: stats.overdueShipments ?? 0, tone: 'grey' },
    { label: 'Available Executives', value: stats.availableDeliveryExecutives ?? 0, tone: 'green' },
    { label: 'Pending Approvals', value: stats.pendingDeliveryApprovals ?? 0, tone: 'orange' },
    { label: t('agentPanel.kpiOpHubs'), value: `${stats.operationalHubs ?? 0} / ${stats.nonOperationalHubs ?? 0} Off`, tone: 'primary' },
    { label: t('agentOps.attemptsCol'), value: stats.totalFailedAttempts ?? 0, tone: 'grey' },
  ];

  const moduleTabs = [
    { key: 'overview', to: '/agent/dashboard', label: t('agentNav.overview', 'Overview') },
    { key: 'shipments', to: '/agent/shipments', label: t('agentNav.shipments', 'Shipments') },
    { key: 'dispatch', to: '/agent/dispatch', label: t('agentNav.dispatch', 'Dispatch Center') },
    { key: 'executives', to: '/agent/executives', label: t('agentNav.executives', 'Delivery Team') },
    { key: 'customers', to: '/agent/customers', label: t('agentNav.customers', 'Customers') },
    { key: 'hubs', to: '/agent/hubs', label: t('agentNav.hubs', 'Hubs') },
    { key: 'exceptions', to: '/agent/exceptions', label: t('agentNav.exceptions', 'Exceptions') },
    { key: 'analytics', to: '/agent/analytics', label: t('agentNav.analytics', 'Analytics') },
    { key: 'earnings', to: '/agent/earnings', label: t('agentNav.earnings', 'Earnings Monitor') },
    { key: 'finance', to: '/agent/finance', label: t('phase13.agentFinanceNav', 'Finance Control Center') },
    { key: 'reports', to: '/agent/reports', label: t('agentNav.reports', 'Reports') },
    { key: 'audit-logs', to: '/agent/audit-logs', label: t('agentNav.auditLogs', 'Audit Logs') },
  ];

  const directoryRows =
    directoryTab === 'customers'
      ? overview?.directory?.customers || []
      : overview?.directory?.deliveryPersonnel || [];

  return (
    <section className="page-container">
      <div className="agent-module-tabs" role="navigation" aria-label="Operations modules" data-testid="agent-module-tabs">
        {moduleTabs.map((tab) => (
          <Link
            key={tab.key}
            to={tab.to}
            className={`chip-btn${activeSection === tab.key ? ' active' : ''}`}
            data-testid={`agent-tab-${tab.key}`}
          >
            {tab.label}
          </Link>
        ))}
      </div>

      {activeSection === 'shipments' ? (
        <AgentShipmentsSection
          hubs={hubs}
          executives={executives}
          onMutated={refreshOperations}
        />
      ) : activeSection === 'dispatch' ? (
        <AgentDispatchSection onMutated={refreshOperations} />
      ) : activeSection === 'customers' ? (
        <AgentCustomersSection />
      ) : activeSection === 'hubs' ? (
        <AgentHubsSection onMutated={refreshOperations} />
      ) : activeSection === 'exceptions' ? (
        <AgentExceptionsSection onMutated={refreshOperations} />
      ) : activeSection === 'analytics' ? (
        <AgentAnalyticsSection />
      ) : activeSection === 'earnings' ? (
        <AgentEarningsMonitorSection />
      ) : activeSection === 'reports' ? (
        <AgentReportsSection />
      ) : activeSection === 'audit-logs' ? (
        <AgentAuditLogsSection />
      ) : (
        <>
          <div className="page-header-row">
            <div className="page-header">
              <h2>{t('agentPanel.title')}</h2>
              <p className="subtitle">{t('agentPanel.subtitle')}</p>
            </div>
            <div className="action-buttons-inline">
              <span className="pill-badge">MongoDB Aggregated (Manual / Periodic Refresh)</span>
              <button
                type="button"
                className="btn btn-outline btn-sm"
                onClick={refreshOperations}
                data-testid="agent-refresh-btn"
              >
                Refresh Data
              </button>
            </div>
          </div>

      {error && <div className="alert alert-error">{error}</div>}
      {actionMessage && <div className="alert alert-success">{actionMessage}</div>}
      {loading && (
        <div className="kpi-grid kpi-grid-4">
          <div className="card skeleton-card" />
          <div className="card skeleton-card" />
          <div className="card skeleton-card" />
          <div className="card skeleton-card" />
        </div>
      )}

      {!loading && (() => {
        const opsAlertItems = [];
        if ((stats.pendingDeliveryApprovals || 0) > 0) {
          opsAlertItems.push(
            <div key="approvals" className="ops-alert-item">
              <strong>{stats.pendingDeliveryApprovals}</strong>{' '}
              {t('agentOps.pendingApprovalsBanner')}
              <button
                type="button"
                className="btn btn-amber btn-xs"
                onClick={() => {
                  setExecApprovalFilter('pending');
                  jumpToSection('delivery-team');
                }}
              >
                {t('agentOps.tabDeliveryTeam')}
              </button>
            </div>
          );
        }
        if ((stats.booked || 0) > 0) {
          opsAlertItems.push(
            <div key="booked" className="ops-alert-item">
              <strong>{stats.booked}</strong> {t('dashboard.booked')}
              <button
                type="button"
                className="btn btn-outline btn-xs"
                onClick={() => jumpToParcelFilter('booked')}
              >
                {t('agentPanel.qaBooked')}
              </button>
            </div>
          );
        }
        if ((stats.nonOperationalHubs || 0) > 0) {
          opsAlertItems.push(
            <div key="hubs" className="ops-alert-item">
              <strong>{stats.nonOperationalHubs}</strong> {t('agentPanel.kpiOffHubs')}
              <button
                type="button"
                className="btn btn-outline btn-xs"
                onClick={() => jumpToSection('hubs')}
              >
                {t('agentPanel.qaHubs')}
              </button>
            </div>
          );
        }
        if ((stats.overdueShipments || 0) > 0) {
          opsAlertItems.push(
            <div key="overdue" className="ops-alert-item">
              <strong>{stats.overdueShipments}</strong> {t('agentPanel.kpiOverdue', 'Overdue Shipments')}
              <Link to="/agent/exceptions" className="btn btn-outline btn-xs">
                {t('agentNav.exceptions', 'Exceptions Center')}
              </Link>
            </div>
          );
        }

        return (
        <>
          {/* Render operational notices container ONLY when at least one real actionable notice exists */}
          {opsAlertItems.length > 0 && (
            <div className="ops-alert-strip card" role="region" aria-label="Operational notices" data-testid="agent-ops-alert-strip">
              {opsAlertItems}
            </div>
          )}

          {/* A. Operations Overview (12 Real KPIs in balanced 4x3 grid) */}
          <div className="kpi-grid kpi-grid-4" data-testid="agent-kpis">
            {kpiItems.map((item, idx) => (
              <div key={idx} className={`card kpi-card kpi-${item.tone}`}>
                <span className="kpi-label">{item.label}</span>
                <strong className="kpi-value">{item.value}</strong>
              </div>
            ))}
          </div>

          {/* Quick Jump Bar */}
          <div className="card">
            <h3>{t('agentPanel.quickActions')}</h3>
            <div className="hero-actions" style={{ marginTop: '0.75rem' }}>
              <button
                type="button"
                className="btn btn-outline btn-sm"
                onClick={() => jumpToSection('delivery-team')}
              >
                {t('agentOps.tabDeliveryTeam')} ({executives.length})
              </button>
              <button
                type="button"
                className="btn btn-outline btn-sm"
                onClick={() => jumpToParcelFilter('booked')}
              >
                {t('agentPanel.qaBooked')}
              </button>
              <button
                type="button"
                className="btn btn-outline btn-sm"
                onClick={() => jumpToParcelFilter('in-transit')}
              >
                {t('agentPanel.qaInTransit')}
              </button>
              <button
                type="button"
                className="btn btn-outline btn-sm"
                onClick={() => jumpToParcelFilter('out-for-delivery')}
              >
                {t('agentPanel.qaPending')}
              </button>
              <button
                type="button"
                className="btn btn-outline btn-sm"
                onClick={() => jumpToSection('hubs')}
              >
                {t('agentPanel.qaHubs')}
              </button>
            </div>
          </div>

          {/* B. Dashboard Charts */}
          <div className="section-block">
            <h3>{t('agentPanel.chartsTitle')}</h3>
            <AgentCharts charts={overview?.charts} />
          </div>

          {/* C. Delivery Executive Approvals & Team Management */}
          <div className="card" id="delivery-team" data-testid="agent-delivery-team">
            <div className="page-header-row">
              <div>
                <h3>{t('agentOps.tabDeliveryTeam')}</h3>
                <p className="subtitle">
                  Approve pending applications, inspect vehicle/area profiles, or suspend/reactivate accounts.
                </p>
              </div>
              <div className="filter-bar">
                <input
                  type="search"
                  className="compact-search-input"
                  placeholder="Name, email, city, area..."
                  value={execSearch}
                  onChange={(e) => setExecSearch(e.target.value)}
                />
                <select
                  value={execApprovalFilter}
                  onChange={(e) => setExecApprovalFilter(e.target.value)}
                  data-testid="exec-approval-filter"
                >
                  <option value="All">{t('common.all')}</option>
                  <option value="pending">pending</option>
                  <option value="approved">approved</option>
                  <option value="rejected">rejected</option>
                  <option value="suspended">suspended</option>
                </select>
              </div>
            </div>

            {reviewActionTarget && (
              <div className="estimate-box" style={{ marginTop: '0.85rem' }} data-testid="review-reason-box">
                <strong>
                  {reviewActionTarget.action.toUpperCase()} — {reviewActionTarget.name}
                </strong>
                <div className="filter-toolbar" style={{ marginTop: '0.45rem' }}>
                  <input
                    type="text"
                    value={reviewReason}
                    onChange={(e) => setReviewReason(e.target.value)}
                    placeholder={t('agentOps.reasonPrompt')}
                    className="compact-search-input"
                    data-testid="review-reason-input"
                  />
                  <button
                    type="button"
                    className="btn btn-danger btn-sm"
                    onClick={() =>
                      handleReviewExecutive(
                        reviewActionTarget.id,
                        reviewActionTarget.action,
                        reviewReason
                      )
                    }
                    data-testid="confirm-review-reason-btn"
                  >
                    Confirm
                  </button>
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    onClick={() => {
                      setReviewActionTarget(null);
                      setReviewReason('');
                    }}
                  >
                    {t('common.cancel')}
                  </button>
                </div>
              </div>
            )}

            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>{t('common.fullName')}</th>
                    <th>{t('common.email')}</th>
                    <th>{t('agentOps.vehicleCol')}</th>
                    <th>{t('agentOps.approvalCol')}</th>
                    <th>{t('agentOps.availabilityCol')}</th>
                    <th>{t('agentPanel.colAction')}</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredExecutives.length === 0 ? (
                    <tr>
                      <td colSpan="6" className="muted-label">
                        No matching delivery executives found.
                      </td>
                    </tr>
                  ) : (
                    filteredExecutives.map((ex) => (
                      <tr key={ex._id} data-testid={`exec-row-${ex.email}`}>
                        <td>
                          <strong>{ex.name}</strong>
                          <div className="muted-label">{ex.phone || '-'}</div>
                          {ex.metrics && (
                            <div className="muted-label">
                              Load: {ex.metrics.activeWorkload} · Done: {ex.metrics.completedDeliveries} · Attempts: {ex.metrics.failedAttempts}
                            </div>
                          )}
                        </td>
                        <td>{ex.email}</td>
                        <td>
                          <div>
                            {ex.deliveryProfile?.vehicleType || '-'}{' '}
                            {ex.deliveryProfile?.vehicleNumber
                              ? `(${ex.deliveryProfile.vehicleNumber})`
                              : ''}
                          </div>
                          <div className="muted-label">
                            {ex.deliveryProfile?.city || '-'}{' '}
                            {ex.deliveryProfile?.operationalArea
                              ? `· ${ex.deliveryProfile.operationalArea}`
                              : ''}
                          </div>
                        </td>
                        <td>
                          <span
                            className={`hub-badge ${
                              ex.approvalStatus === 'approved' ? 'op' : 'off'
                            }`}
                          >
                            {ex.approvalStatus}
                          </span>
                          {(ex.deliveryProfile?.rejectionReason ||
                            ex.deliveryProfile?.suspensionReason) && (
                            <div className="muted-label">
                              {ex.deliveryProfile.rejectionReason ||
                                ex.deliveryProfile.suspensionReason}
                            </div>
                          )}
                        </td>
                        <td>
                          <span
                            className={`hub-badge ${
                              ex.availabilityStatus === 'available' ? 'op' : 'off'
                            }`}
                          >
                            {ex.availabilityStatus}
                          </span>
                        </td>
                        <td>
                          <div className="table-action-row">
                            {ex.approvalStatus === 'pending' && (
                              <>
                                <button
                                  type="button"
                                  className="btn btn-primary btn-xs"
                                  onClick={() => handleReviewExecutive(ex._id, 'approve', 'Approved by regional agent')}
                                  data-testid={`approve-exec-${ex.email}`}
                                >
                                  {t('agentOps.approveBtn')}
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-danger btn-xs"
                                  onClick={() => {
                                    setReviewActionTarget({
                                      id: ex._id,
                                      action: 'reject',
                                      name: ex.name,
                                    });
                                    setReviewReason('');
                                  }}
                                  data-testid={`reject-exec-${ex.email}`}
                                >
                                  {t('agentOps.rejectBtn')}
                                </button>
                              </>
                            )}
                            {ex.approvalStatus === 'approved' && (
                              <button
                                type="button"
                                className="btn btn-danger btn-xs"
                                onClick={() => {
                                  setReviewActionTarget({
                                    id: ex._id,
                                    action: 'suspend',
                                    name: ex.name,
                                  });
                                  setReviewReason('');
                                }}
                                data-testid={`suspend-exec-${ex.email}`}
                              >
                                {t('agentOps.suspendBtn')}
                              </button>
                            )}
                            {(ex.approvalStatus === 'suspended' ||
                              ex.approvalStatus === 'rejected') && (
                              <button
                                type="button"
                                className="btn btn-outline btn-xs"
                                onClick={() =>
                                  handleReviewExecutive(ex._id, 'reactivate', 'Reactivated by agent')
                                }
                                data-testid={`reactivate-exec-${ex.email}`}
                              >
                                {t('agentOps.reactivateBtn')}
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Read-Only Delivery Performance & Earnings Summary */}
          <div className="card" id="delivery-earnings-summary" data-testid="agent-earnings-summary">
            <div className="page-header-row">
              <div>
                <h3>{t('agentOps.earningsMonitorTitle', 'Delivery Performance & Earnings Summary')}</h3>
                <p className="subtitle">
                  {t(
                    'agentOps.earningsMonitorSubtitle',
                    'Read-only overview of completed deliveries, commission earnings, and active workload.'
                  )}
                </p>
              </div>
            </div>
            <div className="table-wrap" style={{ marginTop: '0.75rem' }}>
              <table className="data-table">
                <thead>
                  <tr>
                    <th>{t('common.fullName')}</th>
                    <th>{t('agentOps.availabilityCol')}</th>
                    <th>{t('agentOps.completedDeliveriesCol', 'Completed')}</th>
                    <th>{t('agentOps.recordedEarningsCol', 'Recorded Earnings')}</th>
                    <th>{t('agentOps.activeLoadCol', 'Active Load')}</th>
                    <th>{t('agentOps.failedAttemptsCol', 'Failed Attempts')}</th>
                  </tr>
                </thead>
                <tbody>
                  {(overview?.deliveryPerformance || []).length === 0 ? (
                    <tr>
                      <td colSpan="6" className="muted-label">
                        No approved delivery executives recorded yet.
                      </td>
                    </tr>
                  ) : (
                    (overview?.deliveryPerformance || []).map((row) => (
                      <tr key={row.executiveId}>
                        <td>
                          <strong>{row.name}</strong>
                          <div className="muted-label">{row.email}</div>
                        </td>
                        <td>
                          <span className="pill-badge">{row.availabilityStatus}</span>
                        </td>
                        <td>{row.completedDeliveries}</td>
                        <td>
                          <strong>₹{Number(row.recordedTotalEarningsRupees || 0).toFixed(2)}</strong>
                        </td>
                        <td>{row.activeAssignments}</td>
                        <td>{row.failedAttempts}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* D. Parcel Management, Lifecycle Audit & Delivery Assignment */}
          <div className="card" id="parcels">
            <div className="info-banner-subtle" style={{ marginBottom: '0.85rem' }}>
              {t(
                'agentOps.statusControlNotice',
                'Operational transitions (In Transit, Out for Delivery, Delivered) are executed solely by the assigned Delivery Executive.'
              )}
            </div>
            <div className="page-header-row">
              <h3>{t('agentPanel.parcelUpdates')}</h3>
              <div className="filter-bar">
                <input
                  type="search"
                  className="search-input"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={t('agentPanel.searchPlaceholder')}
                  aria-label={t('agentPanel.searchPlaceholder')}
                />
                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  aria-label={t('agentPanel.filterStatus')}
                >
                  <option value="All">{t('agentPanel.filterStatus')}</option>
                  {['booked', 'in-transit', 'out-for-delivery', 'delivered', 'cancelled'].map(
                    (st) => (
                      <option key={st} value={st}>
                        {t(`status.${st}`, { defaultValue: st })}
                      </option>
                    )
                  )}
                </select>
                <select
                  value={serviceFilter}
                  onChange={(e) => setServiceFilter(e.target.value)}
                  aria-label={t('agentPanel.filterService')}
                >
                  <option value="All">{t('agentPanel.filterService')}</option>
                  <option value="standard">standard</option>
                  <option value="express">express</option>
                </select>
              </div>
            </div>

            {filteredParcels.length === 0 ? (
              <p className="subtitle" style={{ marginTop: '0.75rem' }}>
                {t('agentPanel.noParcels')}
              </p>
            ) : (
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>{t('agentPanel.colTracking')}</th>
                      <th>{t('agentPanel.colCustomer')}</th>
                      <th>{t('agentPanel.colDestination')}</th>
                      <th>{t('agentPanel.colDate')}</th>
                      <th>{t('agentPanel.colStatus')}</th>
                      <th>{t('agentOps.assignedToLabel')}</th>
                      <th>{t('agentPanel.colAction')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredParcels.map((parcel) => {
                      const badgeColor = STATUS_COLOR_MAP[parcel.status] || '#64748B';
                      const eligibility = getAssignmentEligibility(parcel, t);
                      const payMeta = getPaymentStatusMeta(parcel.paymentStatus, t);
                      const attemptCount = parcel.deliveryAttempts?.length || 0;
                      const isReassignment = Boolean(parcel.assignedDeliveryId);
                      const selectedExecId = selectedExecByParcel[parcel._id] || '';
                      const reasonText = (reassignReasonByParcel[parcel._id] || '').trim();
                      const confirmChecked = Boolean(reassignConfirmedByParcel[parcel._id]);
                      const rowBusy = assignBusyParcelId === parcel._id;
                      const rowError = inlineAssignErrorByParcel[parcel._id];
                      const sameExecutiveSelected =
                        Boolean(parcel.assignedDeliveryId?._id) &&
                        String(selectedExecId) === String(parcel.assignedDeliveryId._id);
                      const confirmDisabled =
                        rowBusy ||
                        !eligibility.eligible ||
                        !selectedExecId ||
                        sameExecutiveSelected ||
                        (isReassignment && (reasonText.length < 3 || !confirmChecked));

                      return (
                        <tr key={parcel._id}>
                          <td>
                            <strong>{parcel.trackingId}</strong>
                            <div className="muted-label">
                              {parcel.serviceType} · {parcel.originHubId?.name || '-'}
                            </div>
                          </td>
                          <td>{parcel.customerId?.name || 'Customer'}</td>
                          <td>{parcel.destinationCity}</td>
                          <td>
                            {parcel.createdAt
                              ? formatIstDateOnly(parcel.createdAt, i18n.language)
                              : '-'}
                          </td>
                          <td>
                            <span className="status-pill" style={{ backgroundColor: badgeColor }}>
                              {t(`status.${parcel.status}`, { defaultValue: parcel.status })}
                            </span>
                            <div className="payment-cell-badge-row" style={{ marginTop: '0.3rem' }}>
                              <span className="pay-method-mini">
                                <PaymentMethodIcon method={parcel.paymentMethod} size={13} />
                                <span>{String(parcel.paymentMethod || 'N/A').toUpperCase()}</span>
                              </span>
                              <span className={`pay-status-badge variant-${payMeta.variant}`}>
                                <span aria-hidden="true">{payMeta.symbol}</span>
                                <span>{payMeta.label}</span>
                              </span>
                            </div>
                            {attemptCount > 0 && (
                              <div className="muted-label">{attemptCount} attempt(s)</div>
                            )}
                          </td>
                          <td>
                            {parcel.assignedDeliveryId ? (
                              <div>
                                <strong>{parcel.assignedDeliveryId.name}</strong>
                                <div className="muted-label">
                                  {parcel.assignedDeliveryId.availabilityStatus || ''}
                                </div>
                              </div>
                            ) : (
                              <span className="muted-label">{t('agentOps.unassignedLabel')}</span>
                            )}

                            {eligibility.unpaidPrepaid && (
                              <div className="assign-blocked-hint" role="note">
                                {eligibility.reason}
                              </div>
                            )}

                            {!eligibility.terminal && assigningParcelId === parcel._id && (
                              <div className="assign-inline-box" style={{ marginTop: '0.45rem' }}>
                                {isReassignment && (
                                  <div className="reassign-warning-box">
                                    <strong>
                                      {t('agentOps.reassignWarningTitle', 'Active Delivery Executive Reassignment')}
                                    </strong>
                                    <p className="muted-label">
                                      {t(
                                        'agentOps.reassignWarningDesc',
                                        'Reassigning immediately removes operational access from the previous executive and logs the reason.'
                                      )}
                                    </p>
                                  </div>
                                )}
                                <select
                                  value={selectedExecId}
                                  disabled={rowBusy}
                                  onChange={(e) => {
                                    setSelectedExecByParcel((prev) => ({
                                      ...prev,
                                      [parcel._id]: e.target.value,
                                    }));
                                    setInlineAssignErrorByParcel((prev) => ({
                                      ...prev,
                                      [parcel._id]: '',
                                    }));
                                  }}
                                  data-testid={`assign-select-${parcel.trackingId}`}
                                >
                                  <option value="">{t('agentOps.selectExecLabel')}</option>
                                  {approvedExecutives.map((ex) => (
                                    <option key={ex._id} value={ex._id}>
                                      {ex.name} ({ex.availabilityStatus})
                                    </option>
                                  ))}
                                </select>
                                {isReassignment && (
                                  <>
                                    <input
                                      type="text"
                                      value={reassignReasonByParcel[parcel._id] || ''}
                                      disabled={rowBusy}
                                      onChange={(e) =>
                                        setReassignReasonByParcel((prev) => ({
                                          ...prev,
                                          [parcel._id]: e.target.value,
                                        }))
                                      }
                                      placeholder={t(
                                        'agentOps.reassignReasonPlaceholder',
                                        'e.g., Executive unavailable / route optimization'
                                      )}
                                      data-testid={`reassign-reason-${parcel.trackingId}`}
                                    />
                                    <label className="reassign-check-label">
                                      <input
                                        type="checkbox"
                                        disabled={rowBusy}
                                        checked={confirmChecked}
                                        onChange={(e) =>
                                          setReassignConfirmedByParcel((prev) => ({
                                            ...prev,
                                            [parcel._id]: e.target.checked,
                                          }))
                                        }
                                        data-testid={`reassign-confirm-check-${parcel.trackingId}`}
                                      />
                                      <span>
                                        {t(
                                          'agentOps.reassignConfirmCheck',
                                          'I confirm transferring this parcel and revoking previous executive access'
                                        )}
                                      </span>
                                    </label>
                                  </>
                                )}
                                <div className="table-action-row">
                                  <button
                                    type="button"
                                    className="btn btn-primary btn-xs"
                                    disabled={confirmDisabled}
                                    onClick={() => handleAssignParcel(parcel)}
                                    data-testid={`assign-confirm-${parcel.trackingId}`}
                                  >
                                    {rowBusy ? t('common.pleaseWait', 'Assigning...') : 'Confirm'}
                                  </button>
                                  <button
                                    type="button"
                                    className="btn btn-outline btn-xs"
                                    disabled={rowBusy}
                                    onClick={() => {
                                      setAssigningParcelId(null);
                                      setInlineAssignErrorByParcel((prev) => ({
                                        ...prev,
                                        [parcel._id]: '',
                                      }));
                                    }}
                                  >
                                    {t('common.cancel')}
                                  </button>
                                </div>
                                {rowError && (
                                  <div className="assign-inline-error" role="alert">
                                    {rowError}
                                  </div>
                                )}
                              </div>
                            )}
                          </td>
                          <td>
                            <div className="table-action-row">
                              {!eligibility.terminal ? (
                                <button
                                  type="button"
                                  className="btn btn-amber btn-xs"
                                  disabled={!eligibility.eligible}
                                  title={eligibility.reason || undefined}
                                  onClick={() => {
                                    setAssigningParcelId(parcel._id);
                                    setInlineAssignErrorByParcel((prev) => ({
                                      ...prev,
                                      [parcel._id]: '',
                                    }));
                                    setSelectedExecByParcel((prev) => ({
                                      ...prev,
                                      [parcel._id]:
                                        prev[parcel._id] ||
                                        parcel.assignedDeliveryId?._id ||
                                        '',
                                    }));
                                  }}
                                  data-testid={`assign-open-${parcel.trackingId}`}
                                >
                                  {parcel.assignedDeliveryId
                                    ? t('agentOps.reassignExecBtn')
                                    : t('agentOps.assignExecBtn')}
                                </button>
                              ) : (
                                <span className="muted-label">{t('agentPanel.finalState')}</span>
                              )}

                              <button
                                type="button"
                                className="btn btn-outline btn-xs"
                                onClick={() => setInspectedParcel(parcel)}
                                data-testid={`agent-inspect-${parcel.trackingId}`}
                              >
                                {t('agentPanel.inspectBtn')}
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* E. Hub Management */}
          <div className="card" id="hubs">
            <h3>{t('agentPanel.hubsTitle')}</h3>
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>{t('agentPanel.colHubName')}</th>
                    <th>{t('agentPanel.colCity')}</th>
                    <th>{t('agentPanel.colPincode')}</th>
                    <th>{t('agentPanel.colOperational')}</th>
                    <th>{t('agentPanel.colAction')}</th>
                  </tr>
                </thead>
                <tbody>
                  {hubs.map((hub) => (
                    <tr key={hub._id}>
                      <td>{hub.name}</td>
                      <td>{hub.city}</td>
                      <td>{hub.pincode}</td>
                      <td>
                        <span className={`hub-badge ${hub.isOperational ? 'op' : 'off'}`}>
                          {hub.isOperational ? t('common.yes') : t('common.no')}
                        </span>
                      </td>
                      <td>
                        {confirmHubId === hub._id ? (
                          <div className="hero-actions">
                            <button
                              type="button"
                              className="btn btn-danger btn-sm"
                              onClick={() => handleToggleHub(hub._id)}
                            >
                              Confirm
                            </button>
                            <button
                              type="button"
                              className="btn btn-outline btn-sm"
                              onClick={() => setConfirmHubId(null)}
                            >
                              {t('common.cancel')}
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            className="btn btn-outline btn-sm"
                            onClick={() => setConfirmHubId(hub._id)}
                          >
                            {hub.isOperational
                              ? t('agentPanel.markOffline')
                              : t('agentPanel.markOperational')}
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* F. Basic Read-Only User Directory & H. Recent Activity */}
          <div className="two-col-grid">
            <div className="card">
              <div className="page-header-row">
                <h3>{t('agentPanel.directoryTitle')}</h3>
                <div className="hero-actions">
                  <button
                    type="button"
                    className={`btn btn-sm ${directoryTab === 'customers' ? 'btn-primary' : 'btn-outline'}`}
                    onClick={() => setDirectoryTab('customers')}
                  >
                    {t('agentPanel.dirCustomers')} ({overview?.directory?.customers?.length || 0})
                  </button>
                  <button
                    type="button"
                    className={`btn btn-sm ${directoryTab === 'delivery' ? 'btn-primary' : 'btn-outline'}`}
                    onClick={() => setDirectoryTab('delivery')}
                  >
                    {t('agentPanel.dirDelivery')} (
                    {overview?.directory?.deliveryPersonnel?.length || 0})
                  </button>
                </div>
              </div>

              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>{t('common.fullName')}</th>
                      <th>{t('common.email')}</th>
                      <th>{t('common.phone')}</th>
                      <th>{t('dashboard.roleLabel')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {directoryRows.length === 0 ? (
                      <tr>
                        <td colSpan="4" className="muted-label">
                          No accounts found.
                        </td>
                      </tr>
                    ) : (
                      directoryRows.map((u) => (
                        <tr key={u._id}>
                          <td>{u.name}</td>
                          <td>{u.email}</td>
                          <td>{u.phone || '-'}</td>
                          <td>{u.role}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="card" id="recent-activity">
              <h3>{t('agentPanel.recentActivityTitle')}</h3>
              {(overview?.recentActivity || []).length === 0 ? (
                <p className="muted-label">{t('agentPanel.noParcels')}</p>
              ) : (
                <ul className="activity-list" style={{ marginTop: '0.75rem' }}>
                  {overview.recentActivity.map((act) => (
                    <li key={act.id} className="activity-item">
                      <div>
                        <strong>{act.trackingId}</strong> — {act.customerName} ({act.originHub} →{' '}
                        {act.destinationCity})
                      </div>
                      <div className="activity-meta">
                        <span>{t(`status.${act.status}`, { defaultValue: act.status })}</span>
                        <span>{formatIstDateTime(act.timestamp, i18n.language)}</span>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </>
      ); })()}
        </>
      )}

      {inspectedParcel && (
        <ShipmentDetailModal
          parcel={inspectedParcel}
          onClose={() => setInspectedParcel(null)}
        />
      )}
      <ToastBanner toast={toast} onDismiss={() => setToast(null)} />
    </section>
  );
}

export default AgentPanel;
