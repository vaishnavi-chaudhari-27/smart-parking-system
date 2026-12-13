import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { DriverLayout, SlotCard, BookingBadge, Spinner } from '../../components/ui.jsx';
import { Icon } from '../../components/Icon.jsx';
import { useSlots, useConfig } from '../../lib/hooks.js';
import { getMyBookings, forgetBooking } from '../../lib/myBookings.js';
import { api } from '../../lib/api.js';
import { formatINR, shortId } from '../../lib/format.js';

function MyBookings() {
  const [items, setItems] = useState(null);

  useEffect(() => {
    const saved = getMyBookings();
    Promise.all(
      saved.map((b) => api(`/bookings/${b.id}`).catch((err) => {
        if (err.status === 404) forgetBooking(b.id);
        return null;
      }))
    ).then((list) => setItems(list.filter(Boolean)));
  }, []);

  if (!items || items.length === 0) return null;
  return (
    <section className="card">
      <div className="card-title"><Icon name="ticket" size={18} /> Your bookings on this device</div>
      <div className="list" style={{ marginTop: 8 }}>
        {items.map((b) => (
          <Link key={b.id} to={`/booking/${b.id}`} className="list-item">
            <div className="avatar">{b.slot}</div>
            <div className="grow">
              <b>{b.vehicleNo}</b>
              <div className="muted" style={{ fontSize: 13 }}>Booking #{shortId(b.id)} · {formatINR(b.amount)}{b.paid ? '' : ' · unpaid'}</div>
            </div>
            <BookingBadge status={b.status} />
            <Icon name="arrowRight" size={18} className="muted" />
          </Link>
        ))}
      </div>
    </section>
  );
}

export default function Home() {
  const slots = useSlots();
  const config = useConfig();
  const navigate = useNavigate();
  const freeCount = slots?.filter((s) => s.status === 'AVAILABLE').length ?? 0;

  return (
    <DriverLayout>
      <section className="hero">
        <div className="live-pill">Live</div>
        <h1>Park smarter. Skip the queue.</h1>
        <p>Book a slot in seconds, pay online and drive in with your QR pass. The gate opens for you automatically.</p>
        <div className="hero-stats">
          <div className="hero-stat"><b>{slots ? freeCount : '–'}</b> of {slots?.length ?? 2} slots free</div>
          {config && <div className="hero-stat"><b>{formatINR(config.ratePerHour)}</b> per hour</div>}
        </div>
      </section>

      <section className="stack">
        <div className="section-head">
          <h2>Parking slots</h2>
          <span className="muted" style={{ fontSize: 13 }}>Updates live</span>
        </div>
        {!slots ? (
          <div className="center-empty"><Spinner /> Loading slots…</div>
        ) : (
          <div className="slots-grid">
            {slots.map((s) => (
              <SlotCard key={s.number} slot={s} onBook={(n) => navigate(`/book?slot=${n}`)} />
            ))}
          </div>
        )}
        {slots && freeCount === 0 && (
          <div className="alert tone-amber">
            <Icon name="clock" />
            <div><strong>All slots are taken right now</strong>This page updates live. A slot will show up here as soon as one is free.</div>
          </div>
        )}
      </section>

      <MyBookings />

      <section className="card">
        <div className="card-title">How it works</div>
        <div className="how" style={{ marginTop: 14 }}>
          <div className="how-step"><span className="n">1</span><div><b>Book & pay</b><span>Choose a slot and duration, then pay online.</span></div></div>
          <div className="how-step"><span className="n">2</span><div><b>Show your QR</b><span>Hold your pass up to the gate camera. The gate opens.</span></div></div>
          <div className="how-step"><span className="n">3</span><div><b>Park & exit</b><span>Park in your slot. Scan again to leave.</span></div></div>
        </div>
        <div className="row" style={{ marginTop: 16 }}>
          <Link to="/find" className="btn btn-sm"><Icon name="search" size={16} /> Find an existing booking</Link>
        </div>
      </section>
    </DriverLayout>
  );
}
