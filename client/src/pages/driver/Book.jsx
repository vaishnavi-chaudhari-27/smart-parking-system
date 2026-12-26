// Booking form: pick a time window, then a slot that is free for it, then details, then pay.
// Paying creates the booking (there is no unpaid state). Rules: docs/booking_rules.md.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams, Link } from 'react-router-dom';
import { DriverLayout, Spinner } from '../../components/ui.jsx';
import { Icon } from '../../components/Icon.jsx';
import { useConfig, useNow, useSchedule } from '../../lib/hooks.js';
import { api } from '../../lib/api.js';
import { rememberBooking } from '../../lib/myBookings.js';
import { formatINR, formatTime, dayLabel, minutesLabel, overlaps } from '../../lib/format.js';

const MIN = 60 * 1000;
const RETRY_DELAYS_MS = [1000, 2000, 3000, 4000]; // ~10 s of retries covers a server restart

// crypto.randomUUID needs https; getRandomValues also works on plain http (phone on the LAN).
function newRequestId() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
}

// The reply never arrived (no connection, or the dev proxy lost the server): the booking may or may not exist.
const replyLost = (err) => err.status === 0 || (err.status >= 500 && !err.code);
const DAY = 24 * 60 * MIN;
const IST_OFFSET = 330 * MIN; // Asia/Kolkata is UTC+5:30 all year (no daylight saving)
const dayStart = (ms) => Math.floor((ms + IST_OFFSET) / DAY) * DAY - IST_OFFSET;
const SLOTS = [1, 2];
const PAY_METHODS = [['UPI', 'UPI'], ['CARD', 'Card'], ['WALLET', 'Wallet']];

// Same rules as the server (server/src/services/validate.js), checked early for instant feedback.
function validate(f) {
  const e = {};
  const mobile = f.mobile.replace(/[\s-]/g, '').replace(/^\+91/, '');
  if (f.name.trim().length < 2) e.name = 'Please enter your name.';
  if (!/^[6-9]\d{9}$/.test(mobile)) e.mobile = 'Enter a valid 10-digit mobile number.';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(f.email.trim())) e.email = 'Enter a valid email address.';
  if (!/^[A-Z0-9]{4,12}$/.test(f.vehicleNo.toUpperCase().replace(/[\s-]/g, ''))) e.vehicleNo = 'Enter a valid vehicle number, e.g. MH12AB1234.';
  if (!f.slot) e.slot = 'Choose a slot that is free for your time.';
  return e;
}

function Field({ label, error, hint, children }) {
  return (
    <div className="field">
      <label>{label}</label>
      {children}
      {error ? <span className="error">{error}</span> : hint ? <span className="hint">{hint}</span> : null}
    </div>
  );
}

// One slot's day as a bar: booked windows (incl. their 5-min buffers) in red, your choice on top.
function Timeline({ day, blocks, pick, clash, now }) {
  const pct = (ms) => `${Math.min(100, Math.max(0, ((ms - day) / DAY) * 100))}%`;
  const width = (a, b) => `${Math.max(0.4, ((Math.min(b, day + DAY) - Math.max(a, day)) / DAY) * 100)}%`;
  return (
    <div className="tl" aria-hidden="true">
      <div className="tl-bar">
        {now > day && <div className="tl-past" style={{ width: pct(now) }} />}
        {blocks.map((w) => (
          <div key={`${w.startAt}-${w.slot}`} className={`tl-block${w.status === 'INSIDE' ? ' inside' : ''}`} style={{ left: pct(w.from), width: width(w.from, w.until) }} />
        ))}
        {pick && <div className={`tl-pick${clash ? ' clash' : ''}`} style={{ left: pct(pick.start), width: width(pick.start, pick.end) }} />}
      </div>
      <div className="tl-hours"><span>12am</span><span>6am</span><span>noon</span><span>6pm</span><span>12am</span></div>
    </div>
  );
}

