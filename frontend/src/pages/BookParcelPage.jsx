import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { bookParcel, getHubs } from '../services/api';

function BookParcelPage() {
  const { token, logout } = useAuth();
  const navigate = useNavigate();

  const [hubs, setHubs] = useState([]);
  const [hubsLoading, setHubsLoading] = useState(true);
  const [hubsError, setHubsError] = useState('');

  const [originHubId, setOriginHubId] = useState('');
  const [destinationCity, setDestinationCity] = useState('');
  const [weightKg, setWeightKg] = useState('');
  const [serviceType, setServiceType] = useState('standard');

  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');
  const [bookedTrackingId, setBookedTrackingId] = useState('');

  useEffect(() => {
    let ignore = false;

    async function fetchHubs() {
      setHubsLoading(true);
      setHubsError('');
      try {
        const data = await getHubs();
        if (!ignore) {
          const allHubs = data.hubs || data.data || [];
          setHubs(allHubs);
        }
      } catch (err) {
        if (!ignore) {
          setHubsError(err.message || 'Unable to load dispatch hubs.');
        }
      } finally {
        if (!ignore) {
          setHubsLoading(false);
        }
      }
    }

    fetchHubs();
    return () => {
      ignore = true;
    };
  }, []);

  const operationalHubs = hubs.filter((hub) => hub.isOperational);

  // Derived directly during render without storing in separate state
  const numericWeight = Number(weightKg);
  const isWeightValid =
    weightKg !== '' &&
    Number.isFinite(numericWeight) &&
    numericWeight >= 0.1 &&
    numericWeight <= 30;

  const estimatedCharge = isWeightValid
    ? Math.round((50 + 20 * numericWeight) * (serviceType === 'express' ? 1.5 : 1))
    : 0;

  async function handleSubmit(event) {
    event.preventDefault();
    setFormError('');
    setBookedTrackingId('');

    if (!originHubId) {
      setFormError('Please select an operational origin hub.');
      return;
    }

    if (!destinationCity.trim()) {
      setFormError('Please enter a destination city.');
      return;
    }

    if (!isWeightValid) {
      setFormError('Weight must be a valid number between 0.1 and 30 kg.');
      return;
    }

    if (serviceType !== 'standard' && serviceType !== 'express') {
      setFormError('Service type must be standard or express.');
      return;
    }

    setSubmitting(true);
    try {
      const data = await bookParcel(
        {
          originHubId,
          destinationCity: destinationCity.trim(),
          weightKg: numericWeight,
          serviceType,
        },
        token
      );

      const savedParcel = data.parcel || data.data || data;
      setBookedTrackingId(savedParcel.trackingId);
      setDestinationCity('');
      setWeightKg('');
      setServiceType('standard');
    } catch (err) {
      if (err.status === 401) {
        logout();
        navigate('/', { replace: true });
        return;
      }
      setFormError(err.message || 'Could not book parcel. Please try again.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section className="page-container">
      <div className="page-header">
        <h1>Book a Parcel</h1>
        <p className="subtitle">Choose an operational dispatch hub and service speed.</p>
      </div>

      <div className="card form-card">
        {hubsError && <div className="alert alert-error">{hubsError}</div>}
        {formError && <div className="alert alert-error">{formError}</div>}
        {bookedTrackingId && (
          <div className="alert alert-success">
            Parcel booked successfully! Tracking ID: <strong>{bookedTrackingId}</strong>
          </div>
        )}

        <form onSubmit={handleSubmit} className="form-stack">
          <div className="form-group">
            <label htmlFor="originHub">Origin Hub</label>
            <select
              id="originHub"
              value={originHubId}
              onChange={(e) => setOriginHubId(e.target.value)}
              disabled={hubsLoading}
              required
            >
              <option value="">
                {hubsLoading ? 'Loading operational hubs...' : 'Select an operational hub'}
              </option>
              {operationalHubs.map((hub) => (
                <option key={hub._id} value={hub._id}>
                  {hub.name} — {hub.city} ({hub.pincode})
                </option>
              ))}
            </select>
          </div>

          <div className="form-group">
            <label htmlFor="destinationCity">Destination City</label>
            <input
              id="destinationCity"
              type="text"
              value={destinationCity}
              onChange={(e) => setDestinationCity(e.target.value)}
              placeholder="e.g. Ahmedabad, Mumbai, Surat"
              required
            />
          </div>

          <div className="form-row">
            <div className="form-group">
              <label htmlFor="weightKg">Weight (kg)</label>
              <input
                id="weightKg"
                type="number"
                step="0.1"
                min="0.1"
                max="30"
                value={weightKg}
                onChange={(e) => setWeightKg(e.target.value)}
                placeholder="0.1 to 30"
                required
              />
            </div>

            <div className="form-group">
              <label htmlFor="serviceType">Service Type</label>
              <select
                id="serviceType"
                value={serviceType}
                onChange={(e) => setServiceType(e.target.value)}
              >
                <option value="standard">Standard</option>
                <option value="express">Express (1.5x)</option>
              </select>
            </div>
          </div>

          <div className="estimate-box">
            <span>Estimated charge: ₹{estimatedCharge}</span>
            <small>Formula: 50 + 20 × weight (×1.5 for express, rounded)</small>
          </div>

          <button type="submit" className="btn btn-primary" disabled={submitting}>
            {submitting ? 'Booking Parcel...' : 'Book Parcel'}
          </button>
        </form>
      </div>
    </section>
  );
}

export default BookParcelPage;
