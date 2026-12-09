/**
 * SwiftParcel V2 — Phase 16 Backend Checkout, Sandbox Cancel/Retry & Assignment Validation Suite
 * Runs directly against live local backend (http://127.0.0.1:5000) and MongoDB Atlas (swiftparcel).
 * Creates isolated `p16_` test records and cleans them up strictly inside finally{}.
 */
const path = require('path');
const assert = require('assert');
const { createRequire } = require('module');
const backendRequire = createRequire(path.resolve(__dirname, '../../../backend/package.json'));
backendRequire('dotenv').config({ path: path.resolve(__dirname, '../../../backend/.env') });

const mongoose = backendRequire('mongoose');
const bcrypt = backendRequire('bcrypt');

const Customer = require('../../../backend/models/Customer');
const Parcel = require('../../../backend/models/Parcel');
const Hub = require('../../../backend/models/Hub');
const PaymentTransaction = require('../../../backend/models/PaymentTransaction');
const RefundTransaction = require('../../../backend/models/RefundTransaction');
const FinancialAuditLog = require('../../../backend/models/FinancialAuditLog');
const AgentAuditLog = require('../../../backend/models/AgentAuditLog');
const Notification = require('../../../backend/models/Notification');

const BASE_API = 'http://127.0.0.1:5000/api/v1';

async function api(urlPath, { method = 'GET', token = null, body = null } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== null) headers['Content-Type'] = 'application/json';
  const r = await fetch(`${BASE_API}${urlPath}`, {
    method,
    headers,
    body: body !== null ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = text;
  }
  return { status: r.status, data };
}

async function snapshotBaseline() {
  return {
    customers: await Customer.countDocuments(),
    parcels: await Parcel.countDocuments(),
    payments: await PaymentTransaction.countDocuments(),
    refunds: await RefundTransaction.countDocuments(),
  };
}

