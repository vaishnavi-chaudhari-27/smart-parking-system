// Gate kiosk: full-screen, display-only, with voice.
// What the big banner shows, in priority order:
//   1. a recent gate event (WELCOME / GOODBYE / DENIED / TIMEOUT) for a few seconds
//   2. WRONG_SLOT while any slot is in the wrong-slot state
//   3. OFFLINE when the server, bridge or ESP32 is not connected
//   4. IDLE ("show your QR")
// When the bridge streams the gate camera, a live camera panel sits left of the banner,
// with the QR outline drawn on it and its frame colour following the scan result.
import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Icon } from '../../components/Icon.jsx';
import { socket } from '../../lib/socket.js';
import { api } from '../../lib/api.js';
import { useSlots, useGatewayStatus, useSocketConnected, useNow, useOnConnect } from '../../lib/hooks.js';
import { SLOT_META, formatClock, formatTime, formatINR } from '../../lib/format.js';
import { unlock, announce, setMuted } from './sound.js';

const SHOW_MS = { WELCOME: 9000, GOODBYE: 7000, DENIED: 6000, TIMEOUT: 6000 };
const SOUND = { WELCOME: 'success', GOODBYE: 'info', DENIED: 'error', TIMEOUT: 'error', WRONG_SLOT: 'alert' };
const KEY_STORAGE = 'smartpark.kioskKey'; // kept on this device: the kiosk runs unattended
const WRONG_REPEAT_MS = 15000;
const WRONG_REPEAT_MAX = 3;
const FEED_STALE_MS = 3000; // no frame for this long = hide the camera panel
const BOX_FRESH_MS = 800;   // a QR outline older than this no longer counts as "QR detected"
const CAM_RESULT = { WELCOME: 'ok', GOODBYE: 'ok', DENIED: 'denied' };
const CAM_TEXT = {
  idle: 'Scanning…',
  reading: 'QR detected · checking…',
  ok: 'Pass accepted',
  denied: 'Not accepted',
};

// Latest camera frame pushed by the bridge (via the server): { url, w, h, boxes, at }.
function useCameraFeed() {
  const [feed, setFeed] = useState(null);
  useEffect(() => {
    const onFrame = (f) => {
      if (!f?.jpg) return;
      const url = URL.createObjectURL(new Blob([f.jpg], { type: 'image/jpeg' }));
      setFeed((prev) => {
        // Free the previous image a little later, once the new one is on screen.
        if (prev?.url) setTimeout(() => URL.revokeObjectURL(prev.url), 1500);
        return { url, w: f.w || 640, h: f.h || 480, boxes: f.boxes || [], at: Date.now() };
      });
    };
    socket.on('kiosk:frame', onFrame);
    return () => socket.off('kiosk:frame', onFrame);
  }, []);
  return feed;
}

function CameraPanel({ feed, state, resultKey, mirror }) {
  const { w, h } = feed;
  const boxes = Date.now() - feed.at < BOX_FRESH_MS ? feed.boxes : [];
  return (
    <section className={`k-cam cam-${state}`} aria-label="Live gate camera">
      {/* Mirrored like a selfie camera, so drivers can line up their phone easily. */}
      <div className="k-cam-view" style={mirror ? { transform: 'scaleX(-1)' } : undefined}>
        <img src={feed.url} alt="" draggable={false} />
        <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="xMidYMid slice" aria-hidden="true">
          {boxes.map((b, i) => (
            <polygon key={i} className={b.read ? 'read' : ''} points={b.pts.map(([x, y]) => `${x * w},${y * h}`).join(' ')} />
          ))}
        </svg>
      </div>
      <span className="k-cam-corner tl" />
      <span className="k-cam-corner tr" />
      <span className="k-cam-corner bl" />
      <span className="k-cam-corner br" />
      {(state === 'idle' || state === 'reading') && <div className="k-cam-laser" />}
      <span className="k-cam-live"><span className="dot" />LIVE</span>
      {(state === 'ok' || state === 'denied') && (
        <div key={resultKey} className="k-cam-result">
          <Icon name={state === 'ok' ? 'check' : 'x'} stroke={3} />
        </div>
      )}
      <div className="k-cam-status">{CAM_TEXT[state]}</div>
    </section>
  );
}

