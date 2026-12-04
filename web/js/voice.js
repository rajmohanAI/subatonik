// Voice: speech recognition (Chrome/Edge) with an optional "Subatonik" wake word, plus spoken replies.
// Browsers only allow the microphone on https:// or localhost — on other devices use the https:// address.
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
export const voiceSupported = !!SR && (window.isSecureContext ?? location.protocol === 'https:');
const WAKE = /\b(hey |ok )?(subatonik|subatomic|suba tonic|saba tonic|sabatonik|super tonic)\b/i;

let rec = null, mode = 'off', handlers = {};
export function initVoice(h) { handlers = h; }

function make(continuous) {
  const r = new SR(); r.lang = 'en-IN'; r.interimResults = true; r.continuous = continuous; r.maxAlternatives = 1;
  return r;
}

/** Push-to-talk: one utterance, then stop. */
export function listenOnce() {
  if (!voiceSupported) return handlers.unsupported?.();
  stop(); mode = 'once'; rec = make(false);
  rec.onstart = () => handlers.start?.();
  rec.onresult = (e) => {
    const res = e.results[e.results.length - 1]; const text = res[0].transcript.trim();
    handlers.interim?.(text); if (res.isFinal) handlers.command?.(text);
  };
  rec.onerror = (e) => handlers.error?.(e.error);
  rec.onend = () => { if (mode === 'once') { mode = 'off'; handlers.end?.(); } };
  rec.start();
}

/** Wake-word mode: listens continuously and reacts to "Subatonik …". */
export function startWake() {
  if (!voiceSupported) return handlers.unsupported?.();
  stop(); mode = 'wake'; rec = make(true);
  let armedUntil = 0;
  rec.onresult = (e) => {
    const res = e.results[e.results.length - 1]; const text = res[0].transcript.trim();
    const woke = WAKE.test(text);
    if (woke || Date.now() < armedUntil) {
      handlers.start?.(); handlers.interim?.(text);
      if (res.isFinal) {
        const cmd = text.replace(WAKE, '').trim();
        if (cmd) { armedUntil = 0; handlers.command?.(cmd); } else { armedUntil = Date.now() + 6000; handlers.wake?.(); }
      }
    }
  };
  rec.onerror = (e) => { if (e.error === 'not-allowed') { mode = 'off'; handlers.error?.(e.error); } };
  rec.onend = () => { if (mode === 'wake') setTimeout(() => { try { rec.start(); } catch {} }, 300); };
  rec.start();
}
export function stop() { const m = mode; mode = 'off'; try { rec?.abort(); } catch {} rec = null; if (m !== 'off') handlers.end?.(); }
export const voiceMode = () => mode;

let voice = null;
function pickVoice() {
  const vs = speechSynthesis.getVoices();
  voice = vs.find((v) => /en-(GB|IN)/.test(v.lang) && /male|ravi|george|daniel|ryan/i.test(v.name)) || vs.find((v) => /en-(GB|IN)/.test(v.lang)) || vs.find((v) => v.lang.startsWith('en')) || null;
}
if ('speechSynthesis' in window) { pickVoice(); speechSynthesis.onvoiceschanged = pickVoice; }
export function speak(text) {
  if (!('speechSynthesis' in window) || !text) return;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text); if (voice) u.voice = voice; u.rate = 1.03; u.pitch = 0.95;
  speechSynthesis.speak(u);
}
