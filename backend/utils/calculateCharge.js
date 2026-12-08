function calculateCharge(weightKg, serviceType = 'standard') {
  const baseCharge = 50 + 20 * weightKg;
  const totalCharge = serviceType === 'express' ? baseCharge * 1.5 : baseCharge;
  return Math.round(totalCharge);
}

module.exports = calculateCharge;
