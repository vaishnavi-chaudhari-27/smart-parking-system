# Booking rules (time windows)

Agreed 13 Dec 2026. Code: `server/src/services/parking.js` (rules), `billing.js` (money), `validate.js` (input), `clock.js` (demo clock). Settings are in `server/src/config.js` and can be changed in `server/.env`.

## The idea in one sentence

A booking is a **paid time window** on one slot, for example *slot 1, 10:00 to 11:30*. There is **one 5-minute buffer** for everything.

## The 5 rules

1. **Book = pay.** The driver chooses a day, a start time and an end time, on 15-minute steps. The length is 30 min to 12 h, and the start is at most 7 days ahead. Price = minutes ÷ 60 × ₹100, so 1 h 30 min costs ₹150. Paying creates the booking: there is no unpaid state.
2. **No overlaps.** Each booking blocks its slot from **start − 5 min to end + 5 min**. A new booking is refused (`409 SLOT_TAKEN`) when its blocked window overlaps an existing one:
   `overlap = aStart < bEnd && bStart < aEnd`
   Back-to-back bookings on one slot are therefore at least 10 minutes apart. A car that is still inside keeps blocking its slot until it leaves.
3. **Entry** is allowed from **start − 5 min until end**.
   - Before that: denied, *Too early*.
   - After the end: denied, *Booking expired*.
   - If the slot still has a car (the previous driver is overstaying): denied, *Slot not free yet*.
4. **Exit** is free until **end + 5 min**. After that, the overstay charge is **₹25 per started 15 minutes, counted from the end time**: 6 to 15 min late costs ₹25, 16 to 30 min late costs ₹50, and so on. It is charged at the exit scan and shown on the kiosk and the pass.
5. **Not used or cancelled.**
   - Cancel before the start time: full refund.
   - Never entered by the end time: the booking becomes EXPIRED and there is no refund.

## Timeline of one booking (10:00 to 11:30)

| Time | What happens |
|---|---|
| 09:55 | Slot shows RESERVED; gate accepts the QR (entry opens) |
| 10:00 | Booking starts; cancelling is no longer possible |
| 11:30 | Booking ends; a car that never came → EXPIRED |
| 11:35 | Free-exit time ends; the slot can take the next booking (from 11:40 start) |
| 11:36 | Exit now costs ₹25 (one started 15-min block) |

## Booking states

`BOOKED` → `INSIDE` (entry scan + car through gate) → `COMPLETED` (exit scan + car through gate).
Side exits: `BOOKED` → `CANCELLED` (refund) or `EXPIRED` (end passed, never entered).

## Slot status (shown live)

| Status | Meaning |
|---|---|
| OCCUPIED | Sensor sees a car that belongs there |
| WRONG_SLOT | A car arrived in this slot while a car that came in through the gate is missing from its own slot (buzzer + kiosk + that driver's phone) |
| RESERVED | No car yet, but a booking's window is active (from start − 5 min), or its car is inside the gate |
| AVAILABLE | Free now; the card also shows the next booking, if any |

A car seen in a slot while nobody is missing (e.g. the sensor is still clearing after an exit, or a car without a booking) is **OCCUPIED**, not WRONG_SLOT. It is logged as `UNKNOWN_CAR` for the admin, with no alarm. Customers' home page never shows "Wrong slot"; to them it is just Occupied.

## Edge cases (how the system stays consistent)

| Situation | What happens |
|---|---|
| Second car scans while the gate is busy with the first | Denied: "Please wait. The gate is busy with another car." (one car at a time) |
| Gate never reports back (bridge/ESP32 lost mid-way) | The pending gate action is cleared after 60 s (`PENDING_TIMEOUT_SEC`); the QR works again |
| ESP32 refuses to open (`ERR:HOST_OFFLINE`) | The pending action is cleared at once; kiosk: "Gate could not open. Please scan again." |
| Car still inside after its end time | It blocks its slot until it leaves, plus 15 min ahead, so nobody books the slot for "right now" |
| Your slot is still taken by an overstaying car | Entry denied "Slot not free yet". If your booking ends that way, you get a **full refund** |
| Overstay | Billed up to the moment the exit QR was accepted (the amount the kiosk announced) |
| Car left without an exit scan (dead phone, gate opened by hand) | Admin presses **Mark exited**: booking COMPLETED, overstay billed |
| Demo clock reset after entry | The 15 s minimum stay uses real time, so the car can still exit |
| Bridge loses the server for a moment | ESP32 events are queued (50, up to 2 min) and replayed in order on reconnect |
| Bridge reconnects / ESP32 reboots | The server re-sends the buzzer state |

## Money

Revenue = booking amounts + overstay charges − refunds. Payment and refunds are simulated (no real money).

## Demo clock

Waiting hours in a viva is not possible, so the admin page has **+5 min / +15 min / +1 hour / Reset** buttons.
- The server's "now" = real time + offset. All booking times use it: entry window, expiry, overstay, slot status.
- The anti-misuse timers stay on real time: the 4 s scan debounce and the 15 s minimum stay.
- Typical demo: book now for 30 min → scan in → press **+15 min** twice and **+5 min** → scan out → the kiosk shows the ₹25 overstay.

## Viva explanation (30 seconds)

"Each booking is a time window on a slot. To prevent double booking we add a 5-minute buffer on both sides and check the overlap with `aStart < bEnd && bStart < aEnd`, inside one serialized queue so two requests can't both win. The gate accepts the QR from 5 minutes before the start until the end. Leaving is free until 5 minutes after the end; after that we charge ₹25 per started 15 minutes."