export default function Book() {
  const [params] = useSearchParams();
  const config = useConfig();
  const now = useNow(15000);
  const navigate = useNavigate();

  const stepMs = (config?.stepMin ?? 15) * MIN;
  const bufferMs = (config?.bufferMin ?? 5) * MIN;
  const minLen = config?.minBookingMin ?? 30;
  const maxLen = (config?.maxBookingHours ?? 12) * 60;
  const daysAhead = config?.maxDaysAhead ?? 7;
  const rate = config?.ratePerHour ?? 0;
  const firstStart = Math.floor(now / stepMs) * stepMs; // the current step is still bookable
  const lastStart = now + daysAhead * DAY;

  const [day, setDay] = useState(() => dayStart(now));
  const [start, setStart] = useState(null);
  const [minutes, setMinutes] = useState(60);
  const [form, setForm] = useState({ name: '', mobile: '', email: '', vehicleNo: '', slot: Number(params.get('slot')) || null, payMethod: 'UPI' });
  const [errors, setErrors] = useState({});
  const [touched, setTouched] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [serverError, setServerError] = useState('');
  const [retrying, setRetrying] = useState(false);
  // Request id of an attempt whose reply was lost. Reused on the next press, so the server
  // returns that booking if it was saved, instead of charging twice.
  const lostRequestId = useRef(null);

  const days = useMemo(() => {
    const list = [];
    for (let d = dayStart(now); d <= lastStart; d += DAY) list.push(d);
    return list;
  }, [now, lastStart]);

  const startOptions = useMemo(() => {
    const list = [];
    for (let t = Math.max(day, firstStart); t < day + DAY && t <= lastStart; t += stepMs) list.push(t);
    return list;
  }, [day, firstStart, lastStart, stepMs]);

  // Keep the chosen start valid as the day changes or time passes.
  const startAt = startOptions.includes(start) ? start : startOptions[0] ?? null;
  const endAt = startAt != null ? startAt + minutes * MIN : null;
  const lengths = [];
  for (let m = minLen; m <= maxLen; m += stepMs / MIN) lengths.push(m);

  const schedule = useSchedule(day - DAY, day + 2 * DAY);
  const slotInfo = SLOTS.map((n) => {
    const blocks = (schedule || [])
      .filter((w) => w.slot === n)
      .map((w) => ({ ...w, from: new Date(w.blockedFrom).getTime(), until: new Date(w.blockedUntil).getTime() }));
    // Your window also needs its 5-minute buffers free: same check the server runs.
    const clash = startAt != null ? blocks.find((w) => overlaps(startAt - bufferMs, endAt + bufferMs, w.from, w.until)) : null;
    return { n, blocks, clash };
  });

  // If the chosen slot clashes with the chosen time (or a new booking took it), clear the choice.
  const chosenClash = slotInfo.find((s) => s.n === form.slot)?.clash;
  useEffect(() => {
    if (schedule && chosenClash) setForm((f) => ({ ...f, slot: null }));
  }, [schedule, chosenClash]);

  useEffect(() => {
    if (touched) setErrors(validate(form));
  }, [form, touched]);

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const price = Math.round((minutes / 60) * rate);
  const noneFree = schedule && slotInfo.every((s) => s.clash);

  async function submit(e) {
    e.preventDefault();
    setTouched(true);
    setServerError('');
    const v = validate(form);
    setErrors(v);
    if (Object.keys(v).length || startAt == null) return;
    setSubmitting(true);
    const requestId = lostRequestId.current || newRequestId();
    const body = { ...form, startAt: new Date(startAt).toISOString(), endAt: new Date(endAt).toISOString(), requestId };
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    try {
      await wait(900); // a short "processing payment" moment, like a real gateway
      let booking;
      for (let attempt = 0; ; attempt++) {
        try {
          booking = await api('/bookings', { method: 'POST', body });
          break;
        } catch (err) {
          if (!replyLost(err) || attempt >= RETRY_DELAYS_MS.length) throw err;
          setRetrying(true); // same requestId, so a retry can never create a second booking
          await wait(RETRY_DELAYS_MS[attempt]);
        }
      }
      lostRequestId.current = null;
      rememberBooking(booking);
      navigate(`/booking/${booking.id}`);
    } catch (err) {
      if (replyLost(err)) {
        lostRequestId.current = requestId;
        setServerError('The connection to the server dropped, so your booking could not be confirmed. Press the button again when you are back online: you will not be charged twice.');
      } else {
        lostRequestId.current = null;
        setErrors(err.fields || {});
        setServerError(err.message);
      }
    } finally {
      setSubmitting(false);
      setRetrying(false);
    }
  }

  if (!config) return <DriverLayout><div className="center-empty"><Spinner /> Loading…</div></DriverLayout>;

  return (
    <DriverLayout>
      <div className="row">
        <Link to="/" className="btn btn-ghost btn-sm"><Icon name="arrowLeft" size={16} /> Back</Link>
      </div>
      <div>
        <h1 style={{ fontSize: 26, fontWeight: 800 }}>Book a parking slot</h1>
        <p className="muted" style={{ marginTop: 6 }}>Choose when you need it. The slot is reserved for you for exactly that time.</p>
      </div>

      <form className="stack" onSubmit={submit} noValidate>
        <section className="card stack">
          <div className="card-title">1. When?</div>
          <div className="day-chips" role="radiogroup" aria-label="Day">
            {days.map((d) => (
              <button key={d} type="button" role="radio" aria-checked={d === day} className={d === day ? 'active' : ''} onClick={() => setDay(d)}>
                {dayLabel(d + 12 * 60 * MIN, now)}
              </button>
            ))}
          </div>
          {startOptions.length === 0 ? (
            <div className="alert tone-gray"><Icon name="clock" /><div>No start times left on this day. Pick another day.</div></div>
          ) : (
            <div className="form-grid two">
              <Field label="From">
                <select className="select" value={startAt ?? ''} onChange={(e) => setStart(Number(e.target.value))}>
                  {startOptions.map((t) => (
                    <option key={t} value={t}>{t === firstStart ? `${formatTime(t)} (now)` : formatTime(t)}</option>
                  ))}
                </select>
              </Field>
              <Field label="To">
                <select className="select" value={minutes} onChange={(e) => setMinutes(Number(e.target.value))}>
                  {lengths.map((m) => {
                    const end = startAt + m * MIN;
                    const nextDay = dayStart(end) !== dayStart(startAt) && end !== dayStart(end);
                    return <option key={m} value={m}>{formatTime(end)}{nextDay ? ' (next day)' : ''} · {minutesLabel(m)}</option>;
                  })}
                </select>
              </Field>
            </div>
          )}
          {startAt != null && (
            <div className="muted" style={{ fontSize: 13.5 }}>
              Gate entry opens at <b>{formatTime(startAt - bufferMs)}</b> ({config.bufferMin} min early) · leave by <b>{formatTime(endAt + bufferMs)}</b> to avoid extra charges.
            </div>
          )}
        </section>

        <section className="card stack">
          <div className="card-title">2. Choose your slot</div>
          {!schedule ? <Spinner /> : (
            <div className="slot-pick" role="radiogroup" aria-label="Slot">
              {slotInfo.map(({ n, blocks, clash }) => (
                <button
                  type="button"
                  key={n}
                  role="radio"
                  aria-checked={form.slot === n}
                  aria-disabled={!!clash}
                  className={form.slot === n ? 'active' : ''}
                  onClick={() => !clash && setForm((f) => ({ ...f, slot: n }))}
                >
                  <div className="row between" style={{ width: '100%' }}>
                    <span><span className="muted" style={{ fontSize: 12, fontWeight: 700, letterSpacing: '0.08em' }}>SLOT </span><span className="num">{n}</span></span>
                    <span className={`badge tone-${clash ? 'red' : 'green'}`}>{clash ? 'Taken' : 'Free'}</span>
                  </div>
                  <Timeline day={day} blocks={blocks} pick={startAt != null ? { start: startAt, end: endAt } : null} clash={!!clash} now={now} />
                  <span className="muted" style={{ fontSize: 12.5, textAlign: 'left' }}>
                    {clash
                      ? `Booked ${formatTime(clash.startAt)} – ${formatTime(clash.endAt)}${clash.status === 'INSIDE' ? ' (car still inside)' : ''}`
                      : 'Free for your time'}
                  </span>
                </button>
              ))}
            </div>
          )}
          <div className="tl-legend muted"><span><i className="sw block" /> Booked (incl. {config.bufferMin}-min gaps)</span><span><i className="sw pick" /> Your time</span></div>
          {errors.slot && <span className="error" style={{ color: 'var(--red)', fontSize: 13 }}>{errors.slot}</span>}
          {noneFree && <div className="alert tone-amber"><Icon name="clock" /><div>Both slots are booked at this time. Try a different start time or length.</div></div>}
        </section>

        <section className="card stack">
          <div className="card-title">3. Your details</div>
          <div className="form-grid two">
            <Field label="Full name" error={errors.name}>
              <input className={`input${errors.name ? ' invalid' : ''}`} value={form.name} onChange={set('name')} autoComplete="name" placeholder="Rahul Sharma" />
            </Field>
            <Field label="Mobile number" error={errors.mobile} hint="Used to find your booking later.">
              <input className={`input${errors.mobile ? ' invalid' : ''}`} value={form.mobile} onChange={set('mobile')} inputMode="tel" autoComplete="tel" placeholder="98765 43210" />
            </Field>
            <Field label="Email" error={errors.email}>
              <input className={`input${errors.email ? ' invalid' : ''}`} value={form.email} onChange={set('email')} inputMode="email" autoComplete="email" placeholder="you@example.com" />
            </Field>
            <Field label="Vehicle number" error={errors.vehicleNo}>
              <input className={`input upper${errors.vehicleNo ? ' invalid' : ''}`} value={form.vehicleNo} onChange={set('vehicleNo')} autoCapitalize="characters" placeholder="MH12AB1234" />
            </Field>
          </div>
        </section>

        <section className="card stack">
          <div className="card-title">4. Pay</div>
          <div className="price-bar">
            <div>
              <div className="muted" style={{ fontSize: 13, fontWeight: 600 }}>Total to pay</div>
              <div className="amount">{formatINR(price)}</div>
            </div>
            <div className="muted" style={{ fontSize: 13, textAlign: 'right' }}>
              Slot {form.slot ?? '–'} · {minutesLabel(minutes)}<br />
              {startAt != null && <>{dayLabel(startAt, now)}, {formatTime(startAt)} – {formatTime(endAt)}<br /></>}
              {formatINR(rate)} / hour
            </div>
          </div>
          <div className="pay-methods" role="radiogroup" aria-label="Payment method">
            {PAY_METHODS.map(([value, label]) => (
              <button key={value} type="button" role="radio" aria-checked={form.payMethod === value} className={form.payMethod === value ? 'active' : ''} onClick={() => setForm((f) => ({ ...f, payMethod: value }))}>{label}</button>
            ))}
          </div>
        </section>

        {serverError && (
          <div className="alert tone-red"><Icon name="alert" /><div><strong>Could not book</strong>{serverError}</div></div>
        )}

        <button className="btn btn-success btn-lg btn-block" type="submit" disabled={submitting || startAt == null}>
          {submitting ? <><Spinner /> {retrying ? 'Reconnecting to the server…' : 'Processing payment…'}</> : <>Pay {formatINR(price)} and book</>}
        </button>
        <p className="muted" style={{ fontSize: 12.5, textAlign: 'center' }}>
          Demo payment, no real money is charged. Cancel before the start time for a full refund.
          Staying past {config.bufferMin} min after your end time costs {formatINR(Math.round((config.overstayBlockMin / 60) * rate))} per {config.overstayBlockMin} min.
        </p>
      </form>
    </DriverLayout>
  );
}
