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

// Two assistant voices. Best matches first: Edge's natural Indian-English voices, then Windows, Chrome and Android voices.
const VOICES = {
  male: { names: [/prabhat/i, /ravi/i, /andrew|brian|guy|ryan|christopher|eric|roger|steffan/i, /google uk english male/i, /david|mark|george|daniel|james|alex/i, /\bmale\b/i],
    pitch: 1.04, rate: 1.04, label: 'Male' },
  female: { names: [/neerja/i, /heera/i, /aria|jenny|ava|emma|sonia|libby|michelle|natasha/i, /google uk english female|google us english/i, /zira|hazel|susan|samantha|karen|veena|moira/i, /\bfemale\b/i],
    pitch: 1.08, rate: 1.0, label: 'Female' },
};
let gender = (() => { try { return localStorage.getItem('sbk.voice') || 'male'; } catch { return 'male'; } })();
let voice = null;
function pickVoice() {
  const vs = speechSynthesis.getVoices().filter((v) => v.lang && v.lang.toLowerCase().startsWith('en'));
  const other = gender === 'male' ? VOICES.female.names : VOICES.male.names;
  voice = null;
  for (const re of VOICES[gender].names) {
    const hits = vs.filter((v) => re.test(v.name) && !other.slice(0, 4).some((o) => o.test(v.name)));
    if (hits.length) { voice = hits.find((v) => /en-IN/i.test(v.lang)) || hits.find((v) => /natural|online|neural/i.test(v.name)) || hits[0]; break; }
  }
}
if ('speechSynthesis' in window) { pickVoice(); speechSynthesis.onvoiceschanged = pickVoice; }
export const voiceGender = () => gender;
export function voiceName() { return voice ? voice.name.replace(/^Microsoft |Online \(Natural\) - /g, '').replace(/\s*\(.*\)$/, '') : `default ${gender} voice`; }
export function setVoiceGender(g) {
  if (!VOICES[g]) return; gender = g;
  try { localStorage.setItem('sbk.voice', g); } catch {}
  if ('speechSynthesis' in window) pickVoice();
}
export function speak(text) {
  if (!('speechSynthesis' in window) || !text) return;
  speechSynthesis.cancel();
  const p = VOICES[gender];
  const u = new SpeechSynthesisUtterance(text); if (voice) { u.voice = voice; u.lang = voice.lang; }
  // without a matching voice, shift pitch so the two settings still sound different
  u.rate = p.rate; u.pitch = voice ? p.pitch : (gender === 'male' ? 0.8 : 1.3);
  speechSynthesis.speak(u);
}
