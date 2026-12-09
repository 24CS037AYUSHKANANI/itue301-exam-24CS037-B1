import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import DashboardLayout from '../components/DashboardLayout';
import BookingStepper from '../components/BookingStepper';
import PaymentMethodIcon from '../components/PaymentMethodIcon';
import QrTrackingCard from '../components/QrTrackingCard';
import SandboxPaymentPanel from '../components/SandboxPaymentPanel';
import ShippingDocumentsSection from '../components/ShippingDocumentsSection';
import { useAuth } from '../context/AuthContext';
import {
  bookParcel,
  estimateParcelPricing,
  getHubs,
  getPaymentProviderConfig,
  getSavedAddresses,
} from '../services/api';
import { buildPaymentMethodOptions, getPaymentStatusMeta } from '../utils/paymentMeta';

const MOBILE_REGEX = /^[6-9]\d{9}$/;
const PINCODE_REGEX = /^\d{6}$/;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const CATEGORIES = [
  'documents',
  'clothing',
  'electronics',
  'books',
  'gifts',
  'household',
  'other',
];

function createEmptyAddress() {
  return {
    line1: '',
    line2: '',
    landmark: '',
    city: '',
    state: '',
    pincode: '',
    country: 'India',
  };
}

function BookParcelPage() {
  const { customer, token, logout } = useAuth();
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const repeatParcel = location.state?.repeatParcel || null;

  const [step, setStep] = useState(1);
  const [hubs, setHubs] = useState([]);
  const [hubsLoading, setHubsLoading] = useState(true);
  const [hubsError, setHubsError] = useState('');
  const [savedAddresses, setSavedAddresses] = useState([]);
  const [repeatSourceId, setRepeatSourceId] = useState(() => repeatParcel?._id || null);

  // Step 1: Sender & Origin Hub
  const [originHubId, setOriginHubId] = useState(() =>
    typeof repeatParcel?.originHubId === 'object'
      ? repeatParcel?.originHubId?._id || ''
      : repeatParcel?.originHubId || ''
  );
  const [sender, setSender] = useState(() => ({
    name: repeatParcel?.sender?.name || customer?.name || '',
    phone: repeatParcel?.sender?.phone || customer?.phone || '',
    email: repeatParcel?.sender?.email || customer?.email || '',
    address: {
      ...createEmptyAddress(),
      ...(repeatParcel?.sender?.address || {}),
    },
  }));

  // Step 2: Receiver & Delivery Address
  const [receiver, setReceiver] = useState(() => ({
    name: repeatParcel?.receiver?.name || '',
    phone: repeatParcel?.receiver?.phone || '',
    email: repeatParcel?.receiver?.email || '',
    address: {
      ...createEmptyAddress(),
      ...(repeatParcel?.receiver?.address || {}),
      city: repeatParcel?.receiver?.address?.city || repeatParcel?.destinationCity || '',
    },
  }));

  // Step 3: Parcel Details & Dimensions
  const [category, setCategory] = useState(() => repeatParcel?.category || 'documents');
  const [weightKg, setWeightKg] = useState(() =>
    repeatParcel?.weightKg !== undefined ? String(repeatParcel.weightKg) : ''
  );
  const [dimensions, setDimensions] = useState(() => ({
    lengthCm:
      repeatParcel?.dimensions?.lengthCm !== undefined
        ? String(repeatParcel.dimensions.lengthCm)
        : '',
    widthCm:
      repeatParcel?.dimensions?.widthCm !== undefined
        ? String(repeatParcel.dimensions.widthCm)
        : '',
    heightCm:
      repeatParcel?.dimensions?.heightCm !== undefined
        ? String(repeatParcel.dimensions.heightCm)
        : '',
  }));
  const [specialInstructions, setSpecialInstructions] = useState(
    () => repeatParcel?.specialInstructions || ''
  );

  // Step 4: Service & Server Pricing Estimate
  const [serviceType, setServiceType] = useState(() => repeatParcel?.serviceType || 'standard');
  const [serverOptions, setServerOptions] = useState(null);
  const [estimating, setEstimating] = useState(false);

  // Step 5: Payment & Submission Confirmation
  const [paymentMethod, setPaymentMethod] = useState('upi');
  const [financialConfig, setFinancialConfig] = useState({
    providerMode: 'sandbox',
    isSandbox: true,
    codMaxEligibleRupees: 15000,
    taxRatePercent: 0,
    refundPolicySummary: '',
  });
  const [paymentTx, setPaymentTx] = useState(null);
  const [policyExpanded, setPolicyExpanded] = useState(false);
  const [stepError, setStepError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [confirmedParcel, setConfirmedParcel] = useState(null);

  useEffect(() => {
    let ignore = false;
    async function fetchInitialData() {
      setHubsLoading(true);
      setHubsError('');
      try {
        const [hubData, addrData, payCfg] = await Promise.all([
          getHubs(),
          getSavedAddresses(token).catch(() => ({ addresses: [] })),
          getPaymentProviderConfig().catch(() => null),
        ]);
        if (!ignore && payCfg?.success) {
          setFinancialConfig(payCfg);
        }
        if (!ignore) {
          const loadedHubs = hubData.hubs || [];
          setHubs(loadedHubs);
          setSavedAddresses(addrData.addresses || []);

          // Revalidate repeat order hub against currently operational hubs
          setOriginHubId((prevId) => {
            if (!prevId) return '';
            const match = loadedHubs.find((h) => h._id === prevId && h.isOperational);
            return match ? prevId : '';
          });

          // Prefill default saved sender address only on blank booking
          if (!repeatParcel && (addrData.addresses || []).length > 0) {
            const defAddr =
              addrData.addresses.find((a) => a.isDefault && a.addressType !== 'receiver') || null;
            if (defAddr) {
              setSender((prev) =>
                prev.address.line1
                  ? prev
                  : {
                      name: defAddr.contactName || prev.name,
                      phone: defAddr.contactPhone || prev.phone,
                      email: defAddr.contactEmail || prev.email,
                      address: {
                        line1: defAddr.line1 || '',
                        line2: defAddr.line2 || '',
                        landmark: defAddr.landmark || '',
                        city: defAddr.city || '',
                        state: defAddr.state || '',
                        pincode: defAddr.pincode || '',
                        country: defAddr.country || 'India',
                      },
                    }
              );
            }
          }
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
    fetchInitialData();
    return () => {
      ignore = true;
    };
  }, [token]);

  const operationalHubs = hubs.filter((hub) => hub.isOperational);
  const selectedHub = operationalHubs.find((h) => h._id === originHubId);

  // Render-time live client estimate (matches backend formula)
  const numericWeight = Number(weightKg);
  const isWeightValid =
    weightKg !== '' &&
    Number.isFinite(numericWeight) &&
    numericWeight >= 0.1 &&
    numericWeight <= 30;

  const lengthNum = Number(dimensions.lengthCm);
  const widthNum = Number(dimensions.widthCm);
  const heightNum = Number(dimensions.heightCm);
  const areDimsValid =
    dimensions.lengthCm !== '' &&
    dimensions.widthCm !== '' &&
    dimensions.heightCm !== '' &&
    [lengthNum, widthNum, heightNum].every((n) => Number.isFinite(n) && n >= 1 && n <= 150);

  const volumetricWeightKg = areDimsValid
    ? Math.round(((lengthNum * widthNum * heightNum) / 5000) * 100) / 100
    : 0;
  const chargeableWeightKg = isWeightValid
    ? Math.round(Math.max(numericWeight, volumetricWeightKg) * 100) / 100
    : 0;

  const clientBaseCharge = 50;
  const clientWeightCharge = Math.round(20 * chargeableWeightKg * 100) / 100;
  const clientStdTotal = Math.round(clientBaseCharge + clientWeightCharge);
  const clientExpTotal = Math.round((clientBaseCharge + clientWeightCharge) * 1.5);
  const estimatedCharge =
    serviceType === 'express' ? clientExpTotal : clientStdTotal;

  function validateStep1() {
    if (!originHubId) return 'Please select an operational origin dispatch hub.';
    if (!sender.name.trim()) return 'Sender full name is required.';
    if (!MOBILE_REGEX.test(sender.phone.trim())) {
      return 'Sender mobile must be a valid 10-digit Indian number starting with 6–9.';
    }
    if (!EMAIL_REGEX.test(sender.email.trim())) return 'Sender email address must be valid.';
    if (!sender.address.line1.trim()) return 'Pickup address line 1 is required.';
    if (!sender.address.city.trim()) return 'Pickup city is required.';
    if (!sender.address.state.trim()) return 'Pickup state is required.';
    if (!PINCODE_REGEX.test(sender.address.pincode.trim())) {
      return 'Pickup pincode must be 6 digits.';
    }
    return '';
  }

  function validateStep2() {
    if (!receiver.name.trim()) return 'Receiver full name is required.';
    if (!MOBILE_REGEX.test(receiver.phone.trim())) {
      return 'Receiver mobile must be a valid 10-digit Indian number starting with 6–9.';
    }
    if (receiver.email.trim() && !EMAIL_REGEX.test(receiver.email.trim())) {
      return 'Receiver email address is invalid.';
    }
    if (!receiver.address.line1.trim()) return 'Delivery address line 1 is required.';
    if (!receiver.address.city.trim()) return 'Delivery city is required.';
    if (!receiver.address.state.trim()) return 'Delivery state is required.';
    if (!PINCODE_REGEX.test(receiver.address.pincode.trim())) {
      return 'Delivery pincode must be 6 digits.';
    }
    return '';
  }

  function validateStep3() {
    if (!isWeightValid) return 'Actual weight must be between 0.1 and 30 kg.';
    if (!areDimsValid) return 'Length, width, and height must each be between 1 and 150 cm.';
    if (chargeableWeightKg > 60) {
      return `Chargeable weight (${chargeableWeightKg} kg) exceeds the maximum allowed 60 kg.`;
    }
    if (specialInstructions.trim().length > 300) {
      return 'Special instructions cannot exceed 300 characters.';
    }
    return '';
  }

  async function fetchServerPricing() {
    setEstimating(true);
    setStepError('');
    try {
      const res = await estimateParcelPricing(
        {
          weightKg: numericWeight,
          serviceType,
          dimensions: {
            lengthCm: lengthNum,
            widthCm: widthNum,
            heightCm: heightNum,
          },
        },
        token
      );
      setServerOptions(res.options);
      return true;
    } catch (err) {
      if (err.status === 401) {
        logout();
        navigate('/customer/login', { replace: true });
        return false;
      }
      setStepError(err.message || 'Unable to calculate server pricing estimate.');
      return false;
    } finally {
      setEstimating(false);
    }
  }

  async function handleNext() {
    setStepError('');
    if (step === 1) {
      const err = validateStep1();
      if (err) {
        setStepError(err);
        return;
      }
      setStep(2);
    } else if (step === 2) {
      const err = validateStep2();
      if (err) {
        setStepError(err);
        return;
      }
      setStep(3);
    } else if (step === 3) {
      const err = validateStep3();
      if (err) {
        setStepError(err);
        return;
      }
      const ok = await fetchServerPricing();
      if (ok) setStep(4);
    } else if (step === 4) {
      setStep(5);
    }
  }

  async function handleConfirmBooking() {
    if (submitting) return;
    setStepError('');
    setSubmitting(true);

    try {
      const payload = {
        bookingMode: 'advanced',
        originHubId,
        destinationCity: receiver.address.city.trim(),
        weightKg: numericWeight,
        serviceType,
        category,
        dimensions: {
          lengthCm: lengthNum,
          widthCm: widthNum,
          heightCm: heightNum,
        },
        sender: {
          ...sender,
          address: { ...sender.address },
        },
        receiver: {
          ...receiver,
          address: { ...receiver.address },
        },
        specialInstructions: specialInstructions.trim(),
        paymentMethod,
        repeatOrderFromParcelId: repeatSourceId || undefined,
      };

      const data = await bookParcel(payload, token);
      setConfirmedParcel(data.parcel);
      setPaymentTx(data.paymentTransaction || null);
    } catch (err) {
      if (err.status === 401) {
        logout();
        navigate('/customer/login', { replace: true });
        return;
      }
      setStepError(err.message || 'Could not book parcel. Please try again.');
    } finally {
      setSubmitting(false);
    }
  }

  function handleResetWizard() {
    setConfirmedParcel(null);
    setPaymentTx(null);
    setPolicyExpanded(false);
    setPaymentMethod('upi');
    setStep(1);
    setReceiver({ name: '', phone: '', email: '', address: createEmptyAddress() });
    setCategory('documents');
    setWeightKg('');
    setDimensions({ lengthCm: '', widthCm: '', heightCm: '' });
    setSpecialInstructions('');
    setServiceType('standard');
    setServerOptions(null);
    setStepError('');
  }

  const activeEstimate = serverOptions?.[serviceType];
  const payablePreviewRupees = Number(activeEstimate?.totalCharge ?? estimatedCharge ?? 0);
  const codMaxEligible = Number(financialConfig.codMaxEligibleRupees || 15000);
  const codDisallowed = payablePreviewRupees > codMaxEligible;

  // Automatically fall back to UPI if estimate increases above COD cap
  useEffect(() => {
    if (codDisallowed && paymentMethod === 'cod') {
      setPaymentMethod('upi');
    }
  }, [codDisallowed, paymentMethod]);

  const paymentOptions = buildPaymentMethodOptions(t, {
    codDisabled: codDisallowed,
    codMaxRupees: codMaxEligible,
  });

  function handlePaymentRadioKeyDown(e, idx) {
    const enabledOpts = paymentOptions.filter((o) => !o.disabled);
    if (!enabledOpts.length) return;
    let targetOpt = null;
    if (['ArrowDown', 'ArrowRight'].includes(e.key)) {
      e.preventDefault();
      const curPos = enabledOpts.findIndex((o) => o.id === paymentOptions[idx].id);
      targetOpt = enabledOpts[(curPos + 1) % enabledOpts.length];
    } else if (['ArrowUp', 'ArrowLeft'].includes(e.key)) {
      e.preventDefault();
      const curPos = enabledOpts.findIndex((o) => o.id === paymentOptions[idx].id);
      targetOpt = enabledOpts[(curPos - 1 + enabledOpts.length) % enabledOpts.length];
    } else if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault();
      if (!paymentOptions[idx].disabled) targetOpt = paymentOptions[idx];
    }
    if (targetOpt) {
      setPaymentMethod(targetOpt.id);
      const targetEl = document.querySelector(`[data-testid="pay-method-${targetOpt.id}"]`);
      if (targetEl && typeof targetEl.focus === 'function') {
        targetEl.focus();
      }
    }
  }

  const progressSteps = [
    { key: 'sender', label: t('booking.step1', '1. Sender & Pickup') },
    { key: 'receiver', label: t('booking.step2', '2. Receiver & Delivery') },
    { key: 'parcel', label: t('booking.step3', '3. Parcel Details') },
    { key: 'service', label: t('booking.step4', '4. Service & Pricing') },
    { key: 'review', label: t('phase16.step5Checkout', '5. Review & Payment') },
    { key: 'confirm', label: t('phase16.step6Confirm', '6. Confirmation') },
  ];
  const currentStepIndex = confirmedParcel ? 5 : step - 1;
  const confirmedPayStatusMeta = getPaymentStatusMeta(
    paymentTx?.status || confirmedParcel?.paymentStatus || 'pending',
    t
  );

  return (
    <DashboardLayout>
      <section className="page-container">
        <div className="page-header">
          <h1>{t('booking.title')}</h1>
          <p className="subtitle">{t('booking.subtitle')}</p>
        </div>

        {/* Stepper Header */}
        <BookingStepper steps={progressSteps} currentIndex={currentStepIndex} />

        {hubsError && (
          <div className="alert alert-error" role="alert">
            {hubsError}
          </div>
        )}
        {stepError && (
          <div className="alert alert-error" role="alert" data-testid="booking-step-error">
            {stepError}
          </div>
        )}
        {repeatSourceId && !confirmedParcel && (
          <div className="estimate-box" data-testid="repeat-order-banner">
            <strong>{t('customerAccount.repeatOrderBtn')}</strong>
            <small>{t('customerAccount.repeatBanner')}</small>
          </div>
        )}

        {/* Confirmation Screen */}
        {confirmedParcel ? (
          <div className="public-stack" data-testid="booking-confirmation">
            <div className="card checkout-confirmation-card">
              <div className="page-header-row">
                <div>
                  <h2 style={{ margin: 0 }}>{t('booking.successTitle')}</h2>
                  <p className="subtitle" style={{ marginTop: '0.25rem' }}>
                    {confirmedParcel.paymentMethod === 'cod'
                      ? t(
                          'phase16.codBookingConfirmedDesc',
                          'Shipment confirmed with Cash on Delivery. Dispatch assignment is enabled immediately.'
                        )
                      : paymentTx?.status === 'paid'
                        ? t(
                            'phase16.prepaidPaidConfirmedDesc',
                            'Booking & payment verified! Your parcel is queued for dispatch assignment.'
                          )
                        : t(
                            'phase16.prepaidPendingConfirmedDesc',
                            'Booking recorded. Complete sandbox payment authorization below to unlock dispatch assignment.'
                          )}
                  </p>
                </div>
                <span
                  className={`pay-status-badge variant-${confirmedPayStatusMeta.variant}`}
                  data-testid="confirmation-payment-status"
                >
                  <span aria-hidden="true">{confirmedPayStatusMeta.symbol}</span>
                  <span>
                    {String(paymentTx?.paymentMethod || confirmedParcel.paymentMethod || paymentMethod).toUpperCase()} ·{' '}
                    {confirmedPayStatusMeta.label}
                  </span>
                </span>
              </div>

              <div className="parcel-details" style={{ marginTop: '1rem' }}>
                <div className="detail-item">
                  <span className="detail-label">{t('booking.trackingIdLabel')}</span>
                  <strong className="detail-value">{confirmedParcel.trackingId}</strong>
                </div>
                <div className="detail-item">
                  <span className="detail-label">
                    {confirmedParcel.paymentMethod === 'cod'
                      ? t('phase16.codPayableLabel', 'Amount Payable on Delivery')
                      : paymentTx?.status === 'paid'
                        ? t('phase16.amountPaidLabel', 'Amount Paid')
                        : t('booking.confirmedChargeLabel')}
                  </span>
                  <strong className="detail-value charge-value">₹{confirmedParcel.charge}</strong>
                </div>
                <div className="detail-item">
                  <span className="detail-label">{t('booking.serviceLabel')}</span>
                  <span className="detail-value" style={{ textTransform: 'capitalize' }}>
                    {confirmedParcel.serviceType}
                  </span>
                </div>
                <div className="detail-item">
                  <span className="detail-label">{t('booking.statusLabel')}</span>
                  <span className="detail-value">{confirmedParcel.status}</span>
                </div>
                {confirmedParcel.estimatedDelivery?.minDate && (
                  <div className="detail-item">
                    <span className="detail-label">{t('booking.estimatedDeliveryLabel')}</span>
                    <span className="detail-value">
                      {confirmedParcel.estimatedDelivery.minDate} to{' '}
                      {confirmedParcel.estimatedDelivery.maxDate} (
                      {confirmedParcel.estimatedDelivery.minDays}–
                      {confirmedParcel.estimatedDelivery.maxDays} days)
                    </span>
                  </div>
                )}
              </div>

              {paymentTx && paymentTx.paymentMethod !== 'cod' && (
                <div style={{ marginTop: '1rem' }}>
                  <SandboxPaymentPanel
                    paymentTx={paymentTx}
                    parcel={confirmedParcel}
                    onUpdated={({ payment, parcel }) => {
                      if (payment) setPaymentTx(payment);
                      if (parcel) setConfirmedParcel((prev) => ({ ...(prev || {}), ...parcel }));
                    }}
                  />
                </div>
              )}

              {confirmedParcel.paymentMethod === 'cod' && (
                <div className="cod-confirmation-box" style={{ marginTop: '1rem' }} data-testid="cod-confirmation-banner">
                  <span className="sandbox-method-icon-box">
                    <PaymentMethodIcon method="cod" size={22} />
                  </span>
                  <div>
                    <strong>{t('phase16.codSelectedConfirmTitle', 'Cash on Delivery (COD) Selected')}</strong>
                    <p className="subtitle" style={{ marginTop: '0.2rem' }}>
                      {t('phase16.codSelectedConfirmDesc', {
                        amount: confirmedParcel.charge,
                        defaultValue: `Collectible amount at delivery: ₹${confirmedParcel.charge}. Keep this parcel ready for handover; our Delivery Executive collects payment on arrival.`,
                      })}
                    </p>
                  </div>
                </div>
              )}

              <div className="hero-actions" style={{ marginTop: '1.5rem' }}>
                <Link to="/my-parcels" className="btn btn-primary">
                  {t('booking.viewMyParcels')}
                </Link>
                <Link
                  to={`/track/${encodeURIComponent(confirmedParcel.trackingId)}`}
                  className="btn btn-outline"
                >
                  {t('nav.trackShipment')}
                </Link>
                <button type="button" className="btn btn-outline" onClick={handleResetWizard}>
                  {t('booking.bookAnother')}
                </button>
              </div>
            </div>

            <div className="card" data-testid="booking-documents-card">
              <ShippingDocumentsSection
                parcelId={confirmedParcel._id}
                trackingId={confirmedParcel.trackingId}
                parcelStatus={confirmedParcel.status}
              />
            </div>

            <QrTrackingCard
              trackingId={confirmedParcel.trackingId}
              onDecodedTrackingId={(id) => navigate(`/track/${id}`)}
            />
          </div>
        ) : (
          <div className="card">
            {/* Step 1: Sender & Origin Hub */}
            {step === 1 && (
              <div className="form-stack" data-testid="booking-step-1">
                <h2>{t('booking.senderSection')}</h2>
                <p className="subtitle">{t('booking.senderHint')}</p>

                {savedAddresses.filter((a) => a.addressType !== 'receiver').length > 0 && (
                  <div className="form-group">
                    <label htmlFor="savedSenderPicker">{t('customerAccount.pickSavedAddress')}</label>
                    <select
                      id="savedSenderPicker"
                      defaultValue=""
                      onChange={(e) => {
                        const chosen = savedAddresses.find((a) => a._id === e.target.value);
                        if (!chosen) return;
                        setSender({
                          name: chosen.contactName,
                          phone: chosen.contactPhone,
                          email: chosen.contactEmail || customer?.email || '',
                          address: {
                            line1: chosen.line1 || '',
                            line2: chosen.line2 || '',
                            landmark: chosen.landmark || '',
                            city: chosen.city || '',
                            state: chosen.state || '',
                            pincode: chosen.pincode || '',
                            country: chosen.country || 'India',
                          },
                        });
                      }}
                    >
                      <option value="">— {t('customerAccount.addressesNav')} —</option>
                      {savedAddresses
                        .filter((a) => a.addressType !== 'receiver')
                        .map((a) => (
                          <option key={a._id} value={a._id}>
                            {a.label}: {a.contactName} — {a.city} ({a.pincode})
                          </option>
                        ))}
                    </select>
                  </div>
                )}

                <div className="form-group">
                  <label htmlFor="originHub">{t('booking.originHub')}</label>
                  <select
                    id="originHub"
                    value={originHubId}
                    onChange={(e) => setOriginHubId(e.target.value)}
                    disabled={hubsLoading}
                  >
                    <option value="">
                      {hubsLoading ? t('booking.loadingHubs') : t('booking.selectHub')}
                    </option>
                    {operationalHubs.map((hub) => (
                      <option key={hub._id} value={hub._id}>
                        {hub.name} — {hub.city} ({hub.pincode})
                      </option>
                    ))}
                  </select>
                  <small className="muted-label">{t('booking.hubDistinctionNote')}</small>
                </div>

                <div className="form-row">
                  <div className="form-group">
                    <label htmlFor="senderName">{t('booking.fullName')}</label>
                    <input
                      id="senderName"
                      type="text"
                      value={sender.name}
                      onChange={(e) => setSender({ ...sender, name: e.target.value })}
                    />
                  </div>
                  <div className="form-group">
                    <label htmlFor="senderPhone">{t('booking.mobile')}</label>
                    <input
                      id="senderPhone"
                      type="tel"
                      value={sender.phone}
                      onChange={(e) => setSender({ ...sender, phone: e.target.value })}
                      placeholder="10-digit mobile"
                    />
                  </div>
                </div>

                <div className="form-group">
                  <label htmlFor="senderEmail">{t('booking.email')}</label>
                  <input
                    id="senderEmail"
                    type="email"
                    value={sender.email}
                    onChange={(e) => setSender({ ...sender, email: e.target.value })}
                  />
                </div>

                <div className="form-row">
                  <div className="form-group">
                    <label htmlFor="senderLine1">{t('booking.line1')}</label>
                    <input
                      id="senderLine1"
                      type="text"
                      value={sender.address.line1}
                      onChange={(e) =>
                        setSender({
                          ...sender,
                          address: { ...sender.address, line1: e.target.value },
                        })
                      }
                    />
                  </div>
                  <div className="form-group">
                    <label htmlFor="senderLine2">{t('booking.line2')}</label>
                    <input
                      id="senderLine2"
                      type="text"
                      value={sender.address.line2}
                      onChange={(e) =>
                        setSender({
                          ...sender,
                          address: { ...sender.address, line2: e.target.value },
                        })
                      }
                    />
                  </div>
                </div>

                <div className="form-row">
                  <div className="form-group">
                    <label htmlFor="senderLandmark">{t('booking.landmark')}</label>
                    <input
                      id="senderLandmark"
                      type="text"
                      value={sender.address.landmark}
                      onChange={(e) =>
                        setSender({
                          ...sender,
                          address: { ...sender.address, landmark: e.target.value },
                        })
                      }
                    />
                  </div>
                  <div className="form-group">
                    <label htmlFor="senderCity">{t('booking.city')}</label>
                    <input
                      id="senderCity"
                      type="text"
                      value={sender.address.city}
                      onChange={(e) =>
                        setSender({
                          ...sender,
                          address: { ...sender.address, city: e.target.value },
                        })
                      }
                    />
                  </div>
                </div>

                <div className="three-col-grid">
                  <div className="form-group">
                    <label htmlFor="senderState">{t('booking.state')}</label>
                    <input
                      id="senderState"
                      type="text"
                      value={sender.address.state}
                      onChange={(e) =>
                        setSender({
                          ...sender,
                          address: { ...sender.address, state: e.target.value },
                        })
                      }
                    />
                  </div>
                  <div className="form-group">
                    <label htmlFor="senderPincode">{t('booking.pincode')}</label>
                    <input
                      id="senderPincode"
                      type="text"
                      maxLength="6"
                      value={sender.address.pincode}
                      onChange={(e) =>
                        setSender({
                          ...sender,
                          address: { ...sender.address, pincode: e.target.value },
                        })
                      }
                    />
                  </div>
                  <div className="form-group">
                    <label htmlFor="senderCountry">{t('booking.country')}</label>
                    <input id="senderCountry" type="text" value="India" readOnly />
                  </div>
                </div>
              </div>
            )}

            {/* Step 2: Receiver & Delivery Address */}
            {step === 2 && (
              <div className="form-stack" data-testid="booking-step-2">
                <h2>{t('booking.receiverSection')}</h2>

                {savedAddresses.filter((a) => a.addressType !== 'sender').length > 0 && (
                  <div className="form-group">
                    <label htmlFor="savedReceiverPicker">{t('customerAccount.pickSavedAddress')}</label>
                    <select
                      id="savedReceiverPicker"
                      defaultValue=""
                      onChange={(e) => {
                        const chosen = savedAddresses.find((a) => a._id === e.target.value);
                        if (!chosen) return;
                        setReceiver({
                          name: chosen.contactName,
                          phone: chosen.contactPhone,
                          email: chosen.contactEmail || '',
                          address: {
                            line1: chosen.line1 || '',
                            line2: chosen.line2 || '',
                            landmark: chosen.landmark || '',
                            city: chosen.city || '',
                            state: chosen.state || '',
                            pincode: chosen.pincode || '',
                            country: chosen.country || 'India',
                          },
                        });
                      }}
                    >
                      <option value="">— {t('customerAccount.addressesNav')} —</option>
                      {savedAddresses
                        .filter((a) => a.addressType !== 'sender')
                        .map((a) => (
                          <option key={a._id} value={a._id}>
                            {a.label}: {a.contactName} — {a.city} ({a.pincode})
                          </option>
                        ))}
                    </select>
                  </div>
                )}

                <div className="form-row">
                  <div className="form-group">
                    <label htmlFor="receiverName">{t('booking.fullName')}</label>
                    <input
                      id="receiverName"
                      type="text"
                      value={receiver.name}
                      onChange={(e) => setReceiver({ ...receiver, name: e.target.value })}
                    />
                  </div>
                  <div className="form-group">
                    <label htmlFor="receiverPhone">{t('booking.mobile')}</label>
                    <input
                      id="receiverPhone"
                      type="tel"
                      value={receiver.phone}
                      onChange={(e) => setReceiver({ ...receiver, phone: e.target.value })}
                      placeholder="10-digit mobile"
                    />
                  </div>
                </div>

                <div className="form-group">
                  <label htmlFor="receiverEmail">{t('booking.emailOptional')}</label>
                  <input
                    id="receiverEmail"
                    type="email"
                    value={receiver.email}
                    onChange={(e) => setReceiver({ ...receiver, email: e.target.value })}
                  />
                </div>

                <div className="form-row">
                  <div className="form-group">
                    <label htmlFor="receiverLine1">{t('booking.line1')}</label>
                    <input
                      id="receiverLine1"
                      type="text"
                      value={receiver.address.line1}
                      onChange={(e) =>
                        setReceiver({
                          ...receiver,
                          address: { ...receiver.address, line1: e.target.value },
                        })
                      }
                    />
                  </div>
                  <div className="form-group">
                    <label htmlFor="receiverLine2">{t('booking.line2')}</label>
                    <input
                      id="receiverLine2"
                      type="text"
                      value={receiver.address.line2}
                      onChange={(e) =>
                        setReceiver({
                          ...receiver,
                          address: { ...receiver.address, line2: e.target.value },
                        })
                      }
                    />
                  </div>
                </div>

                <div className="form-row">
                  <div className="form-group">
                    <label htmlFor="receiverLandmark">{t('booking.landmark')}</label>
                    <input
                      id="receiverLandmark"
                      type="text"
                      value={receiver.address.landmark}
                      onChange={(e) =>
                        setReceiver({
                          ...receiver,
                          address: { ...receiver.address, landmark: e.target.value },
                        })
                      }
                    />
                  </div>
                  <div className="form-group">
                    <label htmlFor="receiverCity">{t('booking.city')}</label>
                    <input
                      id="receiverCity"
                      type="text"
                      value={receiver.address.city}
                      onChange={(e) =>
                        setReceiver({
                          ...receiver,
                          address: { ...receiver.address, city: e.target.value },
                        })
                      }
                    />
                  </div>
                </div>

                <div className="three-col-grid">
                  <div className="form-group">
                    <label htmlFor="receiverState">{t('booking.state')}</label>
                    <input
                      id="receiverState"
                      type="text"
                      value={receiver.address.state}
                      onChange={(e) =>
                        setReceiver({
                          ...receiver,
                          address: { ...receiver.address, state: e.target.value },
                        })
                      }
                    />
                  </div>
                  <div className="form-group">
                    <label htmlFor="receiverPincode">{t('booking.pincode')}</label>
                    <input
                      id="receiverPincode"
                      type="text"
                      maxLength="6"
                      value={receiver.address.pincode}
                      onChange={(e) =>
                        setReceiver({
                          ...receiver,
                          address: { ...receiver.address, pincode: e.target.value },
                        })
                      }
                    />
                  </div>
                  <div className="form-group">
                    <label htmlFor="receiverCountry">{t('booking.country')}</label>
                    <input id="receiverCountry" type="text" value="India" readOnly />
                  </div>
                </div>
              </div>
            )}

            {/* Step 3: Parcel Category, Dimensions, Volumetric Weight & Instructions */}
            {step === 3 && (
              <div className="form-stack" data-testid="booking-step-3">
                <h2>{t('booking.step3')}</h2>

                <div className="form-row">
                  <div className="form-group">
                    <label htmlFor="parcelCategory">{t('booking.category')}</label>
                    <select
                      id="parcelCategory"
                      value={category}
                      onChange={(e) => setCategory(e.target.value)}
                    >
                      {CATEGORIES.map((cat) => (
                        <option key={cat} value={cat}>
                          {t(`booking.categories.${cat}`)}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="form-group">
                    <label htmlFor="weightKg">{t('booking.weight')}</label>
                    <input
                      id="weightKg"
                      type="number"
                      step="0.1"
                      min="0.1"
                      max="30"
                      value={weightKg}
                      onChange={(e) => setWeightKg(e.target.value)}
                      placeholder={t('booking.weightPlaceholder')}
                    />
                  </div>
                </div>

                <small className="muted-label">{t('booking.prohibitedNote')}</small>

                <div className="three-col-grid">
                  <div className="form-group">
                    <label htmlFor="lengthCm">{t('booking.lengthCm')}</label>
                    <input
                      id="lengthCm"
                      type="number"
                      min="1"
                      max="150"
                      value={dimensions.lengthCm}
                      onChange={(e) =>
                        setDimensions({ ...dimensions, lengthCm: e.target.value })
                      }
                    />
                  </div>
                  <div className="form-group">
                    <label htmlFor="widthCm">{t('booking.widthCm')}</label>
                    <input
                      id="widthCm"
                      type="number"
                      min="1"
                      max="150"
                      value={dimensions.widthCm}
                      onChange={(e) =>
                        setDimensions({ ...dimensions, widthCm: e.target.value })
                      }
                    />
                  </div>
                  <div className="form-group">
                    <label htmlFor="heightCm">{t('booking.heightCm')}</label>
                    <input
                      id="heightCm"
                      type="number"
                      min="1"
                      max="150"
                      value={dimensions.heightCm}
                      onChange={(e) =>
                        setDimensions({ ...dimensions, heightCm: e.target.value })
                      }
                    />
                  </div>
                </div>

                <small className="muted-label">{t('booking.measureHelp')}</small>

                <div className="estimate-box">
                  <div className="three-col-grid">
                    <div>
                      <small>{t('booking.actualWeightLabel')}</small>
                      <div>
                        <strong>{isWeightValid ? `${numericWeight} kg` : '--'}</strong>
                      </div>
                    </div>
                    <div>
                      <small>{t('booking.volumetricWeightLabel')}</small>
                      <div>
                        <strong>{areDimsValid ? `${volumetricWeightKg} kg` : '--'}</strong>
                      </div>
                    </div>
                    <div>
                      <small>{t('booking.chargeableWeightLabel')}</small>
                      <div>
                        <strong>{chargeableWeightKg > 0 ? `${chargeableWeightKg} kg` : '--'}</strong>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="form-group">
                  <label htmlFor="specialInstructions">{t('booking.instructionsLabel')}</label>
                  <textarea
                    id="specialInstructions"
                    rows="2"
                    maxLength="300"
                    value={specialInstructions}
                    onChange={(e) => setSpecialInstructions(e.target.value)}
                    placeholder={t('booking.instructionsPlaceholder')}
                  />
                </div>
              </div>
            )}

            {/* Step 4: Service Selection & Server-Calculated Pricing Breakdown */}
            {step === 4 && (
              <div className="form-stack" data-testid="booking-step-4">
                <h2>{t('booking.serviceType')}</h2>

                <div className="two-col-grid">
                  {['standard', 'express'].map((tier) => {
                    const opt = serverOptions?.[tier];
                    const isSelected = serviceType === tier;
                    return (
                      <button
                        key={tier}
                        type="button"
                        className={`card service-select-card ${isSelected ? 'selected' : ''}`}
                        onClick={() => setServiceType(tier)}
                        data-testid={`select-service-${tier}`}
                      >
                        <div className="page-header-row" style={{ width: '100%' }}>
                          <strong style={{ fontSize: '1.1rem', textTransform: 'capitalize' }}>
                            {tier}
                          </strong>
                          {tier === 'express' && <span className="express-tag">1.5×</span>}
                        </div>
                        <div className="charge-value" style={{ fontSize: '1.35rem', fontWeight: 700 }}>
                          ₹{opt?.totalCharge ?? (tier === 'express' ? clientExpTotal : clientStdTotal)}
                        </div>
                        <small className="muted-label">
                          {opt?.estimatedDelivery
                            ? `${opt.estimatedDelivery.minDays}–${opt.estimatedDelivery.maxDays} days (${opt.estimatedDelivery.minDate} to ${opt.estimatedDelivery.maxDate})`
                            : tier === 'express'
                              ? '1–2 days (estimate)'
                              : '3–5 days (estimate)'}
                        </small>
                      </button>
                    );
                  })}
                </div>

                <div className="estimate-box">
                  <h3 style={{ margin: '0 0 0.5rem' }}>{t('booking.priceBreakdown')}</h3>
                  <div className="breakdown-grid">
                    <span>{t('booking.applicableWeight')}</span>
                    <strong>
                      {activeEstimate?.chargeableWeightKg ?? chargeableWeightKg} kg
                    </strong>
                    <span>{t('booking.baseFixed')}</span>
                    <strong>₹{activeEstimate?.baseFixedCharge ?? clientBaseCharge}</strong>
                    <span>{t('booking.weightCharge')}</span>
                    <strong>₹{activeEstimate?.weightCharge ?? clientWeightCharge}</strong>
                    <span>{t('booking.expressAdj')}</span>
                    <strong>₹{activeEstimate?.expressSurcharge ?? 0}</strong>
                    <span>{t('booking.estimatedTotal')}</span>
                    <strong>₹{activeEstimate?.totalCharge ?? estimatedCharge}</strong>
                  </div>
                  <small style={{ marginTop: '0.5rem' }}>
                    {t('booking.estimateDisclaimer')} · {t('booking.formulaNote')}
                  </small>
                </div>
              </div>
            )}

            {/* Step 5: Responsive Premium Review, Payment Cards & Sticky Order Summary */}
            {step === 5 && (
              <div className="checkout-layout-grid" data-testid="booking-step-5">
                {/* Left Column: Shipment Summary + Accessible Payment Selection Cards + Policy */}
                <div className="checkout-main-col">
                  <div className="checkout-section-header">
                    <h2 style={{ margin: 0 }}>{t('phase16.checkoutTitle', 'Review & Payment')}</h2>
                    <p className="subtitle" style={{ marginTop: '0.2rem' }}>
                      {t(
                        'phase16.checkoutSubtitle',
                        'Verify your addresses, choose a payment method, and confirm your shipment.'
                      )}
                    </p>
                  </div>

                  <div className="two-col-grid">
                    <div className="checkout-address-card">
                      <h3>{t('booking.senderSection')}</h3>
                      <p className="subtitle">
                        <strong>{sender.name}</strong> · {sender.phone} · {sender.email}
                      </p>
                      <p className="subtitle">
                        {sender.address.line1}
                        {sender.address.line2 ? `, ${sender.address.line2}` : ''},{' '}
                        {sender.address.city}, {sender.address.state} - {sender.address.pincode}
                      </p>
                      <p className="subtitle">
                        <strong>{t('booking.originHub')}:</strong> {selectedHub?.name} (
                        {selectedHub?.city})
                      </p>
                    </div>

                    <div className="checkout-address-card">
                      <h3>{t('booking.receiverSection')}</h3>
                      <p className="subtitle">
                        <strong>{receiver.name}</strong> · {receiver.phone}
                        {receiver.email ? ` · ${receiver.email}` : ''}
                      </p>
                      <p className="subtitle">
                        {receiver.address.line1}
                        {receiver.address.line2 ? `, ${receiver.address.line2}` : ''},{' '}
                        {receiver.address.city}, {receiver.address.state} - {receiver.address.pincode}
                      </p>
                      {specialInstructions.trim() && (
                        <p className="subtitle">
                          <strong>{t('booking.instructionsLabel')}:</strong>{' '}
                          {specialInstructions.trim()}
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Accessible Payment Selection Radio Cards */}
                  <div className="checkout-payment-block" data-testid="payment-method-selector">
                    <div className="page-header-row" style={{ marginBottom: '0.75rem' }}>
                      <div>
                        <h3 id="checkout-payment-heading" style={{ margin: 0 }}>
                          {t('phase13.paymentMethodLabel', 'Select Payment Method')}
                        </h3>
                        <small className="muted-label">
                          {t(
                            'phase16.paymentHintSub',
                            'Choose prepaid test payment (sandbox verification) or pay in cash at delivery.'
                          )}
                        </small>
                      </div>
                      {financialConfig.isSandbox && (
                        <span className="pay-mode-tag pay-mode-sandbox">SANDBOX / TEST MODE</span>
                      )}
                    </div>

                    <div
                      role="radiogroup"
                      aria-labelledby="checkout-payment-heading"
                      className="payment-cards-grid"
                    >
                      {paymentOptions.map((opt, idx) => {
                        const isSelected = paymentMethod === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            role="radio"
                            aria-checked={isSelected}
                            tabIndex={isSelected ? 0 : -1}
                            disabled={opt.disabled}
                            onClick={() => !opt.disabled && setPaymentMethod(opt.id)}
                            onKeyDown={(e) => handlePaymentRadioKeyDown(e, idx)}
                            className={`payment-option-card${isSelected ? ' is-selected' : ''}${
                              opt.group === 'cod' ? ' is-cod-card' : ''
                            }`}
                            data-testid={`pay-method-${opt.id}`}
                          >
                            <span
                              className={`payment-radio-dot${isSelected ? ' checked' : ''}`}
                              aria-hidden="true"
                            />
                            <span className="payment-option-icon" aria-hidden="true">
                              <PaymentMethodIcon method={opt.id} size={22} />
                            </span>
                            <span className="payment-option-body">
                              <span className="payment-option-top">
                                <strong className="payment-option-name">{opt.name}</strong>
                                <span
                                  className={`pay-mode-tag ${
                                    opt.group === 'cod' ? 'pay-mode-cod' : 'pay-mode-sandbox'
                                  }`}
                                >
                                  {opt.badge}
                                </span>
                              </span>
                              <span className="payment-option-sub">
                                {opt.disabled && opt.disabledReason ? opt.disabledReason : opt.subtitle}
                              </span>
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Cancellation & Refund Policy Information Panel */}
                  <div className="checkout-policy-panel" data-testid="cancellation-policy-panel">
                    <div className="checkout-policy-top">
                      <span className="checkout-policy-icon" aria-hidden="true">
                        <PaymentMethodIcon method="shield" size={20} />
                      </span>
                      <div className="checkout-policy-copy">
                        <strong>
                          {t('phase16.policyTitle', 'Cancellation & Refund Policy')}
                        </strong>
                        <p className="subtitle" style={{ marginTop: '0.2rem' }}>
                          {t(
                            'phase16.policySummaryPrepaidCod',
                            'Prepaid bookings qualify for a 100% full refund if cancelled before transit pickup. Cancelled uncollected COD bookings incur zero monetary charge.'
                          )}
                        </p>
                      </div>
                      <button
                        type="button"
                        className="btn btn-outline btn-xs"
                        aria-expanded={policyExpanded}
                        onClick={() => setPolicyExpanded((v) => !v)}
                        data-testid="toggle-policy-details-btn"
                      >
                        {policyExpanded
                          ? t('phase16.hideDetails', 'Hide details')
                          : t('phase16.viewPolicyDetails', 'View rules')}
                      </button>
                    </div>
                    {policyExpanded && (
                      <div className="checkout-policy-expanded">
                        <ul>
                          <li>
                            <strong>{t('phase16.policyPrepaidRuleLabel', 'Prepaid Online Methods')}:</strong>{' '}
                            {financialConfig.refundPolicySummary ||
                              t(
                                'phase16.policyPrepaidRuleDesc',
                                'Full refund upon eligible cancellation before pickup or agent-approved refund review.'
                              )}
                          </li>
                          <li>
                            <strong>{t('phase16.policyCodRuleLabel', 'Cash on Delivery (COD)')}:</strong>{' '}
                            {t(
                              'phase16.policyCodRuleDesc',
                              'No advance payment is collected at booking. Shipments up to ₹15,000 qualify for COD dispatch immediately.'
                            )}
                          </li>
                          <li>
                            <strong>{t('phase16.policySandboxRuleLabel', 'Sandbox Verification')}:</strong>{' '}
                            {t(
                              'phase16.policySandboxRuleDesc',
                              'Test payments authorize via server-side HMAC verification without charging any real bank account or card.'
                            )}
                          </li>
                        </ul>
                      </div>
                    )}
                  </div>
                </div>

                {/* Right Column: Sticky Authoritative Order Summary + Dynamic CTA */}
                <aside className="checkout-summary-col" aria-label="Order Summary">
                  <div className="checkout-order-summary" data-testid="checkout-order-summary">
                    <h3 className="order-summary-title">
                      {t('phase16.orderSummaryTitle', 'Order Summary')}
                    </h3>

                    <dl className="order-summary-rows">
                      <div className="summary-row">
                        <dt>{t('booking.category')}</dt>
                        <dd>{t(`booking.categories.${category}`)}</dd>
                      </div>
                      <div className="summary-row">
                        <dt>{t('booking.actualWeightLabel')}</dt>
                        <dd>{numericWeight} kg</dd>
                      </div>
                      <div className="summary-row">
                        <dt>{t('booking.volumetricWeightLabel')}</dt>
                        <dd>
                          {activeEstimate?.volumetricWeightKg ?? volumetricWeightKg} kg (
                          {dimensions.lengthCm}×{dimensions.widthCm}×{dimensions.heightCm} cm)
                        </dd>
                      </div>
                      <div className="summary-row">
                        <dt>{t('booking.chargeableWeightLabel')}</dt>
                        <dd>
                          <strong>{activeEstimate?.chargeableWeightKg ?? chargeableWeightKg} kg</strong>
                        </dd>
                      </div>
                      <div className="summary-row">
                        <dt>{t('booking.serviceLabel')}</dt>
                        <dd style={{ textTransform: 'capitalize' }}>
                          {serviceType}
                          {activeEstimate?.estimatedDelivery?.minDate && (
                            <div className="muted-label">
                              {activeEstimate.estimatedDelivery.minDate} –{' '}
                              {activeEstimate.estimatedDelivery.maxDate}
                            </div>
                          )}
                        </dd>
                      </div>
                    </dl>

                    <hr className="summary-divider" />

                    <dl className="order-summary-rows">
                      <div className="summary-row">
                        <dt>{t('booking.baseFixed')}</dt>
                        <dd>₹{activeEstimate?.baseFixedCharge ?? 50}</dd>
                      </div>
                      <div className="summary-row">
                        <dt>{t('booking.weightCharge')}</dt>
                        <dd>₹{activeEstimate?.weightCharge ?? clientWeightCharge}</dd>
                      </div>
                      {Number(activeEstimate?.expressSurcharge || 0) > 0 && (
                        <div className="summary-row">
                          <dt>{t('booking.expressAdj')}</dt>
                          <dd>₹{activeEstimate.expressSurcharge}</dd>
                        </div>
                      )}
                      {Number(financialConfig.taxRatePercent || 0) > 0 && (
                        <div className="summary-row">
                          <dt>{t('phase16.taxesLabel', 'Applicable Taxes')}</dt>
                          <dd>{financialConfig.taxRatePercent}%</dd>
                        </div>
                      )}
                      {Number(activeEstimate?.discount || 0) > 0 && (
                        <div className="summary-row">
                          <dt>{t('phase16.discountLabel', 'Discount')}</dt>
                          <dd>-₹{activeEstimate.discount}</dd>
                        </div>
                      )}
                      {Number(activeEstimate?.additionalCharges || 0) > 0 && (
                        <div className="summary-row">
                          <dt>{t('phase16.additionalLabel', 'Additional Charges')}</dt>
                          <dd>₹{activeEstimate.additionalCharges}</dd>
                        </div>
                      )}
                    </dl>

                    <div className="order-total-box">
                      <div>
                        <span className="order-total-label">
                          {paymentMethod === 'cod'
                            ? t('phase16.payableOnDeliveryTotal', 'Payable on Delivery')
                            : t('phase16.finalPayableLabel', 'Final Payable Amount')}
                        </span>
                        <div className="muted-label" style={{ fontSize: '0.76rem' }}>
                          {Number(financialConfig.taxRatePercent || 0) === 0
                            ? t('phase16.serverAuthoritativeNonGst', 'Server-calculated · Non-GST rate')
                            : t('phase16.serverAuthoritativeTaxed', 'Server-calculated inclusive of configured tax')}
                        </div>
                      </div>
                      <strong className="order-total-value" data-testid="summary-final-amount">
                        ₹{payablePreviewRupees}
                      </strong>
                    </div>

                    <button
                      type="button"
                      className="btn btn-primary btn-block checkout-cta-btn"
                      onClick={handleConfirmBooking}
                      disabled={submitting}
                      data-testid="confirm-booking-btn"
                    >
                      {submitting ? (
                        <span className="btn-spinner-inline">
                          <span className="inline-spinner" aria-hidden="true" />
                          <span>{t('booking.submitting')}</span>
                        </span>
                      ) : paymentMethod === 'cod' ? (
                        t('phase16.confirmCodBtn', {
                          amount: payablePreviewRupees,
                          defaultValue: `Confirm COD Booking — ₹${payablePreviewRupees} on Delivery`,
                        })
                      ) : (
                        t('phase16.continueTestPayBtn', {
                          amount: payablePreviewRupees,
                          defaultValue: `Continue to Test Payment — ₹${payablePreviewRupees}`,
                        })
                      )}
                    </button>

                    <button
                      type="button"
                      className="btn btn-outline btn-block btn-sm"
                      style={{ marginTop: '0.55rem' }}
                      onClick={() => {
                        setStepError('');
                        setStep((s) => s - 1);
                      }}
                      disabled={submitting}
                      data-testid="checkout-back-btn"
                    >
                      {t('common.back')}
                    </button>
                  </div>
                </aside>
              </div>
            )}

            {/* Wizard Navigation Buttons (Steps 1–4; Step 5 CTA lives in Order Summary) */}
            {step < 5 && (
              <div className="wizard-actions">
                {step > 1 ? (
                  <button
                    type="button"
                    className="btn btn-outline"
                    onClick={() => {
                      setStepError('');
                      setStep((s) => s - 1);
                    }}
                    disabled={estimating}
                  >
                    {t('common.back')}
                  </button>
                ) : (
                  <span />
                )}

                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={handleNext}
                  disabled={estimating}
                >
                  {estimating ? t('common.pleaseWait') : t('common.next')}
                </button>
              </div>
            )}
          </div>
        )}
      </section>
    </DashboardLayout>
  );
}

export default BookParcelPage;
