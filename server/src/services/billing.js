// Money rules.
//   Booking price  = minutes / 60 x ratePerHour          (15-minute steps -> multiples of Rs 25)
//   Overstay       = 0 if the car leaves by end + buffer,
//                    else every started 15-minute block after `end` costs a block's price.
const MIN = 60 * 1000;

export function bookingPrice(minutes, ratePerHour) {
  return Math.round((minutes / 60) * ratePerHour);
}

export function overstayMinutes(endAt, exitAt) {
  return Math.max(0, Math.floor((new Date(exitAt) - new Date(endAt)) / MIN));
}

export function overstayCharge(endAt, exitAt, { ratePerHour, bufferMin, blockMin }) {
  const late = (new Date(exitAt) - new Date(endAt)) / MIN;
  if (late <= bufferMin) return 0;
  const blocks = Math.ceil(late / blockMin);
  return bookingPrice(blocks * blockMin, ratePerHour);
}
