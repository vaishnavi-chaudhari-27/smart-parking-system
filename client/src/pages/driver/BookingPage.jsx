// One page per booking: QR pass, live status, countdowns for each phase of the time window,
// cancel (before start) and the final bill. Rules: docs/booking_rules.md.
import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { DriverLayout, BookingBadge, Spinner, useToast } from '../../components/ui.jsx';
import { Icon } from '../../components/Icon.jsx';
import { api } from '../../lib/api.js';
import { socket } from '../../lib/socket.js';
import { useConfig, useNow, useOnConnect } from '../../lib/hooks.js';
import { rememberBooking } from '../../lib/myBookings.js';
import {
  formatINR, formatCountdown, formatDateTime, formatDuration, formatTime, formatWindow, minutesLabel, shortId, overstayEstimate,
} from '../../lib/format.js';

const ms = (d) => new Date(d).getTime();

// Every step reached so far gets a tick; the latest reached step is highlighted.
function Steps({ b }) {
  const labels = ['Booked & paid', 'Parked', 'Exited'];
  const reached = b.status === 'COMPLETED' ? 2 : b.status === 'INSIDE' ? 1 : 0;
  return (
    <div className="steps" aria-label="Booking progress">
      {labels.map((label, i) => (
        <div key={label} style={{ display: 'contents' }}>
          {i > 0 && <div className={`bar${i <= reached ? ' done' : ''}`} />}
          <div className={`st${i <= reached ? ' done' : ''}${i === reached ? ' now' : ''}`} aria-current={i === reached ? 'step' : undefined}>
            <span className="c">{i <= reached ? <Icon name="check" size={14} stroke={3} /> : i + 1}</span>
            {label}
          </div>
        </div>
      ))}
    </div>
  );
}

function TimerBox({ tone, title, sub, time }) {
  return (
    <div className={`timer-box tone-${tone}`}>
      <div><b>{title}</b><div style={{ fontSize: 13 }}>{sub}</div></div>
      <span className="t">{time}</span>
    </div>
  );
}

// Which phase of the window are we in? Each phase has its own countdown.
function Timer({ b, now, config }) {
  const start = ms(b.startAt);
  const end = ms(b.endAt);
  const opens = ms(b.entryOpensAt);
  const freeUntil = ms(b.freeExitUntil);

  if (b.status === 'BOOKED') {
    if (now < opens) {
      return <TimerBox tone="amber" title="Gate entry opens in" sub={`${formatWindow(b.startAt, b.endAt, now)} · entry from ${formatTime(opens)}`} time={formatCountdown(opens - now)} />;
    }
    return (
      <TimerBox
        tone={end - now < 10 * 60000 ? 'red' : 'green'}
        title="Entry open: scan your QR at the gate"
        sub={`Booking ${now < start ? 'starts' : 'started'} at ${formatTime(start)} · enter before ${formatTime(end)}`}
        time={formatCountdown(end - now)}
      />
    );
  }
  if (b.status === 'INSIDE') {
    if (now < end) {
      return <TimerBox tone="blue" title="Parking time remaining" sub={`Entered ${formatTime(b.entryAt)} · booked until ${formatTime(end)}`} time={formatCountdown(end - now)} />;
    }
    if (now <= freeUntil) {
      return <TimerBox tone="amber" title="Time is up. Leave free within" sub={`Booking ended at ${formatTime(end)} · ${config?.bufferMin ?? 5} min grace`} time={formatCountdown(freeUntil - now)} />;
    }
    const block = config?.overstayBlockMin ?? 15;
    const extra = config ? overstayEstimate(b.endAt, now, config) : 0;
    return (
      <TimerBox
        tone="red"
        title={`Overstay: ${formatINR(extra)} so far`}
        sub={`Booking ended at ${formatTime(end)} · ${formatINR(Math.round((block / 60) * (config?.ratePerHour ?? 0)))} per started ${block} min, paid at exit`}
        time={`+${formatCountdown(now - end)}`}
      />
    );
  }
  if (b.status === 'COMPLETED' && b.entryAt && b.exitAt) {
    return (
      <TimerBox
        tone="green"
        title="Thanks for parking with us"
        sub={`Exited ${formatDateTime(b.exitAt)}${b.extraAmount ? ` · overstay ${b.overstayMin} min, ${formatINR(b.extraAmount)} charged` : ''}`}
        time={<span style={{ fontSize: 20, whiteSpace: 'nowrap' }}>{formatDuration(ms(b.exitAt) - ms(b.entryAt))}</span>}
      />
    );
  }
  return null;
}

