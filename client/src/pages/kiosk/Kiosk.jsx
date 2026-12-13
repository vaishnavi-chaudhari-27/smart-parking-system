// Gate kiosk: full-screen, display-only, with voice.
// What the big banner shows, in priority order:
//   1. a recent gate event (WELCOME / GOODBYE / DENIED / TIMEOUT) for a few seconds
//   2. WRONG_SLOT while any slot is in the wrong-slot state
//   3. OFFLINE when the server, bridge or ESP32 is not connected
//   4. IDLE ("show your QR")
import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Icon } from '../../components/Icon.jsx';
import { socket } from '../../lib/socket.js';
import { useSlots, useGatewayStatus, useSocketConnected, useNow, useOnConnect } from '../../lib/hooks.js';
import { SLOT_META, formatClock } from '../../lib/format.js';
import { unlock, announce, setMuted } from './sound.js';

const SHOW_MS = { WELCOME: 9000, GOODBYE: 7000, DENIED: 6000, TIMEOUT: 6000 };
const SOUND = { WELCOME: 'success', GOODBYE: 'info', DENIED: 'error', TIMEOUT: 'error', WRONG_SLOT: 'alert' };
const WRONG_REPEAT_MS = 15000;
const WRONG_REPEAT_MAX = 3;

function Banner({ view, eventKey }) {
  const { type } = view;
  let content;
  switch (type) {
    case 'WELCOME':
      content = (
        <>
          <div className="k-symbol"><Icon name="check" stroke={3} /></div>
          <div className="k-title">Welcome, {view.name}!</div>
          <div className="k-sub">Please proceed to</div>
          <div className="k-big-slot"><small>SLOT</small>{view.slot}</div>
          {view.vehicle && <div className="k-plate">{view.vehicle}</div>}
        </>
      );
      break;
    case 'GOODBYE':
      content = (
        <>
          <div className="k-symbol"><Icon name="car" /></div>
          <div className="k-title">Thank you, {view.name}!</div>
          <div className="k-sub">Drive safe. See you again soon.</div>
          {view.vehicle && <div className="k-plate">{view.vehicle}</div>}
        </>
      );
      break;
    case 'DENIED':
      content = (
        <>
          <div className="k-symbol"><Icon name="x" stroke={3} /></div>
          <div className="k-title">Access denied</div>
          <div className="k-sub">{view.text}</div>
        </>
      );
      break;
    case 'TIMEOUT':
      content = (
        <>
          <div className="k-symbol"><Icon name="clock" /></div>
          <div className="k-title">No vehicle detected</div>
          <div className="k-sub">The gate has closed. Please scan your QR again.</div>
        </>
      );
      break;
    case 'WRONG_SLOT':
      content = (
        <>
          <div className="k-symbol"><Icon name="alert" /></div>
          <div className="k-title">Wrong slot!</div>
          {view.correctSlot ? (
            <>
              <div className="k-sub">Please move your car to</div>
              <div className="k-big-slot"><small>SLOT</small>{view.correctSlot}</div>
            </>
          ) : (
            <div className="k-sub">Slot {view.slot} is not booked for this car.</div>
          )}
        </>
      );
      break;
    case 'OFFLINE':
      content = (
        <>
          <div className="k-symbol"><Icon name="wifi" /></div>
          <div className="k-title">Gate offline</div>
          <div className="k-sub">{view.text}</div>
        </>
      );
      break;
    default:
      content = (
        <>
          <div className="k-scan-frame"><Icon name="qr" stroke={1.5} /></div>
          <div className="k-title">Welcome to SmartPark</div>
          <div className="k-sub">Show your QR pass to the camera</div>
        </>
      );
  }
  return (
    <section key={eventKey} className={`k-banner k-${type} enter`} aria-live="assertive">
      {content}
      {view.showMs && <div className="k-progress" style={{ animationDuration: `${view.showMs}ms` }} />}
    </section>
  );
}

function SlotTile({ slot }) {
  const meta = SLOT_META[slot.status] || SLOT_META.AVAILABLE;
  return (
    <div className={`k-tile k-slot tone-${meta.tone}`}>
      <span className="k-tile-label">Slot</span>
      <span className="k-tile-value">{slot.number}</span>
      <span className="k-state">{meta.label}</span>
    </div>
  );
}

function GateTile({ gateState }) {
  const open = gateState === 'OPEN';
  return (
    <div className="k-tile k-gate-tile">
      <span className="k-tile-label">Gate</span>
      <div className={`k-gate-visual${open ? ' open' : ''}`}>
        <div className="k-gate-post" />
        <div className="k-gate-arm" />
      </div>
      <span className="k-gate-state">{open ? 'Open' : gateState === 'CLOSED' ? 'Closed' : '—'}</span>
    </div>
  );
}

