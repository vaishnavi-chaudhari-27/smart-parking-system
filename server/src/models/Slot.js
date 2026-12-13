import mongoose from 'mongoose';

export const SLOT_STATUS = ['AVAILABLE', 'RESERVED', 'OCCUPIED', 'WRONG_SLOT'];

const slotSchema = new mongoose.Schema(
  {
    number: { type: Number, required: true, unique: true, min: 1, max: 2 },
    status: { type: String, enum: SLOT_STATUS, default: 'AVAILABLE' },
    currentBooking: { type: mongoose.Schema.Types.ObjectId, ref: 'Booking', default: null },
    // Raw sensor state, kept separately from status (used by STRICT_EXIT_CHECK and recovery).
    sensorOccupied: { type: Boolean, default: false },
    lastDistanceCm: { type: Number, default: null },
  },
  { timestamps: true }
);

export const Slot = mongoose.model('Slot', slotSchema);
