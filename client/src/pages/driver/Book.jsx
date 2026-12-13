import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams, Link } from 'react-router-dom';
import { DriverLayout, SlotBadge, Spinner } from '../../components/ui.jsx';
import { Icon } from '../../components/Icon.jsx';
import { useSlots, useConfig } from '../../lib/hooks.js';
import { api } from '../../lib/api.js';
import { rememberBooking } from '../../lib/myBookings.js';
import { formatINR, hoursLabel } from '../../lib/format.js';

// Same rules as the server (server/src/services/validate.js), checked early for instant feedback.
function validate(f) {
  const e = {};
  const mobile = f.mobile.replace(/[\s-]/g, '').replace(/^\+91/, '');
  if (f.name.trim().length < 2) e.name = 'Please enter your name.';
  if (!/^[6-9]\d{9}$/.test(mobile)) e.mobile = 'Enter a valid 10-digit mobile number.';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(f.email.trim())) e.email = 'Enter a valid email address.';
  if (!/^[A-Z0-9]{4,12}$/.test(f.vehicleNo.toUpperCase().replace(/[\s-]/g, ''))) e.vehicleNo = 'Enter a valid vehicle number, e.g. MH12AB1234.';
  if (!f.slot) e.slot = 'Choose a slot.';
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

export default function Book() {
  const [params] = useSearchParams();
  const slots = useSlots();
  const config = useConfig();
  const navigate = useNavigate();
  const [form, setForm] = useState({
    name: '', mobile: '', email: '', vehicleNo: '', slot: Number(params.get('slot')) || null, hours: 1,
  });
  const [errors, setErrors] = useState({});
  const [touched, setTouched] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [serverError, setServerError] = useState('');

  const maxHours = config?.maxHours ?? 24;
  const rate = config?.ratePerHour ?? 0;
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  // If the chosen slot gets taken while the form is open, clear the choice.
  useEffect(() => {
    if (!slots || !form.slot) return;
    const s = slots.find((x) => x.number === form.slot);
    if (s && s.status !== 'AVAILABLE') setForm((f) => ({ ...f, slot: null }));
  }, [slots, form.slot]);

  useEffect(() => {
    if (touched) setErrors(validate(form));
  }, [form, touched]);

  async function submit(e) {
    e.preventDefault();
    setTouched(true);
    setServerError('');
    const v = validate(form);
    setErrors(v);
    if (Object.keys(v).length) return;
    setSubmitting(true);
    try {
      const booking = await api('/bookings', { method: 'POST', body: form });
      rememberBooking(booking);
      navigate(`/booking/${booking.id}`);
    } catch (err) {
      setErrors(err.fields || {});
      setServerError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  const noneFree = slots && !slots.some((s) => s.status === 'AVAILABLE');

  return (
    <DriverLayout>
      <div className="row">
        <Link to="/" className="btn btn-ghost btn-sm"><Icon name="arrowLeft" size={16} /> Back</Link>
      </div>
      <div>
        <h1 style={{ fontSize: 26, fontWeight: 800 }}>Book a parking slot</h1>
        <p className="muted" style={{ marginTop: 6 }}>Takes about a minute. You pay on the next screen.</p>
      </div>

      <form className="stack" onSubmit={submit} noValidate>
        <section className="card stack">
          <div className="card-title">1. Choose your slot</div>
          {!slots ? <Spinner /> : (
            <div className="slot-pick" role="radiogroup" aria-label="Slot">
              {slots.map((s) => {
                const free = s.status === 'AVAILABLE';
                return (
                  <button
                    type="button"
                    key={s.number}
                    role="radio"
                    aria-checked={form.slot === s.number}
                    aria-disabled={!free}
                    className={form.slot === s.number ? 'active' : ''}
                    onClick={() => free && setForm((f) => ({ ...f, slot: s.number }))}
                  >
                    <span className="muted" style={{ fontSize: 12, fontWeight: 700, letterSpacing: '0.08em' }}>SLOT</span>
                    <span className="num">{s.number}</span>
                    <SlotBadge status={s.status} />
                  </button>
                );
              })}
            </div>
          )}
          {errors.slot && <span className="error" style={{ color: 'var(--red)', fontSize: 13 }}>{errors.slot}</span>}
          {noneFree && <div className="alert tone-amber"><Icon name="clock" /><div>No slot is free right now. Keep this page open; it updates live.</div></div>}
        </section>

        <section className="card stack">
          <div className="card-title">2. Your details</div>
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
          <div className="card-title">3. How long?</div>
          <div className="row between">
            <div className="stepper">
              <button type="button" aria-label="Fewer hours" disabled={form.hours <= 1} onClick={() => setForm((f) => ({ ...f, hours: f.hours - 1 }))}>−</button>
              <span className="val">{form.hours} hour{form.hours === 1 ? '' : 's'}</span>
              <button type="button" aria-label="More hours" disabled={form.hours >= maxHours} onClick={() => setForm((f) => ({ ...f, hours: f.hours + 1 }))}>+</button>
            </div>
            <span className="muted" style={{ fontSize: 13.5 }}>{formatINR(rate)} / hour</span>
          </div>
          {config && config.minutesPerBilledHour !== 60 && (
            <span className="muted" style={{ fontSize: 13 }}>Demo mode: {hoursLabel(form.hours, config.minutesPerBilledHour)}.</span>
          )}
          <div className="price-bar">
            <div>
              <div className="muted" style={{ fontSize: 13, fontWeight: 600 }}>Total to pay</div>
              <div className="amount">{formatINR(form.hours * rate)}</div>
            </div>
            <div className="muted" style={{ fontSize: 13, textAlign: 'right' }}>
              Slot {form.slot ?? '–'}<br />{form.hours} × {formatINR(rate)}
            </div>
          </div>
        </section>

        {serverError && (
          <div className="alert tone-red"><Icon name="alert" /><div><strong>Could not book</strong>{serverError}</div></div>
        )}

        <button className="btn btn-primary btn-lg btn-block" type="submit" disabled={submitting || noneFree}>
          {submitting ? <><Spinner /> Booking…</> : <>Continue to payment <Icon name="arrowRight" size={18} /></>}
        </button>
        {config && (
          <p className="muted" style={{ fontSize: 13, textAlign: 'center' }}>
            Your slot is held for {config.reservationHoldMin} minutes. Pay and arrive within that time.
          </p>
        )}
      </form>
    </DriverLayout>
  );
}
