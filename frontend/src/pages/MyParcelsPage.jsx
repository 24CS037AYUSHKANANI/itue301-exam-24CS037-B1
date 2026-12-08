import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import ParcelCard from '../components/ParcelCard';
import { useAuth } from '../context/AuthContext';
import { cancelParcel, getMyParcels } from '../services/api';

const STATUS_OPTIONS = [
  'All',
  'booked',
  'in-transit',
  'out-for-delivery',
  'delivered',
  'cancelled',
];

function MyParcelsPage() {
  const { token, logout } = useAuth();
  const navigate = useNavigate();

  const [parcels, setParcels] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [statusFilter, setStatusFilter] = useState('All');

  useEffect(() => {
    let ignore = false;

    async function fetchParcels() {
      setLoading(true);
      setError('');
      try {
        const data = await getMyParcels(token);
        if (!ignore) {
          setParcels(data.parcels || data.data || []);
        }
      } catch (err) {
        if (err.status === 401) {
          logout();
          navigate('/', { replace: true });
          return;
        }
        if (!ignore) {
          setError('Unable to load your parcels. Please try again.');
        }
      } finally {
        if (!ignore) {
          setLoading(false);
        }
      }
    }

    fetchParcels();
    return () => {
      ignore = true;
    };
  }, [token, logout, navigate]);

  async function handleCancel(trackingId) {
    const targetParcel = parcels.find((item) => item.trackingId === trackingId);
    if (!targetParcel) {
      return;
    }

    setError('');
    try {
      const data = await cancelParcel(targetParcel._id, token);
      const updatedParcel = data.parcel || data.data || data;

      setParcels((prevParcels) =>
        prevParcels.map((item) => (item._id === updatedParcel._id ? updatedParcel : item))
      );
    } catch (err) {
      if (err.status === 401) {
        logout();
        navigate('/', { replace: true });
        return;
      }
      setError(err.message || 'Unable to cancel parcel.');
    }
  }

  const filteredParcels =
    statusFilter === 'All'
      ? parcels
      : parcels.filter((parcel) => parcel.status === statusFilter);

  return (
    <section className="page-container">
      <div className="page-header page-header-row">
        <div>
          <h1>My Parcels</h1>
          <p className="subtitle">Track your bookings and manage scheduled pickups.</p>
        </div>

        <div className="filter-group">
          <label htmlFor="statusFilter">Filter by status:</label>
          <select
            id="statusFilter"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
          >
            {STATUS_OPTIONS.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </select>
        </div>
      </div>

      {loading && <div className="status-message">Loading your parcels...</div>}
      {error && <div className="alert alert-error">{error}</div>}

      {!loading && !error && filteredParcels.length === 0 && (
        <div className="card empty-state">
          <p>No parcels found{statusFilter !== 'All' ? ` with status "${statusFilter}"` : ''}.</p>
        </div>
      )}

      {!loading && filteredParcels.length > 0 && (
        <div className="parcel-grid">
          {filteredParcels.map((parcel) => (
            <ParcelCard
              key={parcel._id || parcel.trackingId}
              trackingId={parcel.trackingId}
              destinationCity={parcel.destinationCity}
              weightKg={parcel.weightKg}
              serviceType={parcel.serviceType}
              status={parcel.status}
              charge={parcel.charge}
              onCancel={handleCancel}
            />
          ))}
        </div>
      )}
    </section>
  );
}

export default MyParcelsPage;
