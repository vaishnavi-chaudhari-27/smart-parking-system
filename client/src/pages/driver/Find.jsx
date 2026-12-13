import { useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { DriverLayout, Spinner } from '../../components/ui.jsx';
import { Icon } from '../../components/Icon.jsx';
import { api } from '../../lib/api.js';
import { getMyBookings, rememberBooking } from '../../lib/myBookings.js';
import { shortId } from '../../lib/format.js';

export default function Find() {
  const navigate = useNavigate();
  const [mobile, setMobile] = useState('');
  const [id, setId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const saved = getMyBookings();

  async function submit(e) {
    e.preventDefault();
    setError('');
    if (!mobile.trim() || !id.trim()) {
      setError('Enter both your mobile number and booking ID.');
      return;
    }
    setBusy(true);
    try {
      const b = await api(`/bookings/lookup?mobile=${encodeURIComponent(mobile)}&id=${encodeURIComponent(id.trim().replace(/^#/, ''))}`);
      rememberBooking(b);
      navigate(`/booking/${b.id}`);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <DriverLayout>
      <div>
        <h1 style={{ fontSize: 26, fontWeight: 800 }}>Find my booking</h1>
        <p className="muted" style={{ marginTop: 6 }}>Open your QR pass again using your mobile number and booking ID.</p>
      </div>

      {saved.length > 0 && (
        <section className="card">
          <div className="card-title">On this device</div>
          <div className="list" style={{ marginTop: 6 }}>
            {saved.map((b) => (
              <Link key={b.id} to={`/booking/${b.id}`} className="list-item">
                <div className="avatar">{b.slot}</div>
                <div className="grow"><b>{b.vehicleNo}</b><div className="muted" style={{ fontSize: 13 }}>Booking #{shortId(b.id)}</div></div>
                <Icon name="arrowRight" size={18} className="muted" />
              </Link>
            ))}
          </div>
        </section>
      )}

      <form className="card stack" onSubmit={submit} noValidate>
        <div className="field">
          <label htmlFor="mobile">Mobile number</label>
          <input id="mobile" className="input" value={mobile} onChange={(e) => setMobile(e.target.value)} inputMode="tel" placeholder="98765 43210" />
        </div>
        <div className="field">
          <label htmlFor="bid">Booking ID</label>
          <input id="bid" className="input mono" value={id} onChange={(e) => setId(e.target.value)} placeholder="24-character ID from your pass" autoCapitalize="none" spellCheck={false} />
          <span className="hint">Use "Copy booking ID" on your pass to get the full ID.</span>
        </div>
        {error && <div className="alert tone-red"><Icon name="alert" /><div>{error}</div></div>}
        <button className="btn btn-primary btn-lg btn-block" disabled={busy}>
          {busy ? <><Spinner /> Searching…</> : <><Icon name="search" size={18} /> Find booking</>}
        </button>
      </form>
    </DriverLayout>
  );
}
