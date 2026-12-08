function validateParcel(req, res, next) {
  const { destinationCity, weightKg, serviceType } = req.body;

  if (typeof destinationCity !== 'string' || destinationCity.trim().length === 0) {
    return res.status(400).json({
      success: false,
      message: 'destinationCity is required and must be a non-empty string.',
    });
  }

  const numericWeight = Number(weightKg);
  if (
    weightKg === '' ||
    weightKg === null ||
    weightKg === undefined ||
    typeof weightKg === 'boolean' ||
    !Number.isFinite(numericWeight) ||
    numericWeight < 0.1 ||
    numericWeight > 30
  ) {
    return res.status(400).json({
      success: false,
      message: 'weightKg must be a finite number between 0.1 and 30.',
    });
  }

  if (serviceType !== 'standard' && serviceType !== 'express') {
    return res.status(400).json({
      success: false,
      message: 'serviceType must be either standard or express.',
    });
  }

  return next();
}

module.exports = validateParcel;