function CancelBox({ b, onCancelled }) {
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function cancel() {
    setBusy(true);
    setError('');
    try {
      onCancelled(await api(`/bookings/${b.id}/cancel`, { method: 'POST' }));
    } catch (err) {
      setError(err.message);
      setConfirm(false);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card stack">
      {error && <div className="alert tone-red"><Icon name="alert" /><div>{error}</div></div>}
      {confirm ? (
        <>
          <div>Cancel this booking? {formatINR(b.amount)} will be refunded to your {b.payMethod}.</div>
          <div className="row">
            <button className="btn btn-danger" onClick={cancel} disabled={busy}>{busy ? <Spinner size={14} /> : null} Yes, cancel booking</button>
            <button className="btn" onClick={() => setConfirm(false)} disabled={busy}>Keep it</button>
          </div>
        </>
      ) : (
        <div className="row between">
          <span className="muted" style={{ fontSize: 13.5 }}>Plans changed? Cancel before {formatTime(b.startAt)} for a full refund.</span>
          <button className="btn btn-sm" onClick={() => setConfirm(true)}>Cancel booking</button>
        </div>
      )}
    </section>
  );
}

function Pass({ b, now }) {
  const toast = useToast();
  const active = b.status === 'BOOKED' || b.status === 'INSIDE';

  async function copyId() {
    try {
      await navigator.clipboard.writeText(b.id);
      toast('Booking ID copied', 'green');
    } catch {
      toast(`Booking ID: ${b.id}`, 'gray');
    }
  }

  return (
    <section className="card pass">
      <div className="pass-head">
        <div>
          <div className="label">Parking pass</div>
          <div className="big">{b.name}</div>
          <div style={{ opacity: 0.85, fontSize: 14, marginTop: 2 }} className="mono">{b.vehicleNo}</div>
        </div>
        <div className="pass-slot"><div className="label">Slot</div><div className="n">{b.slot}</div></div>
      </div>
      <div className="pass-body">
        {b.qrDataUrl ? (
          <div className={`qr-box${active ? '' : ' inactive'}`}>
            <img src={b.qrDataUrl} alt="QR code gate pass" />
            <div className="row" style={{ justifyContent: 'center' }}>
              <a className="btn btn-sm" href={b.qrDataUrl} download={`smartpark-pass-${shortId(b.id)}.png`}><Icon name="download" size={16} /> Save QR</a>
              <button className="btn btn-sm" onClick={copyId}><Icon name="copy" size={16} /> Copy booking ID</button>
            </div>
            <p className="muted" style={{ fontSize: 13, textAlign: 'center' }}>
              {b.status === 'INSIDE' ? 'Show this QR again at the gate to exit.' : 'Show this QR to the gate camera. Turn your screen brightness up and hold it 10–20 cm away.'}
            </p>
          </div>
        ) : (
          <div className="center-empty" style={{ padding: 16 }}>
            <Icon name="qr" size={40} />
            <span>{b.status === 'COMPLETED' ? 'This pass has been used.' : 'This pass is no longer valid.'}</span>
          </div>
        )}
        <hr className="pass-divider" />
        <div className="kv">
          <div><span>Booking ID</span><b className="mono">#{shortId(b.id)}</b></div>
          <div><span>Status</span><BookingBadge status={b.status} /></div>
          <div><span>Booked time</span><b>{formatWindow(b.startAt, b.endAt, now)}</b></div>
          <div><span>Duration</span><b>{minutesLabel(b.minutes)}</b></div>
          <div><span>Entry</span><b>{formatDateTime(b.entryAt)}</b></div>
          <div><span>Exit</span><b>{formatDateTime(b.exitAt)}</b></div>
          <div><span>Paid ({b.payMethod})</span><b>{formatINR(b.amount)}</b></div>
          {b.extraAmount > 0 && <div><span>Overstay ({b.overstayMin} min)</span><b>+ {formatINR(b.extraAmount)}</b></div>}
          {b.refundAmount > 0 && <div><span>Refunded</span><b>− {formatINR(b.refundAmount)}</b></div>}
          {(b.extraAmount > 0 || b.refundAmount > 0) && <div><span>Total</span><b>{formatINR(b.totalPaid)}</b></div>}
        </div>
      </div>
    </section>
  );
}

export default function BookingPage() {
  const { id } = useParams();
  const [b, setB] = useState(null);
  const [error, setError] = useState('');
  const [alert, setAlert] = useState(null);
  const now = useNow(1000);
  const config = useConfig();

  useEffect(() => {
    let alive = true;
    api(`/bookings/${id}`)
      .then((data) => {
        if (!alive) return;
        setB(data);
        rememberBooking(data);
      })
      .catch((err) => alive && setError(err.message));
    return () => {
      alive = false;
    };
  }, [id]);

  // Live updates for this booking (re-join the room after every reconnect).
  useOnConnect(() => socket.emit('booking:join', { bookingId: id }), [id]);
  useEffect(() => {
    const onUpdate = (u) => {
      if (u.id !== id) return;
      const { alert: a, ...data } = u;
      setB(data);
      if (a !== undefined) setAlert(a);
    };
    socket.on('booking:update', onUpdate);
    return () => {
      socket.off('booking:update', onUpdate);
      socket.emit('booking:leave', { bookingId: id });
    };
  }, [id]);

  useEffect(() => {
    if (b && b.status !== 'INSIDE') setAlert(null);
  }, [b]);

  if (error) {
    return (
      <DriverLayout>
        <div className="card center-empty">
          <Icon name="alert" size={36} />
          <b style={{ color: 'var(--text)' }}>{error}</b>
          <Link to="/find" className="btn">Find my booking</Link>
        </div>
      </DriverLayout>
    );
  }
  if (!b) return <DriverLayout><div className="center-empty"><Spinner /> Loading your booking…</div></DriverLayout>;

  const canCancel = b.status === 'BOOKED' && !b.pendingAction && now < ms(b.startAt);

  return (
    <DriverLayout>
      <div className="row between">
        <Link to="/" className="btn btn-ghost btn-sm"><Icon name="arrowLeft" size={16} /> Slots</Link>
        <span className="muted mono" style={{ fontSize: 13 }}>#{shortId(b.id)}</span>
      </div>

      {alert?.type === 'WRONG_SLOT' && (
        <div className="alert tone-magenta" role="alert">
          <Icon name="alert" size={22} />
          <div><strong>Wrong slot!</strong>You parked in slot {alert.slot}. Please move to your slot {alert.correctSlot}.</div>
        </div>
      )}
      {b.pendingAction === 'ENTRY' && (
        <div className="alert tone-green"><Icon name="gate" size={22} /><div><strong>Gate is opening</strong>Drive through and park in slot {b.slot}.</div></div>
      )}
      {b.pendingAction === 'EXIT' && (
        <div className="alert tone-blue"><Icon name="gate" size={22} /><div><strong>Gate is opening</strong>Drive safe!</div></div>
      )}
      {b.status === 'EXPIRED' && (
        <div className="alert tone-gray"><Icon name="clock" size={22} /><div><strong>This booking expired</strong>The car did not enter before {formatTime(b.endAt)}, so the time was not used (no refund). <Link to="/book">Book again</Link>.</div></div>
      )}
      {b.status === 'CANCELLED' && (
        <div className="alert tone-gray"><Icon name="check" size={22} /><div><strong>Booking cancelled</strong>{formatINR(b.refundAmount)} refunded to your {b.payMethod}. <Link to="/book">Book another time</Link>.</div></div>
      )}

      <section className="card"><Steps b={b} /></section>
      <Timer b={b} now={now} config={config} />
      <Pass b={b} now={now} />
      {canCancel && <CancelBox b={b} onCancelled={setB} />}
    </DriverLayout>
  );
}
