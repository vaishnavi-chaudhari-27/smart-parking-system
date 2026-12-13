// Admin dashboard: live status, stats, slots, gate/buzzer controls, simulator, bookings, event log.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Icon } from '../../components/Icon.jsx';
import { Badge, SlotBadge, BookingBadge, SlotWhen, Spinner, useToast } from '../../components/ui.jsx';
import { api } from '../../lib/api.js';
import { socket } from '../../lib/socket.js';
import { useGatewayStatus, useSocketConnected, useOnConnect, useNow } from '../../lib/hooks.js';
import { formatINR, formatClock, formatDateTime, formatTime, formatWindow, minutesLabel, shortId, SLOT_META } from '../../lib/format.js';

const KEY_STORAGE = 'smartpark.adminKey';

function Login({ onLogin }) {
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api('/admin/status', { adminKey: key.trim() });
      sessionStorage.setItem(KEY_STORAGE, key.trim());
      onLogin(key.trim());
    } catch (err) {
      setError(err.status === 401 ? 'That admin key is not correct.' : err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="login-wrap">
      <form className="card login-card" onSubmit={submit}>
        <div className="row">
          <span className="brand-mark"><Icon name="lock" size={18} /></span>
          <div>
            <h1 style={{ fontSize: 20 }}>SmartPark Admin</h1>
            <p className="muted" style={{ fontSize: 13.5 }}>Enter the admin key to continue.</p>
          </div>
        </div>
        <div className="field">
          <label htmlFor="key">Admin key</label>
          <input id="key" className="input mono" type="password" value={key} onChange={(e) => setKey(e.target.value)} autoFocus autoComplete="current-password" />
          <span className="hint">It is ADMIN_KEY in server/.env.</span>
        </div>
        {error && <div className="alert tone-red"><Icon name="alert" /><div>{error}</div></div>}
        <button className="btn btn-primary btn-block" disabled={busy || !key.trim()}>
          {busy ? <Spinner /> : <Icon name="lock" size={16} />} Unlock dashboard
        </button>
        <Link to="/" className="muted" style={{ fontSize: 13, textAlign: 'center' }}>← Back to the driver site</Link>
      </form>
    </div>
  );
}

const SOURCE_TONE = { esp32: 'blue', gateway: 'blue', api: 'green', admin: 'amber', sim: 'magenta', system: 'gray' };
const TYPE_TONE = (type) => (/DENIED|ERROR|MISMATCH|UNEXPECTED|WRONG_SLOT$/.test(type) ? 'var(--red)' : /ENTRY|EXIT|PAYMENT|CREATED|CLEARED|CANCELLED/.test(type) ? 'var(--green-700)' : 'var(--text)');

function payloadText(p) {
  if (!p || typeof p !== 'object') return '';
  return Object.entries(p)
    .filter(([, v]) => v !== null && v !== undefined && v !== '')
    .map(([k, v]) => `${k}=${k === 'bookingId' ? shortId(v) : typeof v === 'object' ? JSON.stringify(v) : v}`)
    .join('  ');
}

