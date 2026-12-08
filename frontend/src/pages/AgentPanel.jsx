import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import {
  getAllParcels,
  getHubs,
  toggleHubOperational,
  updateParcelStatus,
} from '../services/api';

const STATUS_FLOW = ['booked', 'in-transit', 'out-for-delivery', 'delivered'];

function getNextStatus(currentStatus) {
  const idx = STATUS_FLOW.indexOf(currentStatus);
  if (idx === -1 || idx === STATUS_FLOW.length - 1) {
    return null;
  }
  return STATUS_FLOW[idx + 1];
}

function AgentPanel() {
  const { token, logout } = useAuth();
  const navigate = useNavigate();

  const [parcels, setParcels] = useState([]);
  const [hubs, setHubs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [actionMessage, setActionMessage] = useState('');

  useEffect(() => {
    let ignore = false;

    async function loadAgentData() {
      setLoading(true);
      setError('');
      try {
        const [parcelRes, hubRes] = await Promise.all([
          getAllParcels(token),
          getHubs(),
        ]);

        if (!ignore) {
          setParcels(parcelRes.parcels || []);
          setHubs(hubRes.hubs || []);
        }
      } catch (err) {
        if (err.status === 401) {
          logout();
          navigate('/', { replace: true });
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

  async function handleAdvanceStatus(parcelId, nextStatus) {
    setError('');
    setActionMessage('');
    try {
      const data = await updateParcelStatus(parcelId, nextStatus, token);
      const updated = data.parcel;
      setParcels((prev) => prev.map((p) => (p._id === updated._id ? updated : p)));
      setActionMessage(`Updated ${updated.trackingId} to "${updated.status}".`);
    } catch (err) {
      if (err.status === 401) {
        logout();
        navigate('/', { replace: true });
        return;
      }
      setError(err.message || 'Failed to update parcel status.');
    }
  }

  async function handleToggleHub(hubId) {
    setError('');
    setActionMessage('');
    try {
      const data = await toggleHubOperational(hubId, token);
      const updatedHub = data.hub;
      setHubs((prev) => prev.map((h) => (h._id === updatedHub._id ? updatedHub : h)));
      setActionMessage(
        `${updatedHub.name} is now ${updatedHub.isOperational ? 'Operational' : 'Non-Operational'}.`
      );
    } catch (err) {
      if (err.status === 401) {
        logout();
        navigate('/', { replace: true });
        return;
      }
      setError(err.message || 'Failed to toggle hub status.');
    }
  }

  return (
    <section className="page-container">
      <div className="page-header">
        <h1>Agent Operations Panel</h1>
        <p className="subtitle">
          Advance parcel delivery statuses and manage dispatch hub availability.
        </p>
      </div>

      {error && <div className="alert alert-error">{error}</div>}
      {actionMessage && <div className="alert alert-success">{actionMessage}</div>}
      {loading && <div className="status-message">Loading parcels and hubs...</div>}

      {!loading && (
        <>
          <div className="card">
            <h2>Parcel Status Updates</h2>
            {parcels.length === 0 ? (
              <p className="subtitle">No parcels booked yet.</p>
            ) : (
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Tracking ID</th>
                      <th>Customer</th>
                      <th>Origin Hub</th>
                      <th>Destination</th>
                      <th>Service</th>
                      <th>Status</th>
                      <th>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {parcels.map((parcel) => {
                      const nextStatus = getNextStatus(parcel.status);
                      return (
                        <tr key={parcel._id}>
                          <td>
                            <strong>{parcel.trackingId}</strong>
                          </td>
                          <td>{parcel.customerId?.name || 'Customer'}</td>
                          <td>{parcel.originHubId?.name || '-'}</td>
                          <td>{parcel.destinationCity}</td>
                          <td>{parcel.serviceType}</td>
                          <td>
                            <span className="status-text">{parcel.status}</span>
                          </td>
                          <td>
                            {nextStatus ? (
                              <button
                                type="button"
                                className="btn btn-primary btn-sm"
                                onClick={() => handleAdvanceStatus(parcel._id, nextStatus)}
                              >
                                Move to {nextStatus}
                              </button>
                            ) : (
                              <span className="muted-label">Final state</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="card">
            <h2>Dispatch Hubs (Cache-Invalidated)</h2>
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Hub Name</th>
                    <th>City</th>
                    <th>Pincode</th>
                    <th>Operational</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {hubs.map((hub) => (
                    <tr key={hub._id}>
                      <td>{hub.name}</td>
                      <td>{hub.city}</td>
                      <td>{hub.pincode}</td>
                      <td>{hub.isOperational ? 'Yes' : 'No'}</td>
                      <td>
                        <button
                          type="button"
                          className="btn btn-outline btn-sm"
                          onClick={() => handleToggleHub(hub._id)}
                        >
                          {hub.isOperational ? 'Mark Offline' : 'Mark Operational'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </section>
  );
}

export default AgentPanel;
