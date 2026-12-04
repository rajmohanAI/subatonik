// Interface sounds synthesised with Web Audio — no audio files to license or download.
let ctx; let enabled = (() => { try { return localStorage.getItem('sbk.sound') !== 'off'; } catch { return true; } })();
const ac = () => (ctx ||= new (window.AudioContext || window.webkitAudioContext)());

function tone(freq, start, dur, { type = 'sine', gain = 0.12, slide = 0 } = {}) {
  const c = ac(), o = c.createOscillator(), g = c.createGain(), t = c.currentTime + start;
  o.type = type; o.frequency.setValueAtTime(freq, t);
  if (slide) o.frequency.exponentialRampToValueAtTime(freq * slide, t + dur);
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(gain, t + 0.012); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(c.destination); o.start(t); o.stop(t + dur + 0.05);
}
const SOUNDS = {
  click: () => tone(1800, 0, 0.04, { type: 'square', gain: 0.03 }),
  open: () => { tone(520, 0, 0.09, { gain: 0.05 }); tone(780, 0.05, 0.12, { gain: 0.05 }); },
  done: () => { tone(660, 0, 0.12); tone(880, 0.08, 0.14); tone(1320, 0.16, 0.22, { gain: 0.08 }); },
  soft: () => tone(740, 0, 0.35, { gain: 0.06 }),
  chime: () => { tone(988, 0, 0.5, { gain: 0.08 }); tone(1319, 0.12, 0.6, { gain: 0.06 }); },
  alert: () => { for (let i = 0; i < 2; i++) { tone(880, i * 0.22, 0.14, { type: 'triangle', gain: 0.12 }); tone(1175, i * 0.22 + 0.07, 0.14, { type: 'triangle', gain: 0.1 }); } },
  alarm: () => { for (let i = 0; i < 4; i++) tone(1046, i * 0.18, 0.12, { type: 'sawtooth', gain: 0.07 }); },
  listen: () => tone(600, 0, 0.18, { gain: 0.07, slide: 1.8 }),
  unlisten: () => tone(1000, 0, 0.18, { gain: 0.06, slide: 0.55 }),
  boot: () => { tone(110, 0, 1.2, { type: 'sawtooth', gain: 0.04, slide: 4 }); tone(440, 0.9, 0.5, { gain: 0.06 }); tone(660, 1.05, 0.7, { gain: 0.05 }); },
  error: () => { tone(300, 0, 0.15, { type: 'square', gain: 0.05 }); tone(220, 0.12, 0.2, { type: 'square', gain: 0.05 }); },
};
export function play(name) { if (!enabled) return; try { (SOUNDS[name] || SOUNDS.click)(); } catch { /* audio blocked until first gesture */ } }
export function setSound(on) { enabled = on; try { localStorage.setItem('sbk.sound', on ? 'on' : 'off'); } catch {} }
export const soundOn = () => enabled;
