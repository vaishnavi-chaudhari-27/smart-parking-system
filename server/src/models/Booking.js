import mongoose from 'mongoose';

// Life cycle:  BOOKED -> INSIDE -> COMPLETED
//              BOOKED -> CANCELLED   (cancelled before the start, refunded)
//              BOOKED -> EXPIRED     (never entered before the end, not refunded)
export const BOOKING_STATUS = ['BOOKED', 'INSIDE', 'COMPLETED', 'EXPIRED', 'CANCELLED'];

const bookingSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    mobile: { type: String, required: true, index: true },
    email: { type: String, required: true, trim: true, lowercase: true },
    vehicleNo: { type: String, required: true, uppercase: true },
    slot: { type: Number, required: true, min: 1, max: 2 },

    // The booked time window. Payment happens when the booking is created.
    startAt: { type: Date, required: true },
    endAt: { type: Date, required: true },
    minutes: { type: Number, required: true },
    amount: { type: Number, required: true },
    payMethod: { type: String, enum: ['UPI', 'CARD', 'WALLET'], default: 'UPI' },
    paidAt: { type: Date, required: true },

    status: { type: String, enum: BOOKING_STATUS, default: 'BOOKED' },
    qrNonce: { type: String, required: true },
    pendingAction: { type: String, enum: [null, 'ENTRY', 'EXIT'], default: null },
    pendingAt: { type: Date, default: null }, // when the gate was told to open (real time)
    entryAt: { type: Date, default: null },
    entryRealAt: { type: Date, default: null }, // real time of entry (minimum stay ignores the demo clock)
    exitScanAt: { type: Date, default: null }, // when the exit QR was accepted: overstay is billed up to here
    slotBlocked: { type: Boolean, default: false }, // entry was refused because another car was still in the slot
    exitAt: { type: Date, default: null },

    // Settled at exit / cancel.
    overstayMin: { type: Number, default: 0 },
    extraAmount: { type: Number, default: 0 },
    refundAmount: { type: Number, default: 0 },
    cancelledAt: { type: Date, default: null },

    // Random id the booking page sends with "Pay and book". If the reply is lost (network blip,
    // server restart) the page re-sends the same id and gets this booking back, not a second one.
    requestId: { type: String, default: undefined },
  },
  { timestamps: true }
);

// Overlap checks look up the active bookings of one slot.
bookingSchema.index({ slot: 1, status: 1, startAt: 1 });
bookingSchema.index({ requestId: 1 }, { unique: true, partialFilterExpression: { requestId: { $type: 'string' } } });

export const Booking = mongoose.model('Booking', bookingSchema);