function Dashboard({ adminKey, onLogout }) {
  const toast = useToast();
  const connected = useSocketConnected();
  const liveGw = useGatewayStatus();
  const [status, setStatus] = useState(null);
  const [bookings, setBookings] = useState([]);
  const [events, setEvents] = useState([]);
  const [freshIds, setFreshIds] = useState(new Set());
  const [filter, setFilter] = useState('active');
  const [query, setQuery] = useState('');
  const [simBooking, setSimBooking] = useState('');
  const [busy, setBusy] = useState('');
  const refreshTimer = useRef(null);
  const now = useNow(1000);
  const ACTIVE = (b) => b.status === 'BOOKED' || b.status === 'INSIDE';

  const call = useCallback((path, opts = {}) => api(path, { ...opts, adminKey }), [adminKey]);

  const refresh = useCallback(async () => {
    try {
      const [s, b] = await Promise.all([call('/admin/status'), call('/admin/bookings?limit=100')]);
      setStatus(s);
      setBookings(b);
    } catch (err) {
      if (err.status === 401) onLogout();
    }
  }, [call, onLogout]);

  const scheduleRefresh = useCallback(() => {
    clearTimeout(refreshTimer.current);
    refreshTimer.current = setTimeout(refresh, 300);
  }, [refresh]);

  useEffect(() => {
    refresh();
    call('/admin/events?limit=150').then(setEvents).catch(() => {});
  }, [refresh, call]);

  useOnConnect(() => socket.emit('admin:join', { key: adminKey }), [adminKey]);

  useEffect(() => {
    const onLog = (e) => {
      const id = e.id || `${e.ts}-${e.type}`;
      setEvents((list) => [{ ...e, _id: id }, ...list].slice(0, 200));
      setFreshIds((s) => new Set(s).add(id));
      scheduleRefresh();
    };
    const onSlots = () => scheduleRefresh();
    socket.on('admin:log', onLog);
    socket.on('slots:update', onSlots);
    socket.on('clock', onSlots);
    return () => {
      socket.off('admin:log', onLog);
      socket.off('slots:update', onSlots);
      socket.off('clock', onSlots);
    };
  }, [scheduleRefresh]);

  const gw = { ...(status?.gateway || {}), ...liveGw };
  const simCandidates = bookings.filter(ACTIVE);
  useEffect(() => {
    if (!simCandidates.find((b) => b.id === simBooking)) setSimBooking(simCandidates[0]?.id || '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bookings]);

  async function act(label, path, body, describe) {
    setBusy(label);
    try {
      const r = await call(path, { method: 'POST', body });
      toast(describe ? describe(r) : `${label}: done`, 'green');
      scheduleRefresh();
    } catch (err) {
      toast(`${label}: ${err.message}`, 'red');
    } finally {
      setBusy('');
    }
  }

  const delivered = (r) => (r.delivered ? 'sent to the gate' : 'no bridge connected (logged only)');
  const scanResult = (r) => `Scan → ${r.result}${r.reason ? ` (${r.reason})` : ''}${r.slot ? `, slot ${r.slot}` : ''}`;

  const offsetMin = Math.round((status?.clock?.offsetMs || 0) / 60000);

  const stats = useMemo(() => ({
    active: bookings.filter(ACTIVE).length,
    inside: bookings.filter((b) => b.status === 'INSIDE').length,
    total: bookings.length,
  }), [bookings]);

  const shown = bookings.filter((b) => {
    if (filter === 'active' && !ACTIVE(b)) return false;
    if (filter === 'done' && ACTIVE(b)) return false;
    const q = query.trim().toLowerCase();
    return !q || [b.name, b.vehicleNo, b.mobile, b.id].some((v) => String(v).toLowerCase().includes(q));
  });

  const B = (label, path, body, describe, cls = 'btn btn-sm') => (
    <button className={cls} disabled={!!busy} onClick={() => act(label, path, body, describe)}>
      {busy === label ? <Spinner size={14} /> : null}{label}
    </button>
  );

  return (
    <div className="admin">
      <header className="admin-top">
        <div className="admin-top-inner">
          <div className="brand"><span className="brand-mark"><Icon name="car" size={18} /></span>SmartPark <small>Admin</small></div>
          <div className="admin-chips">
            <span className={`k-chip${connected ? ' on' : ''}`}><span className="dot" />Server</span>
            <span className={`k-chip${gw.bridgeOnline ? ' on' : ''}`}><span className="dot" />Bridge</span>
            <span className={`k-chip${gw.espOnline ? ' on' : ''}`}><span className="dot" />ESP32{gw.lastHb ? ` · ${formatClock(gw.lastHb)}` : ''}</span>
            <span className={`k-chip${gw.gateState === 'OPEN' ? ' on' : ''}`}><Icon name="gate" size={14} />Gate {gw.gateState?.toLowerCase() || '—'}</span>
            <span className={`k-chip${gw.buzzer ? '' : ' on'}`}><Icon name={gw.buzzer ? 'bell' : 'bellOff'} size={14} />Buzzer {gw.buzzer ? 'ON' : 'off'}</span>
            <a className="btn btn-sm btn-ghost" style={{ color: '#cbd5e1' }} href="/kiosk" target="_blank" rel="noreferrer">Open kiosk ↗</a>
            <button className="btn btn-sm btn-ghost" style={{ color: '#cbd5e1' }} onClick={onLogout}><Icon name="logout" size={16} /> Lock</button>
          </div>
        </div>
      </header>

      <main className="admin-main">
        <section className="stat-grid">
          <div className="card stat tone-green"><span className="ic"><Icon name="rupee" /></span><div><div className="v">{formatINR(status?.revenue)}</div><div className="l">Revenue (net of refunds)</div></div></div>
          <div className="card stat tone-amber"><span className="ic"><Icon name="ticket" /></span><div><div className="v">{stats.active}</div><div className="l">Active bookings</div></div></div>
          <div className="card stat tone-blue"><span className="ic"><Icon name="car" /></span><div><div className="v">{stats.inside}</div><div className="l">Cars inside</div></div></div>
          <div className="card stat tone-gray"><span className="ic"><Icon name="user" /></span><div><div className="v">{stats.total}</div><div className="l">Bookings (latest 100)</div></div></div>
        </section>

        <div className="admin-grid">
          <div className="stack">
            <section className="card">
              <div className="row between">
                <div className="card-title">Slots & gate</div>
                <button className="btn btn-sm btn-ghost" onClick={refresh}><Icon name="refresh" size={15} /> Refresh</button>
              </div>
              <div className="admin-slots">
                {(status?.slots || []).map((s) => (
                  <div key={s.number} className={`admin-slot tone-${SLOT_META[s.status]?.tone || 'gray'}`}>
                    <div className="top"><span className="n">Slot {s.number}</span><SlotBadge status={s.status} /></div>
                    <div className="meta">Sensor: {s.sensorOccupied ? 'car detected' : 'empty'}{s.lastDistanceCm != null ? ` · ${s.lastDistanceCm} cm` : ''}</div>
                    <SlotWhen slot={s} now={now} />
                    <div className="meta">Updated {formatClock(s.updatedAt)}</div>
                  </div>
                ))}
              </div>
              <div className="ctrl-row">
                {B('Open gate', '/admin/gate/open', undefined, (r) => `Open gate: ${delivered(r)}`, 'btn btn-sm btn-success')}
                {B('Close gate', '/admin/gate/close', undefined, (r) => `Close gate: ${delivered(r)}`, 'btn btn-sm')}
                {B('Silence buzzer', '/admin/buzzer/off', undefined, (r) => `Buzzer off: ${delivered(r)}`, 'btn btn-sm btn-danger')}
              </div>

              {status?.simulatorEnabled ? (
                <>
                  <div className="sim-group">
                    <h4>Demo clock</h4>
                    <div className="sim-row">
                      <span className={`badge tone-${offsetMin ? 'amber' : 'green'}`}>
                        Server time {formatClock(now)}{offsetMin ? ` · ${minutesLabel(offsetMin)} ahead` : ' · real time'}
                      </span>
                    </div>
                    <div className="sim-row">
                      {B('+5 min', '/admin/clock', { advanceMin: 5 }, () => 'Clock moved +5 min')}
                      {B('+15 min', '/admin/clock', { advanceMin: 15 }, () => 'Clock moved +15 min')}
                      {B('+1 hour', '/admin/clock', { advanceMin: 60 }, () => 'Clock moved +1 hour')}
                      {B('Reset to real time', '/admin/clock', { reset: true }, () => 'Clock back to real time')}
                    </div>
                  </div>
                  <div className="sim-group">
                    <h4>Simulator · QR scan</h4>
                    <div className="sim-row">
                      <select className="select" value={simBooking} onChange={(e) => setSimBooking(e.target.value)} aria-label="Booking to scan">
                        {simCandidates.length === 0 && <option value="">No active booking to scan</option>}
                        {simCandidates.map((b) => (
                          <option key={b.id} value={b.id}>#{shortId(b.id)} · {b.name} · slot {b.slot} · {formatTime(b.startAt)}–{formatTime(b.endAt)} · {b.status === 'INSIDE' ? 'inside (exit)' : 'booked (entry)'}</option>
                        ))}
                      </select>
                      <button className="btn btn-sm btn-primary" disabled={!simBooking || !!busy} onClick={() => act('Scan QR', '/admin/sim/scan', { bookingId: simBooking }, scanResult)}>
                        <Icon name="qr" size={15} /> Scan QR
                      </button>
                    </div>
                  </div>
                  <div className="sim-group">
                    <h4>Simulator · gate sensors</h4>
                    <div className="sim-row">
                      {B('Car entered', '/admin/sim/gate-done', { event: 'ENTRY_DONE' }, (r) => (r.ok ? 'Entry complete' : `Entry: ${r.reason}`))}
                      {B('Car exited', '/admin/sim/gate-done', { event: 'EXIT_DONE' }, (r) => (r.ok ? 'Exit complete' : `Exit: ${r.reason}`))}
                      {B('No car (timeout)', '/admin/sim/gate-done', { event: 'TIMEOUT' }, () => 'Gate timeout')}
                    </div>
                  </div>
                  <div className="sim-group">
                    <h4>Simulator · slot sensors</h4>
                    {[1, 2].map((n) => (
                      <div className="sim-row" key={n}>
                        <span style={{ fontWeight: 700, width: 56 }}>Slot {n}</span>
                        {B(`Car in slot ${n}`, '/admin/sim/slot', { slot: n, occupied: true }, () => `Slot ${n}: car parked`)}
                        {B(`Slot ${n} empty`, '/admin/sim/slot', { slot: n, occupied: false }, () => `Slot ${n}: car left`)}
                      </div>
                    ))}
                  </div>
                </>
              ) : (
                <div className="alert tone-gray" style={{ marginTop: 16 }}><Icon name="lock" /><div>Simulator is disabled in production (set ENABLE_SIMULATOR=true to enable).</div></div>
              )}
            </section>

            <section className="card">
              <div className="row between">
                <div className="card-title">Bookings</div>
                <div className="row">
                  <input className="input" style={{ height: 36, width: 200, fontSize: 14 }} placeholder="Search name, plate, mobile" value={query} onChange={(e) => setQuery(e.target.value)} />
                  <div className="tabs">
                    {[['active', 'Active'], ['done', 'Past'], ['all', 'All']].map(([k, l]) => (
                      <button key={k} className={filter === k ? 'active' : ''} onClick={() => setFilter(k)}>{l}</button>
                    ))}
                  </div>
                </div>
              </div>
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr><th>ID</th><th>Driver</th><th>Vehicle</th><th>Slot</th><th>Booked time</th><th>Amount</th><th>Status</th><th>Created</th><th /></tr>
                  </thead>
                  <tbody>
                    {shown.length === 0 && (
                      <tr><td colSpan={9} className="muted" style={{ textAlign: 'center', padding: 24 }}>No bookings here.</td></tr>
                    )}
                    {shown.map((b) => (
                      <tr key={b.id}>
                        <td className="mono">#{shortId(b.id)}</td>
                        <td><b>{b.name}</b><div className="muted" style={{ fontSize: 12 }}>{b.mobile}</div></td>
                        <td className="mono">{b.vehicleNo}</td>
                        <td>{b.slot}</td>
                        <td>{formatWindow(b.startAt, b.endAt, now)}<div className="muted" style={{ fontSize: 12 }}>{minutesLabel(b.minutes)}</div></td>
                        <td>
                          {formatINR(b.amount)} <span className="muted" style={{ fontSize: 12 }}>{b.payMethod}</span>
                          {b.extraAmount > 0 && <div style={{ fontSize: 12, color: 'var(--red-700)' }}>+{formatINR(b.extraAmount)} overstay ({b.overstayMin} min)</div>}
                          {b.refundAmount > 0 && <div style={{ fontSize: 12, color: 'var(--green-700)' }}>−{formatINR(b.refundAmount)} refunded</div>}
                        </td>
                        <td><BookingBadge status={b.status} />{b.pendingAction && <div style={{ fontSize: 12, marginTop: 2 }}><Badge tone="blue">gate {b.pendingAction.toLowerCase()}</Badge></div>}</td>
                        <td className="muted">{formatDateTime(b.createdAt)}</td>
                        <td>
                          {b.status === 'INSIDE' && !b.pendingAction && (
                            <button
                              className="btn btn-sm"
                              title="The car left without an exit scan (e.g. dead phone, gate opened by hand). Completes the booking and bills any overstay."
                              disabled={!!busy}
                              onClick={() => window.confirm(`Mark ${b.vehicleNo} as exited? Use this only if the car has really left.`)
                                && act('Mark exited', `/admin/bookings/${b.id}/complete`, undefined, (r) => `#${shortId(r.id)} completed${r.extraAmount ? `, overstay ${formatINR(r.extraAmount)}` : ''}`)}
                            >
                              Mark exited
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </div>

          <section className="card">
            <div className="row between">
              <div className="card-title">Live event log</div>
              <span className="muted" style={{ fontSize: 12.5 }}>{events.length} events</span>
            </div>
            <div className="log">
              {events.length === 0 && <div className="muted" style={{ padding: 16 }}>No events yet.</div>}
              {events.map((e) => {
                const id = e._id || e.id;
                return (
                  <div key={id} className={`log-item${freshIds.has(id) ? ' fresh' : ''}`}>
                    <span className="t">{formatClock(e.ts)}</span>
                    <span className={`src tone-${SOURCE_TONE[e.source] || 'gray'}`}>{e.source}</span>
                    <span>
                      <span className="ty" style={{ color: TYPE_TONE(e.type) }}>{e.type}</span>
                      <span className="pl"> {payloadText(e.payload)}</span>
                    </span>
                  </div>
                );
              })}
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}

export default function Admin() {
  const [key, setKey] = useState(() => sessionStorage.getItem(KEY_STORAGE) || '');
  const logout = useCallback(() => {
    sessionStorage.removeItem(KEY_STORAGE);
    setKey('');
  }, []);
  return key ? <Dashboard adminKey={key} onLogout={logout} /> : <Login onLogin={setKey} />;
}
