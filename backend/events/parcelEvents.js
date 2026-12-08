const EventEmitter = require('events');

class ParcelEventEmitter extends EventEmitter {}

const parcelEvents = new ParcelEventEmitter();

module.exports = parcelEvents;
