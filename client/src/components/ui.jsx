// Small shared UI pieces.
import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { Link, NavLink } from 'react-router-dom';
import { Icon } from './Icon.jsx';
import { SLOT_META, BOOKING_META, formatTime, dayLabel } from '../lib/format.js';
import { useSocketConnected } from '../lib/hooks.js';

export function Badge({ tone = 'gray', children, pulse = false }) {
  return <span className={`badge tone-${tone}${pulse ? ' pulse' : ''}`}>{children}</span>;
}

export function SlotBadge({ status }) {
  const meta = SLOT_META[status] || { label: status, tone: 'gray' };
  return <Badge tone={meta.tone} pulse={status === 'WRONG_SLOT'}>{meta.label}</Badge>;
}

export function BookingBadge({ status }) {
  const meta = BOOKING_META[status] || { label: status, tone: 'gray' };
  return <Badge tone={meta.tone}>{meta.label}</Badge>;
}

export function Spinner({ size = 18 }) {
  return <span className="spinner" style={{ width: size, height: size }} aria-label="Loading" />;
}

export function Dot({ on, label }) {
  return (
    <span className={`dot-status ${on ? 'on' : 'off'}`}>
      <span className="dot" />
      {label}
    </span>
  );
}

// "In use until 11:30 am" / "Next booking: Today 2:00 pm – 3:00 pm" / "No bookings ahead".
export function SlotWhen({ slot, now = Date.now() }) {
  const range = (w) => `${formatTime(w.startAt)} – ${formatTime(w.endAt)}`;
  return (
    <div className="slot-when">
      {slot.current && <div>Booked <b>{range(slot.current)}</b></div>}
      {slot.next
        ? <div>Next: <b>{dayLabel(slot.next.startAt, now)}, {range(slot.next)}</b></div>
        : !slot.current && <div>No bookings ahead</div>}
    </div>
  );
}

// Driver-facing slot card. Status is "right now"; later times can always be booked.
// A wrong-slot car is the gate/admin's business: other drivers just see the slot as occupied.
export function SlotCard({ slot, onBook, now, selected = false, compact = false }) {
  const status = slot.status === 'WRONG_SLOT' ? 'OCCUPIED' : slot.status;
  const meta = SLOT_META[status] || SLOT_META.AVAILABLE;
  return (
    <div className={`slot-card tone-${meta.tone}${selected ? ' selected' : ''}${compact ? ' compact' : ''}`}>
      <div className="slot-card-top">
        <span className="slot-label">Slot</span>
        <span className={`slot-icon tone-${meta.tone}`}>
          <Icon name={meta.icon} size={18} />
        </span>
      </div>
      <div className="slot-number">{slot.number}</div>
      <SlotBadge status={status} />
      <SlotWhen slot={slot} now={now} />
      {onBook && (
        <button className="btn btn-primary btn-block" onClick={() => onBook(slot.number)}>
          Book this slot
        </button>
      )}
    </div>
  );
}

// True only after the socket has been disconnected for `ms` (avoids a flash while first connecting).
function useLongDisconnect(ms = 2500) {
  const connected = useSocketConnected();
  const [long, setLong] = useState(false);
  useEffect(() => {
    if (connected) {
      setLong(false);
      return undefined;
    }
    const t = setTimeout(() => setLong(true), ms);
    return () => clearTimeout(t);
  }, [connected, ms]);
  return long;
}

export function DriverLayout({ children }) {
  const disconnected = useLongDisconnect();
  return (
    <div className="driver">
      <header className="topbar">
        <div className="topbar-inner">
          <Link to="/" className="brand">
            <span className="brand-mark"><Icon name="car" size={20} /></span>
            <span>SmartPark</span>
          </Link>
          <nav className="topnav">
            <NavLink to="/" end>Slots</NavLink>
            <NavLink to="/find">My booking</NavLink>
          </nav>
        </div>
      </header>
      {disconnected && (
        <div className="conn-banner">
          <Spinner size={14} /> Reconnecting to live updates…
        </div>
      )}
      <main className="driver-main">{children}</main>
      <footer className="driver-footer">SmartPark · QR + IoT smart parking prototype</footer>
    </div>
  );
}

// --- Toasts ---
const ToastContext = createContext(() => {});

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const push = useCallback((message, tone = 'gray') => {
    const id = Math.random().toString(36).slice(2);
    setToasts((t) => [...t, { id, message, tone }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 3500);
  }, []);
  return (
    <ToastContext.Provider value={push}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast tone-${t.tone}`}>{t.message}</div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export const useToast = () => useContext(ToastContext);
