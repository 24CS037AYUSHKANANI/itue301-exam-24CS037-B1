const crypto = require('crypto');
const mongoose = require('mongoose');
const Parcel = require('../models/Parcel');
const PaymentTransaction = require('../models/PaymentTransaction');
const RefundTransaction = require('../models/RefundTransaction');
const { FINANCIAL_POLICY, getPaymentProviderMode } = require('../config/financialConfig');
const { createNotification } = require('../utils/notificationHelper');
const { recordFinancialAudit } = require('../utils/financialAuditHelper');
const {
  createGatewayOrder,
  issueSandboxAuthorization,
  verifyProviderPayment,
  verifyWebhookRawSignature,
} = require('../services/paymentProvider');

const ONLINE_METHODS = ['upi', 'debit_card', 'credit_card', 'net_banking'];
const ALL_METHODS = [...ONLINE_METHODS, 'cod'];

function generateTxRef(prefix = 'TXN') {
  return `${prefix}-${Date.now()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

function computeAuthoritativeOrderPaise(parcel) {
  const pb = parcel.pricingBreakdown || {};
  const baseFixedPaise = Math.round(Number(pb.baseFixedCharge ?? 50) * 100);
  const weightChargePaise = Math.round(Number(pb.weightCharge ?? 0) * 100);
  const expressSurchargePaise = Math.round(Number(pb.expressSurcharge ?? 0) * 100);
  const subtotalPaise = Math.max(0, Math.round(Number(parcel.charge || 0) * 100));
  const taxPaise =
    FINANCIAL_POLICY.taxRatePercent > 0
      ? Math.round((subtotalPaise * FINANCIAL_POLICY.taxRatePercent) / 100)
      : 0;
  const totalPayablePaise = subtotalPaise + taxPaise;

  return {
    baseFixedPaise,
    weightChargePaise,
    expressSurchargePaise,
    additionalChargePaise: 0,
    discountPaise: 0,
    taxPaise,
    totalPayablePaise,
    taxLabel:
      FINANCIAL_POLICY.taxRatePercent > 0
        ? `Tax (${FINANCIAL_POLICY.taxRatePercent}%)`
        : 'Not Applied (Non-GST Rate)',
  };
}

/**
 * Shared atomic finalization after cryptographic payment verification (checkout OR webhook).
 */
async function finalizeVerifiedPayment({
  txDoc,
  providerPaymentId,
  signatureVerified = false,
  webhookVerified = false,
  actor = null,
  actorRole = 'customer',
}) {
  const now = new Date();

  const updatedTx = await PaymentTransaction.findOneAndUpdate(
    {
      _id: txDoc._id,
      status: { $in: ['pending', 'processing', 'failed'] },
    },
    {
      $set: {
        status: 'paid',
        providerPaymentId,
        signatureVerified: signatureVerified || txDoc.signatureVerified,
        webhookVerified: webhookVerified || txDoc.webhookVerified,
        paidAt: now,
        failureReason: '',
      },
      $push: {
        attemptHistory: {
          attemptNumber: (txDoc.attemptHistory?.length || 0) + 1,
          paymentMethod: txDoc.paymentMethod,
          status: 'paid',
          providerPaymentId,
          failureReason: '',
          timestamp: now,
        },
      },
    },
    { new: true }
  );

  if (!updatedTx) {
    // Already finalized concurrently -> idempotent safe return
    const latest = await PaymentTransaction.findById(txDoc._id).lean();
    return { alreadyPaid: latest?.status === 'paid', transaction: latest };
  }

  const updatedParcel = await Parcel.findByIdAndUpdate(
    txDoc.parcelId,
    {
      $set: {
        paymentMethod: updatedTx.paymentMethod,
        paymentStatus: 'paid',
        payableAmountPaise: updatedTx.amountPaise,
        paidAmountPaise: updatedTx.amountPaise,
        activePaymentId: updatedTx._id,
        paidAt: now,
      },
    },
    { new: true }
  ).lean();

  await Promise.all([
    recordFinancialAudit({
      actor,
      actorRole,
      action: 'payment_confirmed',
      entityType: 'payment',
      entityId: updatedTx._id,
      trackingId: updatedTx.trackingId,
      amountPaise: updatedTx.amountPaise,
      previousState: { status: txDoc.status },
      newState: { status: 'paid', providerPaymentId, isSandbox: updatedTx.isSandbox },
      reason: updatedTx.isSandbox
        ? 'Verified sandbox checkout payment.'
        : 'Verified payment gateway transaction.',
    }),
    createNotification({
      userId: updatedTx.customerId,
      type: 'payment',
      category: 'payment',
      title: `Payment Successful: ${updatedTx.trackingId}`,
      message: `Your ${updatedTx.isSandbox ? 'SANDBOX TEST ' : ''}payment of ₹${(
        updatedTx.amountPaise / 100
      ).toFixed(2)} (${updatedTx.transactionRef}) via ${updatedTx.paymentMethod.toUpperCase()} has been confirmed.`,
      parcelId: updatedTx.parcelId,
      trackingId: updatedTx.trackingId,
      actionUrl: '/customer/payments',
      idempotencyKey: `pay_paid_${updatedTx._id}`,
    }),
  ]);

  return { alreadyPaid: false, transaction: updatedTx, parcel: updatedParcel };
}

async function createOrRecoverPaymentSession(req, res, next) {
  try {
    const { parcelId, paymentMethod } = req.body;
    if (!parcelId || !mongoose.Types.ObjectId.isValid(parcelId)) {
      return res.status(400).json({ success: false, message: 'Valid parcelId is required.' });
    }
    if (!ONLINE_METHODS.includes(paymentMethod)) {
      return res.status(400).json({
        success: false,
        message: 'Checkout session requires an online payment method (upi, debit_card, credit_card, net_banking).',
      });
    }

    const parcel = await Parcel.findById(parcelId);
    if (!parcel) {
      return res.status(404).json({ success: false, message: 'Parcel not found.' });
    }
    if (parcel.customerId.toString() !== req.user.id) {
      return res.status(403).json({
        success: false,
        message: 'Forbidden: you can only create payment sessions for your own bookings.',
      });
    }
    if (parcel.status === 'cancelled') {
      return res.status(400).json({
        success: false,
        message: 'Cannot pay for a cancelled parcel.',
      });
    }
    if (parcel.paymentStatus === 'paid') {
      return res.status(409).json({
        success: false,
        message: 'This parcel booking has already been paid.',
      });
    }

    const now = new Date();
    // Safe session recovery: reuse valid non-expired pending/processing session if present
    const existingActive = await PaymentTransaction.findOne({
      parcelId: parcel._id,
      customerId: req.user.id,
      status: { $in: ['pending', 'processing'] },
      expiresAt: { $gt: now },
    }).sort({ createdAt: -1 });

    if (existingActive) {
      if (existingActive.paymentMethod !== paymentMethod) {
        existingActive.paymentMethod = paymentMethod;
        await existingActive.save();
      }
      return res.status(200).json({
        success: true,
        recovered: true,
        providerMode: getPaymentProviderMode(),
        payment: existingActive,
      });
    }

    // Expire any stale overdue pending transactions for this parcel cleanly
    await PaymentTransaction.updateMany(
      {
        parcelId: parcel._id,
        status: { $in: ['pending', 'processing'] },
        expiresAt: { $lte: now },
      },
      { $set: { status: 'expired', failureReason: 'Checkout session expired.' } }
    );

    const breakdown = computeAuthoritativeOrderPaise(parcel);
    const txRef = generateTxRef('TXN');
    const gw = await createGatewayOrder({
      transactionRef: txRef,
      amountPaise: breakdown.totalPayablePaise,
      currency: FINANCIAL_POLICY.currency,
      receiptNote: `Parcel ${parcel.trackingId}`,
    });

    const txDoc = await PaymentTransaction.create({
      transactionRef: txRef,
      parcelId: parcel._id,
      trackingId: parcel.trackingId,
      customerId: req.user.id,
      provider: gw.provider,
      isSandbox: gw.isSandbox,
      providerOrderId: gw.providerOrderId,
      paymentMethod,
      currency: FINANCIAL_POLICY.currency,
      amountPaise: breakdown.totalPayablePaise,
      breakdownSnapshot: breakdown,
      status: 'pending',
      expiresAt: new Date(now.getTime() + FINANCIAL_POLICY.paymentSessionTtlMs),
      idempotencyKey: `sess_${parcel._id}_${now.getTime()}`,
    });

    await Parcel.findByIdAndUpdate(parcel._id, {
      $set: {
        paymentMethod,
        paymentStatus: 'pending',
        payableAmountPaise: breakdown.totalPayablePaise,
        activePaymentId: txDoc._id,
      },
    });

    await recordFinancialAudit({
      actor: req.user,
      action: 'payment_created',
      entityType: 'payment',
      entityId: txDoc._id,
      trackingId: parcel.trackingId,
      amountPaise: txDoc.amountPaise,
      newState: {
        transactionRef: txDoc.transactionRef,
        provider: txDoc.provider,
        paymentMethod,
        isSandbox: txDoc.isSandbox,
      },
    });

    return res.status(201).json({
      success: true,
      recovered: false,
      providerMode: getPaymentProviderMode(),
      payment: txDoc,
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * Sandbox Checkout Simulation Endpoint (explicitly rejected when live gateway mode is active).
 * Executes authentic HMAC authorization or controlled payment failure safely in DB.
 */
async function executeSandboxPaymentOutcome(req, res, next) {
  try {
    if (getPaymentProviderMode() !== 'sandbox') {
      return res.status(403).json({
        success: false,
        message: 'Sandbox simulation endpoint is disabled in live payment gateway mode.',
      });
    }

    const { outcome, failureReason } = req.body;
    if (!['success', 'fail', 'cancel'].includes(outcome)) {
      return res.status(400).json({
        success: false,
        message: "outcome must be 'success', 'fail', or 'cancel'.",
      });
    }

    const tx = await PaymentTransaction.findById(req.params.id);
    if (!tx) {
      return res.status(404).json({ success: false, message: 'Payment transaction not found.' });
    }
    if (tx.customerId.toString() !== req.user.id) {
      return res.status(403).json({ success: false, message: 'Forbidden: payment belongs to another customer.' });
    }
    if (tx.status === 'paid') {
      return res.status(409).json({ success: false, message: 'Payment has already been verified and paid.' });
    }
    if (tx.expiresAt && new Date(tx.expiresAt).getTime() <= Date.now()) {
      await PaymentTransaction.findByIdAndUpdate(tx._id, {
        $set: { status: 'expired', failureReason: 'Checkout session expired.' },
      });
      return res.status(400).json({
        success: false,
        message: 'Payment session expired. Please retry to start a new session.',
      });
    }

    if (outcome === 'fail' || outcome === 'cancel') {
      const isCancel = outcome === 'cancel';
      const defaultMsg = isCancel
        ? 'Sandbox checkout session was cancelled by customer.'
        : 'Sandbox payment authorization declined by user/bank simulator.';
      const cleanFail = String(failureReason || defaultMsg)
        .replace(/[<>]/g, '')
        .trim()
        .slice(0, 250);
      const nextStatus = isCancel ? 'cancelled' : 'failed';
      const now = new Date();
      const updated = await PaymentTransaction.findOneAndUpdate(
        { _id: tx._id, status: { $in: ['pending', 'processing'] } },
        {
          $set: {
            status: nextStatus,
            failureReason: cleanFail,
            ...(isCancel ? { cancelledAt: now } : {}),
          },
          $push: {
            attemptHistory: {
              attemptNumber: (tx.attemptHistory?.length || 0) + 1,
              paymentMethod: tx.paymentMethod,
              status: nextStatus,
              failureReason: cleanFail,
              timestamp: now,
            },
          },
        },
        { new: true }
      );
      if (!updated) {
        return res.status(409).json({
          success: false,
          message: 'Payment session state already changed. Please refresh and retry if eligible.',
        });
      }
      const updatedParcel = await Parcel.findByIdAndUpdate(
        tx.parcelId,
        { $set: { paymentStatus: nextStatus } },
        { new: true }
      ).lean();
      await Promise.all([
        recordFinancialAudit({
          actor: req.user,
          action: isCancel ? 'payment_cancelled' : 'payment_failed',
          entityType: 'payment',
          entityId: tx._id,
          trackingId: tx.trackingId,
          amountPaise: tx.amountPaise,
          previousState: { status: tx.status },
          newState: { status: nextStatus },
          reason: cleanFail,
        }),
        createNotification({
          userId: req.user.id,
          type: 'payment',
          category: 'payment',
          title: `${isCancel ? 'Payment Cancelled' : 'Payment Failed'}: ${tx.trackingId}`,
          message: `SANDBOX payment attempt of ₹${(tx.amountPaise / 100).toFixed(2)} ${isCancel ? 'was cancelled' : `failed: ${cleanFail}`}. You can safely retry from My Payments.`,
          parcelId: tx.parcelId,
          trackingId: tx.trackingId,
          actionUrl: '/customer/payments',
          idempotencyKey: `pay_${nextStatus}_${tx._id}_${tx.retryCount}_${tx.attemptHistory?.length || 0}`,
        }),
      ]);

      return res.status(200).json({
        success: false,
        cancelled: isCancel,
        sandboxSimulated: true,
        message: cleanFail,
        payment: updated,
        parcel: updatedParcel,
      });
    }

    // Generate server-signed sandbox authorization & run identical verification pipeline
    const auth = issueSandboxAuthorization({ orderId: tx.providerOrderId });
    const check = await verifyProviderPayment({
      orderId: tx.providerOrderId,
      paymentId: auth.providerPaymentId,
      signature: auth.signature,
      expectedAmountPaise: tx.amountPaise,
      currency: tx.currency,
    });
    if (!check.valid) {
      return res.status(400).json({ success: false, message: check.reason });
    }

    const result = await finalizeVerifiedPayment({
      txDoc: tx,
      providerPaymentId: auth.providerPaymentId,
      signatureVerified: true,
      actor: req.user,
      actorRole: 'customer',
    });

    return res.status(200).json({
      success: true,
      sandboxSimulated: true,
      message: `SANDBOX TEST payment confirmed (${result.transaction.transactionRef}).`,
      payment: result.transaction,
      parcel: result.parcel,
    });
  } catch (err) {
    return next(err);
  }
}

async function verifyPaymentConfirmation(req, res, next) {
  try {
    const { orderId, paymentId, signature, amountPaise, currency } = req.body;
    const tx = await PaymentTransaction.findById(req.params.id);
    if (!tx) {
      return res.status(404).json({ success: false, message: 'Payment transaction not found.' });
    }
    if (tx.customerId.toString() !== req.user.id) {
      return res.status(403).json({
        success: false,
        message: 'Forbidden: you are not authorized to verify this payment.',
      });
    }

    if (tx.status === 'paid') {
      return res.status(200).json({
        success: true,
        duplicateCallback: true,
        message: 'Payment was already verified previously.',
        payment: tx,
      });
    }

    if (orderId && String(orderId) !== String(tx.providerOrderId)) {
      return res.status(400).json({ success: false, message: 'Order ID mismatch.' });
    }
    if (amountPaise !== undefined && Number(amountPaise) !== Number(tx.amountPaise)) {
      return res.status(400).json({
        success: false,
        message: 'Amount mismatch detected against server-calculated payable amount.',
      });
    }
    if (currency && String(currency).toUpperCase() !== String(tx.currency).toUpperCase()) {
      return res.status(400).json({ success: false, message: 'Currency mismatch.' });
    }
    if (tx.expiresAt && new Date(tx.expiresAt).getTime() <= Date.now()) {
      return res.status(400).json({ success: false, message: 'Payment session expired.' });
    }

    const check = await verifyProviderPayment({
      orderId: tx.providerOrderId,
      paymentId,
      signature,
      expectedAmountPaise: tx.amountPaise,
      currency: tx.currency,
    });

    if (!check.valid) {
      await recordFinancialAudit({
        actor: req.user,
        action: 'payment_failed',
        entityType: 'payment',
        entityId: tx._id,
        trackingId: tx.trackingId,
        amountPaise: tx.amountPaise,
        reason: check.reason,
        metadata: { rejectedVerification: true },
      });
      return res.status(400).json({
        success: false,
        message: check.reason,
      });
    }

    const result = await finalizeVerifiedPayment({
      txDoc: tx,
      providerPaymentId: paymentId,
      signatureVerified: true,
      actor: req.user,
      actorRole: 'customer',
    });

    return res.status(200).json({
      success: true,
      alreadyPaid: result.alreadyPaid,
      message: 'Payment verified and recorded successfully.',
      payment: result.transaction,
      parcel: result.parcel,
    });
  } catch (err) {
    return next(err);
  }
}

async function retryPaymentTransaction(req, res, next) {
  try {
    const tx = await PaymentTransaction.findById(req.params.id);
    if (!tx) {
      return res.status(404).json({ success: false, message: 'Payment transaction not found.' });
    }
    if (tx.customerId.toString() !== req.user.id) {
      return res.status(403).json({ success: false, message: 'Forbidden: access denied.' });
    }
    if (!['failed', 'expired', 'pending', 'cancelled'].includes(tx.status)) {
      return res.status(400).json({
        success: false,
        message: `Cannot retry a transaction in '${tx.status}' state.`,
      });
    }

    const parcel = await Parcel.findById(tx.parcelId);
    if (!parcel || parcel.status === 'cancelled' || parcel.paymentStatus === 'paid') {
      return res.status(400).json({
        success: false,
        message: 'Parcel is cancelled or already paid.',
      });
    }

    const gw = await createGatewayOrder({
      transactionRef: tx.transactionRef,
      amountPaise: tx.amountPaise,
      currency: tx.currency,
      receiptNote: `Retry Parcel ${parcel.trackingId}`,
    });

    const now = new Date();
    const nextMethod = ONLINE_METHODS.includes(req.body?.paymentMethod)
      ? req.body.paymentMethod
      : tx.paymentMethod;

    const updated = await PaymentTransaction.findOneAndUpdate(
      { _id: tx._id, status: { $in: ['failed', 'expired', 'pending', 'cancelled'] } },
      {
        $set: {
          status: 'pending',
          paymentMethod: nextMethod,
          provider: gw.provider,
          isSandbox: gw.isSandbox,
          providerOrderId: gw.providerOrderId,
          expiresAt: new Date(now.getTime() + FINANCIAL_POLICY.paymentSessionTtlMs),
          failureReason: '',
        },
        $inc: { retryCount: 1 },
      },
      { new: true }
    );

    await Parcel.findByIdAndUpdate(parcel._id, {
      $set: { paymentMethod: nextMethod, paymentStatus: 'pending' },
    });

    await recordFinancialAudit({
      actor: req.user,
      action: 'payment_retried',
      entityType: 'payment',
      entityId: updated._id,
      trackingId: updated.trackingId,
      amountPaise: updated.amountPaise,
      previousState: { status: tx.status },
      newState: { status: 'pending', retryCount: updated.retryCount, paymentMethod: nextMethod },
    });

    return res.status(200).json({
      success: true,
      message: 'Payment session refreshed for retry.',
      payment: updated,
    });
  } catch (err) {
    return next(err);
  }
}

async function handlePaymentWebhook(req, res) {
  try {
    const signatureHeader =
      req.headers['x-razorpay-signature'] || req.headers['x-swiftparcel-signature'] || '';
    const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.from(JSON.stringify(req.body || {}));

    if (!verifyWebhookRawSignature(rawBody, signatureHeader)) {
      await recordFinancialAudit({
        actorRole: 'webhook',
        action: 'webhook_rejected',
        entityType: 'payment',
        entityId: 'webhook_invalid_signature',
        reason: 'Invalid HMAC signature on payment webhook payload.',
      });
      return res.status(400).json({ success: false, message: 'Invalid webhook signature.' });
    }

    const payload = JSON.parse(rawBody.toString('utf8'));
    const event = String(payload.event || '');
    const orderId = payload?.payload?.payment?.entity?.order_id || payload?.orderId;
    const paymentId = payload?.payload?.payment?.entity?.id || payload?.paymentId;
    const amount = payload?.payload?.payment?.entity?.amount ?? payload?.amountPaise;

    const tx = await PaymentTransaction.findOne({ providerOrderId: orderId });
    if (!tx) {
      return res.status(200).json({ success: true, ignored: true, message: 'Order not matched.' });
    }

    if (event === 'payment.captured') {
      if (amount !== undefined && Number(amount) !== Number(tx.amountPaise)) {
        return res.status(400).json({ success: false, message: 'Webhook amount mismatch.' });
      }
      const resFin = await finalizeVerifiedPayment({
        txDoc: tx,
        providerPaymentId: paymentId,
        webhookVerified: true,
        actorRole: 'webhook',
      });
      await recordFinancialAudit({
        actorRole: 'webhook',
        action: 'webhook_verified',
        entityType: 'payment',
        entityId: tx._id,
        trackingId: tx.trackingId,
        amountPaise: tx.amountPaise,
        newState: { event, alreadyPaid: resFin.alreadyPaid },
      });
      return res.status(200).json({ success: true, alreadyProcessed: resFin.alreadyPaid });
    }

    if (event === 'payment.failed') {
      const reason = String(payload?.payload?.payment?.entity?.error_description || 'Webhook failed').slice(0, 250);
      await PaymentTransaction.findOneAndUpdate(
        { _id: tx._id, status: { $in: ['pending', 'processing'] } },
        { $set: { status: 'failed', failureReason: reason, webhookVerified: true } }
      );
      await Parcel.findOneAndUpdate(
        { _id: tx.parcelId, paymentStatus: { $ne: 'paid' } },
        { $set: { paymentStatus: 'failed' } }
      );
    }

    return res.status(200).json({ success: true });
  } catch (err) {
    return res.status(400).json({ success: false, message: err.message || 'Webhook error.' });
  }
}

async function getMyPaymentHistory(req, res, next) {
  try {
    const custObjectId = new mongoose.Types.ObjectId(req.user.id);
    const { search, paymentMethod, status, dateFrom, dateTo, sort } = req.query;
    const query = { customerId: custObjectId };

    if (paymentMethod && ALL_METHODS.includes(paymentMethod)) query.paymentMethod = paymentMethod;
    if (status && status !== 'All') query.status = status;
    if (search && String(search).trim()) {
      const rx = new RegExp(String(search).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      query.$or = [{ transactionRef: rx }, { trackingId: rx }, { providerOrderId: rx }];
    }
    if (dateFrom || dateTo) {
      query.createdAt = {};
      if (dateFrom) {
        const s = new Date(`${dateFrom}T00:00:00+05:30`);
        if (!Number.isNaN(s.getTime())) query.createdAt.$gte = s;
      }
      if (dateTo) {
        const e = new Date(`${dateTo}T23:59:59.999+05:30`);
        if (!Number.isNaN(e.getTime())) query.createdAt.$lte = e;
      }
      if (Object.keys(query.createdAt).length === 0) delete query.createdAt;
    }

    const sortMap = {
      newest: { createdAt: -1 },
      oldest: { createdAt: 1 },
      amount_desc: { amountPaise: -1, createdAt: -1 },
      amount_asc: { amountPaise: 1, createdAt: -1 },
    };
    const sortSpec = sortMap[sort] || { createdAt: -1 };
    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const limit = Math.min(50, Math.max(1, Number.parseInt(req.query.limit, 10) || 10));

    const [rows, total, allCustomerTx, codOutstandingAgg, refundCompletedAgg] = await Promise.all([
      PaymentTransaction.find(query)
        .sort(sortSpec)
        .skip((page - 1) * limit)
        .limit(limit)
        .populate('parcelId', 'trackingId status destinationCity paymentStatus codCollectionStatus')
        .lean(),
      PaymentTransaction.countDocuments(query),
      PaymentTransaction.aggregate([
        { $match: { customerId: custObjectId } },
        {
          $group: {
            _id: '$status',
            count: { $sum: 1 },
            amountPaise: { $sum: '$amountPaise' },
          },
        },
      ]),
      Parcel.aggregate([
        {
          $match: {
            customerId: custObjectId,
            paymentMethod: 'cod',
            paymentStatus: 'cod_pending',
            status: { $ne: 'cancelled' },
          },
        },
        { $group: { _id: null, totalPaise: { $sum: '$payableAmountPaise' } } },
      ]),
      RefundTransaction.aggregate([
        { $match: { customerId: custObjectId, status: 'completed' } },
        { $group: { _id: null, totalPaise: { $sum: '$approvedAmountPaise' } } },
      ]),
    ]);

    const summaryPaise = {
      paidPaise: 0,
      successfulCount: 0,
      pendingCount: 0,
      failedCount: 0,
      refundedPaise: refundCompletedAgg[0]?.totalPaise || 0,
      outstandingCodPaise: codOutstandingAgg[0]?.totalPaise || 0,
    };

    for (const g of allCustomerTx) {
      if (['paid', 'refund_pending', 'partially_refunded', 'refunded'].includes(g._id)) {
        summaryPaise.paidPaise += g.amountPaise;
        summaryPaise.successfulCount += g.count;
      } else if (['pending', 'processing', 'cod_pending'].includes(g._id)) {
        summaryPaise.pendingCount += g.count;
      } else if (['failed', 'expired'].includes(g._id)) {
        summaryPaise.failedCount += g.count;
      }
    }

    const txIds = rows.map((r) => r._id);
    const refunds = txIds.length
      ? await RefundTransaction.find({ paymentTransactionId: { $in: txIds } }).lean()
      : [];
    const refundMap = new Map();
    for (const rf of refunds) {
      refundMap.set(String(rf.paymentTransactionId), rf);
    }

    return res.status(200).json({
      success: true,
      providerMode: getPaymentProviderMode(),
      summary: {
        totalPaidRupees: Number((summaryPaise.paidPaise / 100).toFixed(2)),
        successfulCount: summaryPaise.successfulCount,
        pendingCount: summaryPaise.pendingCount,
        failedCount: summaryPaise.failedCount,
        totalRefundsRupees: Number((summaryPaise.refundedPaise / 100).toFixed(2)),
        outstandingCodRupees: Number((summaryPaise.outstandingCodPaise / 100).toFixed(2)),
      },
      transactions: rows.map((r) => ({
        ...r,
        amountRupees: Number((r.amountPaise / 100).toFixed(2)),
        refund: refundMap.get(String(r._id)) || null,
      })),
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    });
  } catch (err) {
    return next(err);
  }
}

async function getMyPaymentDetail(req, res, next) {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ success: false, message: 'Invalid transaction ID.' });
    }
    const tx = await PaymentTransaction.findById(req.params.id)
      .populate('parcelId', 'trackingId status destinationCity serviceType weightKg pricingBreakdown paymentStatus')
      .lean();
    if (!tx) {
      return res.status(404).json({ success: false, message: 'Transaction not found.' });
    }
    if (tx.customerId.toString() !== req.user.id) {
      return res.status(403).json({
        success: false,
        message: 'Forbidden: you can only inspect your own payment transactions.',
      });
    }
    const refunds = await RefundTransaction.find({ paymentTransactionId: tx._id }).sort({ createdAt: -1 }).lean();
    return res.status(200).json({
      success: true,
      transaction: { ...tx, amountRupees: Number((tx.amountPaise / 100).toFixed(2)) },
      refunds,
    });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  ALL_METHODS,
  ONLINE_METHODS,
  generateTxRef,
  computeAuthoritativeOrderPaise,
  finalizeVerifiedPayment,
  createOrRecoverPaymentSession,
  executeSandboxPaymentOutcome,
  verifyPaymentConfirmation,
  retryPaymentTransaction,
  handlePaymentWebhook,
  getMyPaymentHistory,
  getMyPaymentDetail,
};
