// Kiosk sound: a short WebAudio chime, then speech (en-IN, fallback en-US).
// Browsers block audio until the first click, so unlock() must run from the "Start kiosk" button.
// announce() cancels anything still speaking, so lines never overlap.
// Speed: offline (local) voices are preferred. "Online/Natural" voices fetch audio from the
// internet first, which adds 0.5-2 s before the first word. Speech starts while the chime rings.

let ctx = null;
let voice = null;
let pending = null;
let muted = false;

const hasSpeech = typeof window !== 'undefined' && 'speechSynthesis' in window;

function pickVoice() {
  const voices = window.speechSynthesis.getVoices();
  const isIN = (v) => v.lang?.toLowerCase().replace('_', '-').startsWith('en-in');
  const isEn = (v) => v.lang?.toLowerCase().startsWith('en');
  const local = voices.filter((v) => v.localService);
  voice =
    local.find(isIN) ||
    local.find((v) => v.lang === 'en-US') ||
    local.find(isEn) ||
    voices.find(isIN) ||
    voices.find(isEn) ||
    null;
}

if (hasSpeech) {
  pickVoice();
  window.speechSynthesis.addEventListener?.('voiceschanged', pickVoice);
}

export function unlock() {
  try {
    ctx = ctx || new (window.AudioContext || window.webkitAudioContext)();
    ctx.resume();
  } catch {
    ctx = null;
  }
  if (hasSpeech) {
    const warm = new SpeechSynthesisUtterance(' ');
    warm.volume = 0;
    window.speechSynthesis.speak(warm);
  }
}

export function setMuted(m) {
  muted = m;
  if (m && hasSpeech) window.speechSynthesis.cancel();
}

const CHIMES = {
  success: [523, 659, 784],
  info: [659, 880],
  error: [440, 330],
  alert: [880, 660, 880, 660],
};

// Plays a chime and returns its length in ms.
function chime(kind) {
  if (!ctx || muted) return 0;
  if (ctx.state === 'suspended') ctx.resume();
  const notes = CHIMES[kind] || CHIMES.info;
  let t = ctx.currentTime + 0.02;
  for (const freq of notes) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(0.35, t + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.28);
    osc.connect(gain).connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 0.3);
    t += 0.12;
  }
  return notes.length * 120 + 180;
}

// Speech starts this soon after the chime starts (the chime's tail overlaps the first word).
const SPEAK_AFTER_MS = 300;

export function announce(text, kind = 'info') {
  if (muted) return;
  const synth = hasSpeech ? window.speechSynthesis : null;
  if (synth && (synth.speaking || synth.pending)) synth.cancel();
  clearTimeout(pending);
  const delay = Math.min(chime(kind), SPEAK_AFTER_MS);
  if (!synth || !text) return;
  pending = setTimeout(() => {
    synth.resume(); // Chrome pauses speech after a long idle period
    const u = new SpeechSynthesisUtterance(text);
    if (voice) {
      u.voice = voice;
      u.lang = voice.lang;
    } else {
      u.lang = 'en-IN';
    }
    u.rate = 0.95;
    u.pitch = 1;
    synth.speak(u);
  }, delay);
}