export default function Kiosk() {
  const [params] = useSearchParams();
  const [started, setStarted] = useState(params.has('preview'));
  const [muted, setMute] = useState(false);
  const slots = useSlots() || [];
  const gw = useGatewayStatus();
  const connected = useSocketConnected();
  const now = useNow(1000);

  const [transient, setTransient] = useState(null); // { ...event, until, showMs, key }
  const [lastWrong, setLastWrong] = useState(null);
  const [activity, setActivity] = useState([]);
  const startedRef = useRef(started);
  startedRef.current = started;

  useOnConnect(() => socket.emit('kiosk:join'), []);

  useEffect(() => {
    const onEvent = (e) => {
      if (e.type === 'WRONG_SLOT_CLEARED') {
        setLastWrong(null);
        if (startedRef.current) announce('Thank you.', 'success');
        return;
      }
      if (e.type === 'WRONG_SLOT') {
        setLastWrong(e);
      } else if (SHOW_MS[e.type]) {
        setTransient({ ...e, showMs: SHOW_MS[e.type], until: Date.now() + SHOW_MS[e.type], key: `${e.type}-${Date.now()}` });
      }
      setActivity((a) => [{ ...e, at: Date.now() }, ...a].slice(0, 5));
      if (startedRef.current) announce(e.text, SOUND[e.type]);
    };
    socket.on('kiosk:event', onEvent);
    return () => socket.off('kiosk:event', onEvent);
  }, []);

  const wrongSlots = slots.filter((s) => s.status === 'WRONG_SLOT');
  const wrongActive = wrongSlots.length > 0;

  // Repeat the wrong-slot reminder a few times while it is still active.
  useEffect(() => {
    if (!wrongActive || !started) return;
    let count = 0;
    const t = setInterval(() => {
      count += 1;
      if (count > WRONG_REPEAT_MAX) return clearInterval(t);
      const text = lastWrong?.text || `Wrong slot. Slot ${wrongSlots[0].number} is not booked.`;
      announce(text, 'alert');
    }, WRONG_REPEAT_MS);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wrongActive, started, lastWrong]);

  const gateOnline = connected && gw.bridgeOnline && gw.espOnline;
  let view;
  if (transient && transient.until > now) {
    view = transient;
  } else if (wrongActive) {
    const s = wrongSlots[0].number;
    view = lastWrong && lastWrong.slot === s ? lastWrong : { type: 'WRONG_SLOT', slot: s, correctSlot: null };
    view = { ...view, key: `WRONG-${s}` };
  } else if (!gateOnline) {
    const text = !connected
      ? 'Reconnecting to the server…'
      : !gw.bridgeOnline
        ? 'Waiting for the gate controller (laptop bridge)…'
        : 'Waiting for the gate hardware (ESP32)…';
    view = { type: 'OFFLINE', text, key: 'OFFLINE' };
  } else {
    view = { type: 'IDLE', key: 'IDLE' };
  }

  function start() {
    unlock();
    setStarted(true);
    document.documentElement.requestFullscreen?.().catch(() => {});
    announce('Kiosk ready.', 'info');
  }

  function toggleMute() {
    setMute((m) => {
      setMuted(!m);
      return !m;
    });
  }

  return (
    <div className="kiosk">
      <header className="k-top">
        <div className="k-brand">
          <span className="brand-mark"><Icon name="car" size={22} /></span>
          <div>SmartPark<small>Entry / Exit Gate</small></div>
        </div>
        <div className="k-right">
          <span className={`k-chip${connected ? ' on' : ''}`}><span className="dot" />Server</span>
          <span className={`k-chip${gw.bridgeOnline ? ' on' : ''}`}><span className="dot" />Bridge</span>
          <span className={`k-chip${gw.espOnline ? ' on' : ''}`}><span className="dot" />Gate controller</span>
          <span className="k-clock">{formatClock(now)}</span>
          <button className="k-icon-btn" onClick={toggleMute} title={muted ? 'Unmute voice' : 'Mute voice'} aria-label={muted ? 'Unmute voice' : 'Mute voice'}>
            <Icon name={muted ? 'bellOff' : 'volume'} />
          </button>
          <button className="k-icon-btn" onClick={() => document.documentElement.requestFullscreen?.().catch(() => {})} title="Full screen" aria-label="Full screen">
            <Icon name="maximize" />
          </button>
        </div>
      </header>

      <Banner view={view} eventKey={view.key} />

      <footer className="k-bottom">
        {(slots.length ? slots : [{ number: 1, status: 'AVAILABLE' }, { number: 2, status: 'AVAILABLE' }]).map((s) => (
          <SlotTile key={s.number} slot={s} />
        ))}
        <GateTile gateState={gw.gateState} />
        <div className="k-tile k-activity">
          <span className="k-tile-label">Recent activity</span>
          {activity.length === 0 ? (
            <span style={{ color: '#64748b', fontSize: 15 }}>No scans yet</span>
          ) : (
            <ul>
              {activity.map((a) => (
                <li key={a.at}>
                  <span className="t">{formatClock(a.at)}</span>
                  <span className={`tag ${a.type}`}>{a.type.replace('_', ' ')}</span>
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {a.name || ''}{a.vehicle ? ` · ${a.vehicle}` : ''}{!a.name && a.type === 'DENIED' ? a.text : ''}{a.type === 'WRONG_SLOT' ? ` slot ${a.slot}` : ''}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </footer>

      {!started && (
        <div className="k-start">
          <div className="k-start-card">
            <span className="brand-mark" style={{ width: 64, height: 64, borderRadius: 18 }}><Icon name="car" size={34} /></span>
            <h1>SmartPark Gate Kiosk</h1>
            <p>Press start to switch on voice announcements and go full screen. (Browsers only allow sound after a click.)</p>
            <button className="k-start-btn" onClick={start} autoFocus>
              <Icon name="play" size={24} /> Start kiosk
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