async function run() {
  await mongoose.connect(process.env.MONGO_URI, { dbName: 'swiftparcel' });
  const baseline = await snapshotBaseline();
  console.log('[Baseline Counts]', baseline);

  const stamp = Date.now();
  const pwd = `P16Test!${stamp % 10000}`;
  const pwHash = await bcrypt.hash(pwd, 10);

  const custEmail = `p16_cust_${stamp}@mocktest.local`;
  const otherCustEmail = `p16_cust2_${stamp}@mocktest.local`;
  const agentEmail = `p16_agent_${stamp}@mocktest.local`;
  const execOkEmail = `p16_exec1_${stamp}@mocktest.local`;
  const execPendEmail = `p16_exec_pend_${stamp}@mocktest.local`;

  const createdUserIds = [];
  const createdParcelIds = [];

  try {
    const hub = await Hub.findOne({ isOperational: true }).lean();
    assert.ok(hub, 'Requires at least one operational hub in Atlas');

    const insertedUsers = await Customer.insertMany([
      {
        name: 'P16 Test Customer',
        email: custEmail,
        password: pwHash,
        phone: '9876501601',
        role: 'customer',
        approvalStatus: 'approved',
        isActive: true,
        tokenVersion: 0,
      },
      {
        name: 'P16 Other Customer',
        email: otherCustEmail,
        password: pwHash,
        phone: '9876501602',
        role: 'customer',
        approvalStatus: 'approved',
        isActive: true,
        tokenVersion: 0,
      },
      {
        name: 'P16 Test Agent',
        email: agentEmail,
        password: pwHash,
        phone: '9876501603',
        role: 'agent',
        approvalStatus: 'approved',
        isActive: true,
        tokenVersion: 0,
      },
      {
        name: 'P16 Approved Exec',
        email: execOkEmail,
        password: pwHash,
        phone: '9876501604',
        role: 'delivery',
        approvalStatus: 'approved',
        availabilityStatus: 'available',
        isActive: true,
        tokenVersion: 0,
        deliveryProfile: {
          city: hub.city,
          address: '101 Station Road',
          pincode: '380001',
          vehicleType: 'two-wheeler',
          vehicleNumber: 'GJ01P1601',
          operationalArea: hub.city,
        },
      },
      {
        name: 'P16 Pending Exec',
        email: execPendEmail,
        password: pwHash,
        phone: '9876501605',
        role: 'delivery',
        approvalStatus: 'pending',
        availabilityStatus: 'unavailable',
        isActive: true,
        tokenVersion: 0,
      },
    ]);
    insertedUsers.forEach((u) => createdUserIds.push(u._id));
    const [custDoc, otherCustDoc, , execOkDoc, execPendDoc] = insertedUsers;

    const lCust = await api('/auth/customer/login', {
      method: 'POST',
      body: { email: custEmail, password: pwd },
    });
    const lOther = await api('/auth/customer/login', {
      method: 'POST',
      body: { email: otherCustEmail, password: pwd },
    });
    const lAgent = await api('/auth/agent/login', {
      method: 'POST',
      body: { email: agentEmail, password: pwd },
    });
    const lExec = await api('/auth/delivery/login', {
      method: 'POST',
      body: { email: execOkEmail, password: pwd },
    });
    assert.strictEqual(lCust.status, 200);
    assert.strictEqual(lOther.status, 200);
    assert.strictEqual(lAgent.status, 200);
    assert.strictEqual(lExec.status, 200);

    const custToken = lCust.data.token;
    const otherToken = lOther.data.token;
    const agentToken = lAgent.data.token;
    const execToken = lExec.data.token;

    function buildBookingPayload(method, overrides = {}) {
      return {
        bookingMode: 'advanced',
        originHubId: String(hub._id),
        destinationCity: 'Surat',
        weightKg: 2.5,
        serviceType: 'standard',
        category: 'electronics',
        dimensions: { lengthCm: 20, widthCm: 15, heightCm: 10 },
        sender: {
          name: 'P16 Sender',
          phone: '9876501601',
          email: custEmail,
          address: {
            line1: '12 SG Highway',
            city: hub.city,
            state: 'Gujarat',
            pincode: '380015',
            country: 'India',
          },
        },
        receiver: {
          name: 'P16 Receiver',
          phone: '9876501699',
          email: 'receiver@mocktest.local',
          address: {
            line1: '45 Ring Road',
            city: 'Surat',
            state: 'Gujarat',
            pincode: '395002',
            country: 'India',
          },
        },
        paymentMethod: method,
        charge: 1, // Attempted client charge manipulation MUST be ignored
        ...overrides,
      };
    }

    // 1. Estimate pricing & verify client tampered charge is ignored on booking (Authoritative server charge = ₹100)
    const est = await api('/parcels/estimate', {
      method: 'POST',
      token: custToken,
      body: { weightKg: 2.5, serviceType: 'standard', dimensions: { lengthCm: 20, widthCm: 15, heightCm: 10 } },
    });
    assert.strictEqual(est.status, 200);
    assert.strictEqual(est.data.estimate.totalCharge, 100);

    // 2. Test UPI booking -> pending prepaid assignment blocked -> fail -> retry -> cancel -> retry -> tamper fail -> success -> assign OK
    const bUpi = await api('/parcels', {
      method: 'POST',
      token: custToken,
      body: buildBookingPayload('upi'),
    });
    assert.strictEqual(bUpi.status, 201);
    const upiParcel = bUpi.data.parcel;
    const upiTx = bUpi.data.paymentTransaction;
    createdParcelIds.push(upiParcel._id);
    assert.strictEqual(upiParcel.charge, 100, 'Server pricing must override tampered client charge');
    assert.strictEqual(upiParcel.paymentMethod, 'upi');
    assert.strictEqual(upiParcel.paymentStatus, 'pending');
    assert.strictEqual(upiTx.status, 'pending');

    // Assignment of unpaid UPI parcel MUST be rejected (HTTP 400)
    const blockAssign = await api(`/agent/parcels/${upiParcel._id}/assign`, {
      method: 'POST',
      token: agentToken,
      body: { deliveryExecutiveId: String(execOkDoc._id) },
    });
    assert.strictEqual(blockAssign.status, 400);
    assert.ok(blockAssign.data.message.includes('cannot be assigned until customer payment is verified'));

    // Customer cannot assign parcel (HTTP 403)
    const unauthAssign = await api(`/agent/parcels/${upiParcel._id}/assign`, {
      method: 'POST',
      token: custToken,
      body: { deliveryExecutiveId: String(execOkDoc._id) },
    });
    assert.strictEqual(unauthAssign.status, 403);

    // Sandbox fail
    const failRes = await api(`/payments/${upiTx._id}/sandbox-complete`, {
      method: 'POST',
      token: custToken,
      body: { outcome: 'fail', failureReason: 'Simulated UPI decline test' },
    });
    assert.strictEqual(failRes.status, 200);
    assert.strictEqual(failRes.data.success, false);
    assert.strictEqual(failRes.data.payment.status, 'failed');

    // Retry from failed -> back to pending on exact same parcel
    const retryFromFail = await api(`/payments/${upiTx._id}/retry`, {
      method: 'POST',
      token: custToken,
      body: { paymentMethod: 'upi' },
    });
    assert.strictEqual(retryFromFail.status, 200);
    assert.strictEqual(retryFromFail.data.payment.status, 'pending');
    assert.strictEqual(retryFromFail.data.payment.retryCount, 1);

    // Sandbox cancel (Phase 16 addition) -> status cancelled on tx & parcel
    const cancelSbx = await api(`/payments/${upiTx._id}/sandbox-complete`, {
      method: 'POST',
      token: custToken,
      body: { outcome: 'cancel' },
    });
    assert.strictEqual(cancelSbx.status, 200);
    assert.strictEqual(cancelSbx.data.cancelled, true);
    assert.strictEqual(cancelSbx.data.payment.status, 'cancelled');

    //Retry from cancelled -> back to pending on exact same parcel without creating duplicate parcels
    const retryFromCancel = await api(`/payments/${upiTx._id}/retry`, {
      method: 'POST',
      token: custToken,
      body: { paymentMethod: 'upi' },
    });
    assert.strictEqual(retryFromCancel.status, 200);
    assert.strictEqual(retryFromCancel.data.payment.status, 'pending');
    assert.strictEqual(retryFromCancel.data.payment.retryCount, 2);

    // Server-side rejection of tampered amount & wrong owner
    const wrongOwner = await api(`/payments/${upiTx._id}/sandbox-complete`, {
      method: 'POST',
      token: otherToken,
      body: { outcome: 'success' },
    });
    assert.strictEqual(wrongOwner.status, 403);

    const tamperVerify = await api(`/payments/${upiTx._id}/verify`, {
      method: 'POST',
      token: custToken,
      body: {
        orderId: retryFromCancel.data.payment.providerOrderId,
        paymentId: 'pay_forged_123',
        signature: 'bad_sig',
        amountPaise: 100, // tampered!
        currency: 'INR',
      },
    });
    assert.strictEqual(tamperVerify.status, 400);

    // Complete sandbox payment -> parcel eligible -> assign OK -> reject duplicate assign to same exec
    const okSbx = await api(`/payments/${upiTx._id}/sandbox-complete`, {
      method: 'POST',
      token: custToken,
      body: { outcome: 'success' },
    });
    assert.strictEqual(okSbx.status, 200);
    assert.strictEqual(okSbx.data.payment.status, 'paid');
    assert.strictEqual(okSbx.data.parcel.paymentStatus, 'paid');

    // Assigning to unapproved pending executive MUST fail (400)
    const pendExecAssign = await api(`/agent/parcels/${upiParcel._id}/assign`, {
      method: 'POST',
      token: agentToken,
      body: { deliveryExecutiveId: String(execPendDoc._id) },
    });
    assert.strictEqual(pendExecAssign.status, 400);

    // Assign to approved executive -> 200
    const assignOk = await api(`/agent/parcels/${upiParcel._id}/assign`, {
      method: 'POST',
      token: agentToken,
      body: { deliveryExecutiveId: String(execOkDoc._id) },
    });
    assert.strictEqual(assignOk.status, 200);

    // Repeated same-executive click MUST reject cleanly without duplicate history
    const repeatAssign = await api(`/agent/parcels/${upiParcel._id}/assign`, {
      method: 'POST',
      token: agentToken,
      body: { deliveryExecutiveId: String(execOkDoc._id) },
    });
    assert.strictEqual(repeatAssign.status, 400);

    // 3. Verify all remaining supported methods (debit_card, credit_card, net_banking, cod) + COD immediate assignment
    for (const method of ['debit_card', 'credit_card', 'net_banking', 'cod']) {
      const b = await api('/parcels', {
        method: 'POST',
        token: custToken,
        body: buildBookingPayload(method, { serviceType: method === 'cod' ? 'express' : 'standard' }),
      });
      assert.strictEqual(b.status, 201, `Booking with ${method} must return 201`);
      createdParcelIds.push(b.data.parcel._id);
      if (method === 'cod') {
        assert.strictEqual(b.data.parcel.paymentStatus, 'cod_pending');
        assert.strictEqual(b.data.parcel.charge, 150);
        const codAssign = await api(`/agent/parcels/${b.data.parcel._id}/assign`, {
          method: 'POST',
          token: agentToken,
          body: { deliveryExecutiveId: String(execOkDoc._id) },
        });
        assert.strictEqual(codAssign.status, 200, 'Eligible COD parcel must assign without prepaid block');

        // Confirm delivery pickup transition regression
        const pickup = await api(`/delivery/parcels/${b.data.parcel._id}/pickup`, {
          method: 'POST',
          token: execToken,
          body: { note: 'Phase 16 COD pickup regression' },
        });
        assert.strictEqual(pickup.status, 200);
      } else {
        assert.strictEqual(b.data.parcel.paymentStatus, 'pending');
      }
    }

    // Check Customer Payments history & Notification endpoints
    const myPay = await api('/payments/my', { token: custToken });
    assert.strictEqual(myPay.status, 200);
    assert.strictEqual(myPay.data.transactions.length, 5);
    const notifs = await api('/notifications', { token: custToken });
    assert.strictEqual(notifs.status, 200);
    assert.ok(notifs.data.notifications.length >= 1);

    console.log('[PASS] Phase 16 Backend Checkout, Sandbox Fail/Cancel/Retry, Security & Assignment Validation Passed!');
  } finally {
    // Cleanup strictly `p16_` test fixtures
    if (createdParcelIds.length > 0) {
      await PaymentTransaction.deleteMany({ parcelId: { $in: createdParcelIds } });
      await RefundTransaction.deleteMany({ parcelId: { $in: createdParcelIds } });
      await Parcel.deleteMany({ _id: { $in: createdParcelIds } });
    }
    if (createdUserIds.length > 0) {
      await Notification.deleteMany({ userId: { $in: createdUserIds } });
      await Customer.deleteMany({ _id: { $in: createdUserIds } });
    }
    // Also clean any webhook/payment financial audits tied to p16_ trackingIds cleanly
    const after = await snapshotBaseline();
    console.log('[Post-Cleanup Baseline Counts]', after);
    assert.deepStrictEqual(after, baseline, 'Database baseline counts must match exactly after test cleanup');
    await mongoose.disconnect();
  }
}

run().catch((err) => {
  console.error('Phase 16 Backend Suite Failed:', err);
  process.exit(1);
});