function Banner({ view, eventKey, withCam }) {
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
          {view.extraAmount > 0
            ? <div className="k-sub">Overstay charge {formatINR(view.extraAmount)} added to your bill. Drive safe.</div>
            : <div className="k-sub">Drive safe. See you again soon.</div>}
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
          <div className="k-title">{view.title || 'No vehicle detected'}</div>
          <div className="k-sub">{view.sub || 'The gate has closed. Please scan your QR again.'}</div>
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
            <div className="k-sub">Please park in the slot shown on your pass.</div>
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
      content = withCam ? (
        <>
          <div className="k-symbol k-point"><Icon name="arrowLeft" stroke={2.5} /></div>
          <div className="k-title">Welcome to SmartPark</div>
          <div className="k-sub">Hold your QR pass up to the camera</div>
          <div className="k-hint">10–20 cm away · screen brightness up · hold still</div>
        </>
      ) : (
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
      <span className="k-when">
        {slot.current ? `Until ${formatTime(slot.current.endAt)}` : slot.next ? `Next ${formatTime(slot.next.startAt)}` : '\u00a0'}
      </span>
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
  const [kioskKey, setKioskKey] = useState(() => localStorage.getItem(KEY_STORAGE) || '');
  const [keyInput, setKeyInput] = useState('');
  const [keyError, setKeyError] = useState('');
  const [checking, setChecking] = useState(false);
  const [muted, setMute] = useState(false);
  const slots = useSlots() || [];
  const gw = useGatewayStatus();
  const connected = useSocketConnected();
  const now = useNow(1000);
  const feed = useCameraFeed();
  const mirror = params.get('mirror') !== '0';

  const [transient, setTransient] = useState(null); // { ...event, until, showMs, key }
  const [lastWrong, setLastWrong] = useState(null);
  const [activity, setActivity] = useState([]);
  const startedRef = useRef(started);
  startedRef.current = started;

  // The server checks the key before sending camera frames and gate events.
  useOnConnect(() => {
    if (!kioskKey) return;
    socket.emit('kiosk:join', { key: kioskKey }, (r) => {
      if (r?.ok) return;
      localStorage.removeItem(KEY_STORAGE); // key changed on the server: ask again
      setKioskKey('');
      setKeyError('The admin key is no longer valid. Please enter it again.');
    });
  }, [kioskKey]);

  function lock() {
    socket.emit('kiosk:leave');
    localStorage.removeItem(KEY_STORAGE);
    setKioskKey('');
    setStarted(false);
  }

  async function unlockWithKey(e) {
    e.preventDefault();
    const key = keyInput.trim();
    setChecking(true);
    setKeyError('');
    try {
      await api('/admin/status', { adminKey: key });
      localStorage.setItem(KEY_STORAGE, key);
      setKioskKey(key);
      setKeyInput('');
      start(); // the submit click also unlocks sound
    } catch (err) {
      setKeyError(err.status === 401 ? 'That admin key is not correct.' : err.message);
    } finally {
      setChecking(false);
    }
  }

  useEffect(() => {
    const onEvent = (e) => {
      if (e.type === 'WRONG_SLOT_CLEARED') {
        setLastWrong(null);
        if (startedRef.current && !e.silent) announce('Thank you.', 'success');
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
      const text = lastWrong?.text || 'Wrong slot. Please park in the slot shown on your pass.';
      announce(text, 'alert');
    }, WRONG_REPEAT_MS);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wrongActive, started, lastWrong]);

  const gateOnline = connected && gw.bridgeOnline && gw.espOnline;
  let view;
  // Banner timing uses this device's clock (`now` is the server clock, which may be shifted in demo mode).
  const showing = transient && transient.until > Date.now();
  if (showing) {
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

  const feedLive = Boolean(feed) && Date.now() - feed.at < FEED_STALE_MS;
  const activeResult = showing ? CAM_RESULT[transient.type] : null;
  let camState = 'idle';
  if (activeResult) camState = activeResult;
  else if (feed && feed.boxes.length && Date.now() - feed.at < BOX_FRESH_MS) camState = 'reading';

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
          <button className="k-icon-btn" onClick={lock} title="Lock kiosk (forget the key on this device)" aria-label="Lock kiosk">
            <Icon name="lock" />
          </button>
        </div>
      </header>

      <div className={`k-stage${feedLive ? ' with-cam' : ''}`}>
        {feedLive && <CameraPanel feed={feed} state={camState} resultKey={transient?.key} mirror={mirror} />}
        <Banner view={view} eventKey={view.key} withCam={feedLive} />
      </div>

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

      {(!started || !kioskKey) && (
        <div className="k-start">
          {kioskKey ? (
            <div className="k-start-card">
              <span className="brand-mark" style={{ width: 64, height: 64, borderRadius: 18 }}><Icon name="car" size={34} /></span>
              <h1>SmartPark Gate Kiosk</h1>
              <p>Press start to switch on voice announcements and go full screen. (Browsers only allow sound after a click.)</p>
              <button className="k-start-btn" onClick={start} autoFocus>
                <Icon name="play" size={24} /> Start kiosk
              </button>
            </div>
          ) : (
            <form className="k-start-card" onSubmit={unlockWithKey}>
              <span className="brand-mark" style={{ width: 64, height: 64, borderRadius: 18 }}><Icon name="lock" size={30} /></span>
              <h1>SmartPark Gate Kiosk</h1>
              <p>Staff only. Enter the admin key once to unlock this screen. It is remembered on this device until you press Lock.</p>
              <input
                className="k-key-input"
                type="password"
                value={keyInput}
                onChange={(e) => setKeyInput(e.target.value)}
                placeholder="Admin key"
                aria-label="Admin key"
                autoComplete="current-password"
                autoFocus
              />
              {keyError && <p className="k-key-error" role="alert">{keyError}</p>}
              <button className="k-start-btn" type="submit" disabled={checking || !keyInput.trim()}>
                <Icon name="play" size={24} /> {checking ? 'Checking…' : 'Unlock and start'}
              </button>
            </form>
          )}
        </div>
      )}
    </div>
  );
}
