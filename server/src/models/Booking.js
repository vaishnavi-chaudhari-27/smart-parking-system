import mongoose from 'mongoose';

export const BOOKING_STATUS = ['RESERVED', 'INSIDE', 'COMPLETED', 'EXPIRED', 'CANCELLED'];

const bookingSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    mobile: { type: String, required: true, index: true },
    email: { type: String, required: true, trim: true, lowercase: true },
    vehicleNo: { type: String, required: true, uppercase: true },
    slot: { type: Number, required: true, min: 1, max: 2 },
    hours: { type: Number, required: true, min: 1 },
    amount: { type: Number, required: true },
    paid: { type: Boolean, default: false },
    paidAt: { type: Date, default: null },
    status: { type: String, enum: BOOKING_STATUS, default: 'RESERVED', index: true },
    qrNonce: { type: String, required: true },
    pendingAction: { type: String, enum: [null, 'ENTRY', 'EXIT'], default: null },
    entryAt: { type: Date, default: null },
    exitAt: { type: Date, default: null },
    validUntil: { type: Date, required: true },
  },
  { timestamps: true }
);

export const Booking = mongoose.model('Booking', bookingSchema);
