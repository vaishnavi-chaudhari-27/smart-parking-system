// Small shared UI pieces.
import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { Link, NavLink } from 'react-router-dom';
import { Icon } from './Icon.jsx';
import { SLOT_META, BOOKING_META } from '../lib/format.js';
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

// Driver-facing slot card.
export function SlotCard({ slot, onBook, selected = false, compact = false }) {
  const meta = SLOT_META[slot.status] || SLOT_META.AVAILABLE;
  const available = slot.status === 'AVAILABLE';
  return (
    <div className={`slot-card tone-${meta.tone}${selected ? ' selected' : ''}${compact ? ' compact' : ''}`}>
      <div className="slot-card-top">
        <span className="slot-label">Slot</span>
        <span className={`slot-icon tone-${meta.tone}`}>
          <Icon name={meta.icon} size={18} />
        </span>
      </div>
      <div className="slot-number">{slot.number}</div>
      <SlotBadge status={slot.status} />
      {onBook && (
        <button className="btn btn-primary btn-block" disabled={!available} onClick={() => onBook(slot.number)}>
          {available ? 'Book this slot' : 'Not available'}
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
