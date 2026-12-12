// Telefonun kendi sesleriyle (Web Speech API) okuma.

const synth = window.speechSynthesis;
const FEMALE_VOICE = /(yelda|emel|filiz|seda|female|kadın|woman|zira|google türkçe|google turkish)/i;
const MALE_VOICE = /(cem|tolga|ahmet|male|erkek|man\b)/i;

let voices = [];
const listeners = new Set();
function refresh() {
  if (!synth) return;
  voices = synth.getVoices().filter(v => /^tr([-_]|$)/i.test(v.lang));
  listeners.forEach(f => f(voices));
}
if (synth) {
  refresh();
  synth.addEventListener?.('voiceschanged', refresh);
  if ('onvoiceschanged' in synth && !synth.addEventListener) synth.onvoiceschanged = refresh;
  // Bazı tarayıcılar sesleri geç yükler
  [300, 1000, 2500].forEach(ms => setTimeout(refresh, ms));
}

export const supported = !!synth;
export const onVoices = f => { listeners.add(f); f(voices); };
export const getVoices = () => voices;

export function guessGender(v) {
  if (!v) return null;
  if (MALE_VOICE.test(v.name)) return 'M';
  if (FEMALE_VOICE.test(v.name)) return 'F';
  return null;
}

export function defaultVoice(gender) {
  if (!voices.length) return null;
  const match = voices.filter(v => guessGender(v) === gender);
  const pool = match.length ? match : voices;
  return pool.find(v => v.localService) || pool[0];
}

export function findVoice(uri, gender) {
  return voices.find(v => v.voiceURI === uri) || defaultVoice(gender);
}

let current = null;
let token = 0;

// Bir metni seslendir; bitince (ya da durdurulunca) çözülür. true = tamamlandı.
export function say(text, { voice, rate = 1, pitch = 1, volume = 1 } = {}) {
  return new Promise(resolve => {
    if (!synth || !text.trim()) return resolve(true);
    const my = ++token;
    const u = new SpeechSynthesisUtterance(text);
    u.lang = (voice && voice.lang) || 'tr-TR';
    if (voice) u.voice = voice;
    u.rate = Math.min(2, Math.max(0.5, rate));
    u.pitch = Math.min(2, Math.max(0, pitch));
    u.volume = volume;
    current = u; // Chrome: referans tutulmazsa onend hiç gelmeyebilir
    let done = false;
    const finish = ok => {
      if (done) return; done = true;
      clearTimeout(guard);
      if (current === u) current = null;
      resolve(ok && my === token);
    };
    u.onend = () => finish(true);
    u.onerror = e => finish(e.error !== 'interrupted' && e.error !== 'canceled');
    // Güvenlik ağı: bazı cihazlarda onend kaybolur
    const guard = setTimeout(() => finish(true), 4000 + (text.length * 160) / u.rate);
    synth.speak(u);
    if (synth.paused) synth.resume();
  });
}

export function stop() {
  token++;
  if (synth) synth.cancel();
  current = null;
}

// Android Chrome bazen ilk konuşmada takılır: kullanıcı dokunuşunda boş bir cümleyle "uyandır"
export function unlock() {
  if (!synth) return;
  try {
    const u = new SpeechSynthesisUtterance(' ');
    u.volume = 0;
    synth.speak(u);
  } catch { /* yok say */ }
}
