// One page per booking. It adapts to the booking state:
// unpaid -> mock payment; paid -> QR pass with live status, timers and wrong-slot alerts.
import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { DriverLayout, BookingBadge, Spinner, useToast } from '../../components/ui.jsx';
import { Icon } from '../../components/Icon.jsx';
import { api } from '../../lib/api.js';
import { socket } from '../../lib/socket.js';
import { useNow, useOnConnect } from '../../lib/hooks.js';
import { rememberBooking } from '../../lib/myBookings.js';
import { formatINR, formatCountdown, formatDateTime, formatDuration, shortId, hoursLabel } from '../../lib/format.js';

// Every step reached so far gets a tick; the latest reached step is highlighted.
function Steps({ b }) {
  const labels = ['Booked', 'Paid', 'Parked', 'Exited'];
  const reached = b.status === 'COMPLETED' ? 3 : b.status === 'INSIDE' ? 2 : b.paid ? 1 : 0;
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

function Timer({ b, now }) {
  if (b.status === 'RESERVED') {
    const left = new Date(b.validUntil).getTime() - now;
    return (
      <div className={`timer-box ${left < 5 * 60000 ? 'tone-red' : 'tone-amber'}`}>
        <div>
          <b>{b.paid ? 'Arrive at the gate within' : 'Complete payment within'}</b>
          <div style={{ fontSize: 13 }}>Your slot is held until {formatDateTime(b.validUntil)}</div>
        </div>
        <span className="t">{formatCountdown(left)}</span>
      </div>
    );
  }
  if (b.status === 'INSIDE' && b.paidUntil) {
    const left = new Date(b.paidUntil).getTime() - now;
    const over = left < 0;
    return (
      <div className={`timer-box ${over ? 'tone-red' : 'tone-blue'}`}>
        <div>
          <b>{over ? 'Over your booked time by' : 'Parking time remaining'}</b>
          <div style={{ fontSize: 13 }}>Entered {formatDateTime(b.entryAt)} · paid for {hoursLabel(b.hours, b.minutesPerBilledHour)}</div>
        </div>
        <span className="t">{over ? '+' : ''}{formatCountdown(Math.abs(left))}</span>
      </div>
    );
  }
  if (b.status === 'COMPLETED' && b.entryAt && b.exitAt) {
    return (
      <div className="timer-box tone-green">
        <div><b>Thanks for parking with us</b><div style={{ fontSize: 13 }}>Exited {formatDateTime(b.exitAt)}</div></div>
        <span className="t" style={{ fontSize: 20 }}>{formatDuration(new Date(b.exitAt) - new Date(b.entryAt))}</span>
      </div>
    );
  }
  return null;
}

function Payment({ b, onPaid }) {
  const [method, setMethod] = useState('UPI');
  const [paying, setPaying] = useState(false);
  const [error, setError] = useState('');

  async function pay() {
    setPaying(true);
    setError('');
    try {
      await new Promise((r) => setTimeout(r, 900)); // a short "processing" moment, like a real gateway
      onPaid(await api(`/bookings/${b.id}/pay`, { method: 'POST' }));
    } catch (err) {
      setError(err.message);
    } finally {
      setPaying(false);
    }
  }

  return (
    <section className="card stack">
      <div className="card-title"><Icon name="rupee" size={18} /> Payment</div>
      <div className="price-bar">
        <div>
          <div className="muted" style={{ fontSize: 13, fontWeight: 600 }}>Amount due</div>
          <div className="amount">{formatINR(b.amount)}</div>
        </div>
        <div className="muted" style={{ fontSize: 13, textAlign: 'right' }}>Slot {b.slot} · {b.hours} h<br />{b.vehicleNo}</div>
      </div>
      <div className="pay-methods" role="radiogroup" aria-label="Payment method">
        {['UPI', 'Card', 'Wallet'].map((m) => (
          <button key={m} type="button" role="radio" aria-checked={method === m} className={method === m ? 'active' : ''} onClick={() => setMethod(m)}>{m}</button>
        ))}
      </div>
      {error && <div className="alert tone-red"><Icon name="alert" /><div>{error}</div></div>}
      <button className="btn btn-success btn-lg btn-block" onClick={pay} disabled={paying}>
        {paying ? <><Spinner /> Processing payment…</> : <>Pay {formatINR(b.amount)} with {method}</>}
      </button>
      <p className="muted" style={{ fontSize: 12.5, textAlign: 'center' }}>Demo payment. No real money is charged.</p>
    </section>
  );
}

function Pass({ b }) {
  const toast = useToast();
  const active = b.status === 'RESERVED' || b.status === 'INSIDE';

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
          <div><span>Duration</span><b>{hoursLabel(b.hours, b.minutesPerBilledHour)}</b></div>
          <div><span>Amount paid</span><b>{formatINR(b.amount)}</b></div>
          <div><span>Entry</span><b>{formatDateTime(b.entryAt)}</b></div>
          <div><span>Exit</span><b>{formatDateTime(b.exitAt)}</b></div>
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
        <div className="alert tone-gray"><Icon name="clock" size={22} /><div><strong>This booking expired</strong>The hold time ran out. <Link to="/">Book again</Link>.</div></div>
      )}

      <section className="card"><Steps b={b} /></section>
      <Timer b={b} now={now} />
      {b.status === 'RESERVED' && !b.paid ? <Payment b={b} onPaid={setB} /> : <Pass b={b} />}
    </DriverLayout>
  );
}
