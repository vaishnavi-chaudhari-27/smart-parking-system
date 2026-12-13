// Kiosk sound: a short WebAudio chime, then speech (en-IN, fallback en-US).
// Browsers block audio until the first click, so unlock() must run from the "Start kiosk" button.
// announce() cancels anything still speaking, so lines never overlap.

let ctx = null;
let voice = null;
let pending = null;
let muted = false;

const hasSpeech = typeof window !== 'undefined' && 'speechSynthesis' in window;

function pickVoice() {
  const voices = window.speechSynthesis.getVoices();
  voice =
    voices.find((v) => v.lang === 'en-IN') ||
    voices.find((v) => v.lang?.toLowerCase().startsWith('en-in')) ||
    voices.find((v) => v.lang === 'en-US') ||
    voices.find((v) => v.lang?.startsWith('en')) ||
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
    t += 0.16;
  }
  return notes.length * 160 + 200;
}

export function announce(text, kind = 'info') {
  if (muted) return;
  if (hasSpeech) window.speechSynthesis.cancel();
  clearTimeout(pending);
  const delay = chime(kind);
  if (!hasSpeech || !text) return;
  pending = setTimeout(() => {
    const u = new SpeechSynthesisUtterance(text);
    if (voice) {
      u.voice = voice;
      u.lang = voice.lang;
    } else {
      u.lang = 'en-IN';
    }
    u.rate = 0.95;
    u.pitch = 1;
    window.speechSynthesis.speak(u);
  }, delay);
}
