const Customer = require('../models/Customer');
const Hub = require('../models/Hub');
const Parcel = require('../models/Parcel');
const parcelEvents = require('../events/parcelEvents');
const calculateCharge = require('../utils/calculateCharge');

const FLOW = ['booked', 'in-transit', 'out-for-delivery', 'delivered'];

function generateTrackingId() {
  const randomDigits = Math.floor(1000 + Math.random() * 9000);
  return `SP${Date.now()}${randomDigits}`;
}

async function createParcel(req, res, next) {
  try {
    const { originHubId, destinationCity, weightKg, serviceType } = req.body;

    if (!originHubId) {
      return res.status(400).json({
        success: false,
        message: 'originHubId is required.',
      });
    }

    const originHub = await Hub.findById(originHubId);
    if (!originHub || !originHub.isOperational) {
      return res.status(400).json({
        success: false,
        message: 'Selected origin hub does not exist or is not operational.',
      });
    }

    const numericWeight = Number(weightKg);
    const charge = calculateCharge(numericWeight, serviceType);
    const trackingId = generateTrackingId();

    const parcel = await Parcel.create({
      trackingId,
      customerId: req.user.id,
      originHubId: originHub._id,
      destinationCity: destinationCity.trim(),
      weightKg: numericWeight,
      serviceType,
      charge,
      status: 'booked',
    });

    const populatedParcel = await Parcel.findById(parcel._id).populate(
      'originHubId',
      'name city'
    );

    const customer = await Customer.findById(req.user.id).select('email').lean();
    parcelEvents.emit('parcel-booked', {
      trackingId: parcel.trackingId,
      destinationCity: parcel.destinationCity,
      email: customer?.email || '',
    });

    return res.status(201).json({
      success: true,
      parcel: populatedParcel,
    });
  } catch (err) {
    return next(err);
  }
}

async function getMyParcels(req, res, next) {
  try {
    const parcels = await Parcel.find({ customerId: req.user.id })
      .sort({ createdAt: -1 })
      .populate('originHubId', 'name city');

    return res.status(200).json({
      success: true,
      parcels,
    });
  } catch (err) {
    return next(err);
  }
}

async function getAllParcelsForAgent(req, res, next) {
  try {
    const parcels = await Parcel.find()
      .sort({ createdAt: -1 })
      .populate('originHubId', 'name city')
      .populate('customerId', 'name email');

    return res.status(200).json({
      success: true,
      parcels,
    });
  } catch (err) {
    return next(err);
  }
}

async function cancelParcel(req, res, next) {
  try {
    const existing = await Parcel.findById(req.params.id);
    if (!existing) {
      return res.status(404).json({
        success: false,
        message: 'Parcel not found.',
      });
    }

    if (existing.customerId.toString() !== req.user.id) {
      return res.status(403).json({
        success: false,
        message: 'Forbidden: you can only cancel your own parcel.',
      });
    }

    if (existing.status !== 'booked') {
      return res.status(400).json({
        success: false,
        message: 'Only booked parcels can be cancelled.',
      });
    }

    const updatedParcel = await Parcel.findOneAndUpdate(
      { _id: req.params.id, customerId: req.user.id, status: 'booked' },
      { $set: { status: 'cancelled' } },
      { new: true }
    ).populate('originHubId', 'name city');

    if (!updatedParcel) {
      return res.status(400).json({
        success: false,
        message: 'Parcel could not be cancelled because its status changed.',
      });
    }

    return res.status(200).json({
      success: true,
      parcel: updatedParcel,
    });
  } catch (err) {
    return next(err);
  }
}

async function updateParcelStatus(req, res, next) {
  try {
    const { status: requestedStatus } = req.body;
    const existing = await Parcel.findById(req.params.id);

    if (!existing) {
      return res.status(404).json({
        success: false,
        message: 'Parcel not found.',
      });
    }

    const currentIndex = FLOW.indexOf(existing.status);
    if (currentIndex === -1 || currentIndex === FLOW.length - 1) {
      return res.status(400).json({
        success: false,
        message: `Cannot transition parcel from status '${existing.status}'.`,
      });
    }

    const expectedNextStatus = FLOW[currentIndex + 1];
    if (requestedStatus !== expectedNextStatus) {
      return res.status(400).json({
        success: false,
        message: `Invalid status transition from '${existing.status}' to '${requestedStatus}'. Next valid status is '${expectedNextStatus}'.`,
      });
    }

    const updatedParcel = await Parcel.findOneAndUpdate(
      { _id: req.params.id, status: existing.status },
      { $set: { status: expectedNextStatus } },
      { new: true }
    )
      .populate('originHubId', 'name city')
      .populate('customerId', 'name email');

    if (!updatedParcel) {
      return res.status(409).json({
        success: false,
        message: 'Parcel status was updated concurrently. Please refresh and retry.',
      });
    }

    return res.status(200).json({
      success: true,
      parcel: updatedParcel,
    });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  createParcel,
  getMyParcels,
  getAllParcelsForAgent,
  cancelParcel,
  updateParcelStatus,
};
