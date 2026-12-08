const Hub = require('../models/Hub');
const { cache, HUBS_CACHE_KEY } = require('../utils/cache');

async function getAllHubs(req, res, next) {
  try {
    const cachedHubs = cache.get(HUBS_CACHE_KEY);
    if (cachedHubs) {
      res.set('X-Cache', 'HIT');
      return res.status(200).json({
        success: true,
        hubs: cachedHubs,
      });
    }

    const hubs = await Hub.find().sort({ name: 1 }).lean();
    cache.set(HUBS_CACHE_KEY, hubs);
    res.set('X-Cache', 'MISS');

    return res.status(200).json({
      success: true,
      hubs,
    });
  } catch (err) {
    return next(err);
  }
}

async function toggleHubOperational(req, res, next) {
  try {
    const hub = await Hub.findById(req.params.id);
    if (!hub) {
      return res.status(404).json({
        success: false,
        message: 'Hub not found.',
      });
    }

    const updatedHub = await Hub.findOneAndUpdate(
      { _id: hub._id, isOperational: hub.isOperational },
      { $set: { isOperational: !hub.isOperational } },
      { new: true }
    );

    if (!updatedHub) {
      return res.status(409).json({
        success: false,
        message: 'Hub status changed concurrently. Please retry.',
      });
    }

    cache.del(HUBS_CACHE_KEY);

    return res.status(200).json({
      success: true,
      hub: updatedHub,
    });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  getAllHubs,
  toggleHubOperational,
};
