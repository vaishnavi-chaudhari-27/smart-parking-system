import mongoose from 'mongoose';

const eventLogSchema = new mongoose.Schema({
  ts: { type: Date, default: Date.now, index: true },
  source: { type: String, enum: ['gateway', 'esp32', 'api', 'admin', 'system', 'sim'], required: true },
  type: { type: String, required: true },
  payload: { type: mongoose.Schema.Types.Mixed, default: {} },
});

export const EventLog = mongoose.model('EventLog', eventLogSchema);
