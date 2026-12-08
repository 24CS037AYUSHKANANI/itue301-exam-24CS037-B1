const parcelEvents = require('../events/parcelEvents');

let isRegistered = false;

function registerNotificationListeners() {
  if (isRegistered) {
    return;
  }
  isRegistered = true;

  parcelEvents.on('parcel-booked', (payload) => {
    const startTimestamp = new Date().toISOString();
    console.log(`[NOTIFY] start ${startTimestamp}`);

    setTimeout(() => {
      try {
        const doneTimestamp = new Date().toISOString();
        const { trackingId, destinationCity, email } = payload || {};
        console.log(
          `[NOTIFY] done ${doneTimestamp} | SMS sent for ${trackingId} -> ${destinationCity} (${email || 'customer'})`
        );
      } catch (err) {
        console.error('[NOTIFY] listener error:', err.message);
      }
    }, 2000);
  });

  parcelEvents.on('error', (err) => {
    console.error('[NOTIFY] emitter error:', err.message);
  });
}

module.exports = registerNotificationListeners;
