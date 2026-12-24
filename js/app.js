import { extractFromBuffer, extractText } from './extract.js';
import { parseDoc, makePronouncer, parenRanges, withoutParens } from './parse.js';
import * as tts from './speak.js';

const $app = document.getElementById('app');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const titleCase = s => s.toLocaleLowerCase('tr').replace(/(^|[\s/(-])(\p{L})/gu, (_, a, b) => a + b.toLocaleUpperCase('tr'));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const hash = s => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; };
const COLORS = ['#c0392b', '#2471a3', '#1e8449', '#a04000', '#7d3c98', '#117a65', '#b7950b', '#c2185b', '#5d6d7e', '#6e2c00', '#1f618d', '#7b241c'];

const ICON = {
  back: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6"/></svg>',
  play: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.2-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z"/></svg>',
  pause: '<svg viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="5" width="4" height="14" rx="1.2"/><rect x="14" y="5" width="4" height="14" rx="1.2"/></svg>',
  prev: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M7 6h2v12H7zM20 6.8v10.4a.8.8 0 0 1-1.24.67L11 12.67a.8.8 0 0 1 0-1.34l7.76-5.2A.8.8 0 0 1 20 6.8z"/></svg>',
  next: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M15 6h2v12h-2zM4 6.8v10.4a.8.8 0 0 0 1.24.67L13 12.67a.8.8 0 0 0 0-1.34L5.24 6.13A.8.8 0 0 0 4 6.8z"/></svg>',
  list: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M4 6h16M4 12h16M4 18h10"/></svg>',
  gear: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h10M18 7h2M4 17h4M12 17h8"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="17" r="2"/></svg>',
  mask: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="22" height="22"><path d="M4 5c5 2 11 2 16 0v6a8 8 0 0 1-16 0z"/><path d="M8.5 10h1.5M14 10h1.5M9 14c2 1.5 4 1.5 6 0"/></svg>',
  doc: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="22" height="22"><path d="M7 3h7l5 5v13H7z"/><path d="M14 3v5h5M10 13h6M10 17h6"/></svg>',
};

/* ---------------- Ayarlar ---------------- */
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* dolu ya da kapalı */ } },
};
const settings = Object.assign({
  rate: 1, voiceF: '', voiceM: '', voiceN: '',
  dirs: 'oku',        // sahne yönergeleri: oku | atla
  names: false,       // karakter adlarını oku
  headings: false,    // başlıkları oku
  myMode: 'dur',      // sıram gelince: dur | bekle | oku
  hideMine: false,    // kendi repliklerimi gizle (ezber)
  parens: true,       // parantez içlerini oku
}, store.get('ayarlar', {}));
const saveSettings = () => store.set('ayarlar', settings);

/* ---------------- Durum ---------------- */
const S = {
  doc: null, key: '', meta: null, items: [], pos: 0, playing: false, run: 0,
  docPrefs: { mine: {}, gender: {} }, parts: [], partOf: [], say: t => t, turnResolve: null, wake: null,
};

/* ---------------- Kütüphaneler (gerektiğinde yüklenir) ---------------- */
let pdfjsP, mammothP;
function getPdfjs() {
  return pdfjsP ||= import('../vendor/pdf.min.mjs').then(m => {
    m.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdf.worker.min.mjs', import.meta.url).href;
    return m;
  });
}
function getMammoth() {
  return mammothP ||= new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = new URL('../vendor/mammoth.browser.min.js', import.meta.url).href;
    s.onload = () => res(window.mammoth); s.onerror = () => rej(new Error('Word okuyucu yüklenemedi'));
    document.head.appendChild(s);
  });
}

/* ---------------- Yardımcılar ---------------- */
function toast(msg, ms = 2600) {
  document.querySelector('.toast')?.remove();
  const t = document.createElement('div');
  t.className = 'toast'; t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), ms);
}
function fmtDate(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return d.toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric' });
}
function sheet(html, onMount) {
  closeSheet();
  const bg = document.createElement('div'); bg.className = 'sheet-bg';
  const sh = document.createElement('div'); sh.className = 'sheet'; sh.setAttribute('role', 'dialog');
  sh.innerHTML = '<div class="grab"></div>' + html;
  bg.onclick = closeSheet;
  document.body.append(bg, sh);
  onMount?.(sh);
  return sh;
}
function closeSheet() { document.querySelectorAll('.sheet, .sheet-bg').forEach(e => e.remove()); }

/* ---------------- Ana sayfa ---------------- */
let catalog = null;
async function loadCatalog() {
  if (catalog) return catalog;
  try {
    const r = await fetch('data/liste.json', { cache: 'no-cache' });
    catalog = r.ok ? await r.json() : { tiyatro: [], okuma: [] };
  } catch { catalog = { tiyatro: [], okuma: [] }; }
  return catalog;
}

async function renderHome() {
  stopAll();
  document.title = 'SesliOku';
  $app.innerHTML = `
  <div class="wrap">
    <header class="hero">
      <h1>Sesli<span>Oku</span></h1>
      <p>Metni seç ya da yapıştır, telefonun sesiyle dinle.</p>
    </header>
    <section class="sec"><h2>Tiyatro</h2><div class="cards" id="l-tiyatro"><div class="empty">Yükleniyor…</div></div></section>
    <section class="sec"><h2>Okuma metinleri</h2><div class="cards" id="l-okuma"><div class="empty">Yükleniyor…</div></div></section>
    <section class="sec"><h2>Kendi metnin</h2>
      <div class="own">
        <textarea id="own-text" placeholder="Metni buraya yapıştır…"></textarea>
        <div class="row">
          <button class="btn primary grow" id="own-go">Dinle</button>
          <label class="btn grow">Dosya seç<input type="file" id="own-file" class="sr" accept=".pdf,.docx,.txt,.md,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain"></label>
        </div>
        <p class="hint">PDF, Word (.docx) veya TXT. Dosyan telefonunda okunur, hiçbir yere gönderilmez.</p>
      </div>
    </section>
    <p class="foot">SesliOku · ses: cihazının kendi Türkçe sesi</p>
  </div>`;

  document.getElementById('own-go').onclick = () => {
    const t = document.getElementById('own-text').value.trim();
    if (!t) return toast('Önce bir metin yapıştır.');
    openLocal(extractText(t), '', 'yapistir');
  };
  document.getElementById('own-file').onchange = async e => {
    const f = e.target.files[0];
    if (!f) return;
    const btn = e.target.parentElement; btn.firstChild.textContent = 'Okunuyor…';
    try {
      const buf = await f.arrayBuffer();
      const ext = f.name.split('.').pop().toLowerCase();
      const libs = { pdfjs: ext === 'pdf' ? await getPdfjs() : null, mammoth: ext === 'docx' ? await getMammoth() : null };
      const paras = await extractFromBuffer(f.name, buf, libs);
      if (!paras.length) throw new Error(ext === 'pdf' ? 'Bu PDF\'te seçilebilir yazı yok (taranmış sayfa olabilir). Metni kopyalayıp yapıştırmayı dene.' : 'Dosyada metin bulunamadı.');
      openLocal(paras, f.name.replace(/\.[^.]+$/, ''), 'dosya');
    } catch (err) {
      toast(err.message || 'Dosya okunamadı.', 5000);
    } finally { btn.firstChild.textContent = 'Dosya seç'; e.target.value = ''; }
  };

  const cat = await loadCatalog();
  const card = (it, kind, i) => `
    <a class="card" href="#/oku/${encodeURIComponent(it.id)}">
      <div class="ic">${kind === 'tiyatro' ? ICON.mask : ICON.doc}</div>
      <div class="tx"><div class="tt">${esc(it.baslik)}${kind === 'okuma' && i === 0 ? '<span class="badge">Yeni</span>' : ''}</div>
      <div class="st">${kind === 'tiyatro' ? 'Karakterini seç, prova et' : esc(fmtDate(it.tarih))}</div></div>
      <div class="go">›</div>
    </a>`;
  for (const kind of ['tiyatro', 'okuma']) {
    const el = document.getElementById('l-' + kind);
    if (!el) return;
    const list = cat[kind] || [];
    el.innerHTML = list.length ? list.map((it, i) => card(it, kind, i)).join('') : '<div class="empty">Henüz yayınlanmış metin yok.</div>';
  }
}

function openLocal(paras, title, source) {
  const payload = { paras, title, source, t: Date.now() };
  try { sessionStorage.setItem('yerel', JSON.stringify(payload)); } catch { /* çok büyük */ }
  window.__yerel = payload;
  if (location.hash === '#/yerel') route(); else location.hash = '#/yerel';
}

/* ---------------- Okuyucu ---------------- */
async function renderReader({ paras, title, key, meta }) {
  stopAll();
  S.paras = paras; S.key = key; S.meta = meta || {}; S.pos = 0; S.items = [];
  S.docPrefs = Object.assign({ mine: {}, gender: {}, kind: null }, store.get('belge:' + key, {}));
  if (Array.isArray(S.docPrefs.mine)) S.docPrefs.mine = {};
  S.doc = parseDoc(paras, { title, kind: S.docPrefs.kind || undefined });
  computeParts();
  if (title) S.doc.title = title;
  else if (S.doc.title === 'Metin' && paras[0]) S.doc.title = paras[0].t.length > 50 ? paras[0].t.slice(0, 48) + '…' : paras[0].t;
  S.say = makePronouncer(S.doc.pron);
  S.audio = meta && meta.sesMap && meta.sesMap.kind === S.doc.kind ? meta.sesMap : null;
  document.title = S.doc.title + ' · SesliOku';
  const isPlay = S.doc.kind === 'play';

  $app.innerHTML = `
  <div class="topbar"><div class="wrap">
    <div class="in">
      <button class="icon-btn" id="b-back" aria-label="Geri">${ICON.back}</button>
      <div class="title">${esc(S.doc.title)}</div>
      ${S.doc.sections.length ? `<button class="icon-btn" id="b-sec" aria-label="Bölümler">${ICON.list}</button>` : ''}
      <button class="icon-btn" id="b-set" aria-label="Ayarlar">${ICON.gear}</button>
    </div>
    ${isPlay ? '<div class="rolebar" id="rolebar"></div>' : ''}
  </div></div>
  <main class="wrap"><article class="doc" id="doc"></article></main>
  <div class="player">
    <div class="prog"><i id="prog"></i></div>
    <div class="wrap in">
      <div class="where" id="where"><b>${esc(S.doc.title)}</b>Başlatmak için ▶</div>
      <div class="ctl">
        <button class="icon-btn" id="b-prev" aria-label="Önceki">${ICON.prev}</button>
        <button class="play" id="b-play" aria-label="Oynat">${ICON.play}</button>
        <button class="icon-btn" id="b-next" aria-label="Sonraki">${ICON.next}</button>
        <button class="rate" id="b-rate" aria-label="Hız">${settings.rate.toFixed(1)}×</button>
      </div>
    </div>
  </div>`;

  document.getElementById('b-back').onclick = () => { location.hash = '#/'; };
  document.getElementById('b-sec')?.addEventListener('click', openSections);
  document.getElementById('b-set').onclick = openSettings;
  document.getElementById('b-play').onclick = togglePlay;
  document.getElementById('b-prev').onclick = () => step(-1);
  document.getElementById('b-next').onclick = () => step(1);
  document.getElementById('b-rate').onclick = cycleRate;

  renderDoc();
  if (isPlay) renderRolebar();
  buildQueue();
  loadTrack();
  const saved = store.get('konum:' + key, null);
  if (saved) {
    const i = S.items.findIndex(it => it.b >= saved.b && (it.b > saved.b || it.s >= saved.s));
    if (i > 0) { S.pos = i; highlight(false); scrollToCur(true); toast('Kaldığın yerden devam: ▶'); }
  }
  updateWhere();
  if (isPlay && !Object.keys(S.docPrefs.mine).length && !store.get('rol-soruldu:' + key)) {
    store.set('rol-soruldu:' + key, true);
    setTimeout(openRoles, 400);
  }
}

function charOf(name) { return S.doc.characters.find(c => c.name === name) || S.doc.cast.find(c => c.name === name); }
function genderOf(name) { return charOf(name)?.gender || 'M'; } // metinden otomatik, değiştirilemez
function colorOf(name) {
  const i = S.doc.characters.findIndex(c => c.name === name);
  return COLORS[(i < 0 ? hash(name) : i) % COLORS.length];
}
const isMine = b => b.type === 'line' && b.speakers.includes(S.docPrefs.mine[S.partOf[b.id]]);

// Kat/bölüm: tiyatroda her başlık bir bölümdür; her bölümde tek karakter seçilir
function computeParts() {
  const hs = S.doc.kind === 'play' ? S.doc.sections : [];
  S.parts = hs.map(h => ({ id: h.id, title: h.title }));
  S.partOf = [];
  let cur = -1;
  for (const b of S.doc.blocks) { if (b.type === 'h' && S.doc.kind === 'play') cur = b.id; S.partOf[b.id] = cur; }
  // Başlıktan önce replik varsa (ya da hiç başlık yoksa) "Tüm metin" bölümü
  if (S.doc.blocks.some(b => b.type === 'line' && S.partOf[b.id] === -1)) S.parts.unshift({ id: -1, title: S.parts.length ? 'Başlangıç' : 'Tüm metin' });
  S.parts.forEach(pt => {
    const counts = new Map();
    S.doc.blocks.forEach(b => {
      if (b.type === 'line' && S.partOf[b.id] === pt.id && b.speakers[0] !== '*') b.speakers.forEach(n => counts.set(n, (counts.get(n) || 0) + 1));
    });
    pt.chars = S.doc.characters.filter(c => counts.has(c.name)).map(c => ({ name: c.name, lines: counts.get(c.name) }));
  });
  S.parts = S.parts.filter(pt => pt.chars.length);
}
function partAtPos() {
  const it = S.items[S.pos];
  const id = it ? S.partOf[it.b] : (S.parts[0] && S.parts[0].id);
  return S.parts.find(p => p.id === id) || S.parts[0];
}

function sentHTML(b) {
  const rs = b._pr ||= parenRanges(b.text);
  const part = (s, e) => {
    let h = '', i = s;
    for (const [a, z] of rs) {
      if (z <= s || a >= e) continue;
      const a2 = Math.max(a, s), z2 = Math.min(z, e);
      h += esc(b.text.slice(i, a2)) + `<span class="par">${esc(b.text.slice(a2, z2))}</span>`; i = z2;
    }
    return h + esc(b.text.slice(i, e));
  };
  return b.sents.map((r, i) => `<span class="s" data-s="${i}">${part(r.s, r.e)}</span>`).join(' ');
}

function renderDoc() {
  const out = [];
  for (const b of S.doc.blocks) {
    const id = `data-b="${b.id}" id="b${b.id}"`;
    if (b.type === 'h') {
      const tag = b.level === 1 ? 'h2' : 'h3';
      out.push(`<${tag} class="b" ${id}>${sentHTML(b)}${b.time ? `<span class="time">${esc(b.time)}</span>` : ''}</${tag}>`);
    } else if (b.type === 'line') {
      const who = b.speakers[0] === '*' ? b.label : b.label;
      const col = b.speakers[0] === '*' ? 'var(--muted)' : colorOf(b.speakers[0]);
      const mine = isMine(b);
      out.push(`<div class="b line${mine ? ' mine' : ''}${mine && settings.hideMine ? ' hide' : ''}" ${id}>
        <span class="who" style="color:${col}">${esc(titleCase(b.speakers[0] === '*' ? who : b.speakers.join(' / ')))}${b.note ? `<small>(${esc(b.note)})</small>` : ''}</span>
        <span class="txt">${sentHTML(b)}</span></div>`);
    } else if (b.type === 'dir') {
      out.push(`<p class="b dir" ${id}>${sentHTML(b)}</p>`);
    } else if (b.type === 'p') {
      out.push(`<p class="b${b.it ? ' dir' : ''}" ${id}>${sentHTML(b)}</p>`);
    } else if (b.type === 'label') {
      out.push(`<div><span class="label" ${id}>${esc(b.text)}</span></div>`);
    } else if (b.type === 'note') {
      out.push(`<p class="note" ${id}>${esc(b.text)}</p>`);
    } else if (b.type === 'pron') {
      out.push(`<details class="box" ${id}><summary>${esc(b.text)} (${b.pairs.length}) · okurken uygulanır</summary>
        <table>${b.pairs.map(([f, t]) => `<tr><td>${esc(f)}</td><td>${esc(t)}</td></tr>`).join('')}</table></details>`);
    } else if (b.type === 'cast') {
      out.push(`<details class="box" ${id}><summary>${esc(titleCase(b.text))}</summary>
        ${b.items.map(it => it.group ? `<div class="castgrp">${esc(it.group)}</div>` : `<p><b>${esc(titleCase(it.name))}</b> — ${esc(it.desc)}</p>`).join('')}</details>`);
    }
  }
  const el = document.getElementById('doc');
  el.innerHTML = out.join('');
  el.onclick = e => {
    const line = e.target.closest('.line.mine.hide');
    if (line && !line.dataset.peek) { line.dataset.peek = 1; line.classList.remove('hide'); return; }
    const s = e.target.closest('.s');
    const b = e.target.closest('[data-b]');
    if (!b || e.target.closest('details')) return;
    const bi = +b.dataset.b, si = s ? +s.dataset.s : 0;
    let i = S.items.findIndex(it => it.b === bi && (it.s === si || it.s === 'all'));
    if (i < 0) i = S.items.findIndex(it => it.b >= bi);
    if (i < 0) return;
    jump(i, true);
  };
}

function renderRolebar() {
  const bar = document.getElementById('rolebar');
  if (!bar) return;
  const pt = partAtPos();
  const me = pt && S.docPrefs.mine[pt.id];
  bar.innerHTML = `<button class="pill${me ? ' on' : ''}" id="b-roles">${me ? 'Ben: ' + esc(titleCase(me)) : 'Karakterini seç'}</button>` +
    S.parts.filter(p => p.id >= 0).map(p => {
      const m = S.docPrefs.mine[p.id];
      return `<button class="pill${pt && pt.id === p.id ? ' here' : ''}" data-sec="${p.id}">${esc(titleCase(p.title))}${m ? ' · ' + esc(titleCase(m)) : ''}</button>`;
    }).join('');
  bar.onclick = e => {
    if (e.target.id === 'b-roles') return openRoles();
    const sec = e.target.closest('[data-sec]');
    if (sec) goSection(+sec.dataset.sec);
  };
}

/* ---------------- Okuma sırası ---------------- */
function voiceFor(who) {
  const vs = tts.getVoices();
  const vF = tts.defaultVoice('F'), vM = tts.defaultVoice('M');
  if (!who || who === '*') return { voice: narratorVoice(vF, vM), pitch: 1, rate: 1 };
  const g = genderOf(who);
  const voice = g === 'F' ? vF : vM;
  const single = vs.length <= 1 || (vF && vM && vF.voiceURI === vM.voiceURI);
  const vg = tts.guessGender(voice);
  let pitch = 1;
  if (single || (vg && vg !== g)) pitch = g === 'F' ? 1.12 : 0.72; // tek ses varsa perdeyle ayır
  const h = hash(who);
  pitch += ((h % 7) - 3) * 0.035;
  const rate = 1 + (((h >> 4) % 5) - 2) * 0.03;
  return { voice, pitch, rate };
}

// Anlatıcı: seçilmediyse karakter seslerinden farklı bir ses (varsa)
function narratorVoice(vF, vM) {
  const set = settings.voiceN && tts.getVoices().find(v => v.voiceURI === settings.voiceN);
  if (set) return set;
  if (S.doc && S.doc.kind === 'play') {
    const other = tts.getVoices().filter(v => v !== vF && v !== vM);
    if (other.length) return other.find(v => v.localService) || other[0];
  }
  return vF || vM;
}

function buildQueue() {
  const items = [];
  for (const b of S.doc.blocks) {
    if (b.type === 'h') {
      if (settings.headings) b.sents.forEach((r, s) => items.push({ b: b.id, s, who: null }));
    } else if (b.type === 'line') {
      const who = b.speakers[0];
      if (isMine(b) && settings.myMode !== 'oku') { items.push({ b: b.id, s: 'all', who, mine: true }); continue; }
      if (settings.names && who !== '*') items.push({ b: b.id, s: -1, who: null, nameKey: b.speakers.join(' / '), text: titleCase(b.speakers.join(' ve ')) + '.' });
      b.sents.forEach((r, s) => items.push({ b: b.id, s, who }));
    } else if (b.type === 'dir') {
      if (settings.dirs === 'atla') continue;
      b.sents.forEach((r, s) => items.push({ b: b.id, s, who: null, dir: true }));
    } else if (b.type === 'p') {
      b.sents.forEach((r, s) => items.push({ b: b.id, s, who: null }));
    }
  }
  S.items = items;
}

function itemText(it, spoken) {
  if (it.text) return it.text;
  const b = S.doc.blocks[it.b];
  const [s, e] = it.s === 'all' ? [0, b.text.length] : [b.sents[it.s].s, b.sents[it.s].e];
  return spoken && !settings.parens ? withoutParens(b, s, e) : b.text.slice(s, e);
}

/* ---------------- Vurgulama ---------------- */
let curEls = [];
function highlight(scroll = true) {
  curEls.forEach(e => e.classList.remove('cur'));
  curEls = [];
  const it = S.items[S.pos];
  if (!it) return;
  const bEl = document.getElementById('b' + it.b);
  if (!bEl) return;
  bEl.classList.add('cur'); curEls.push(bEl);
  const sEls = it.s === 'all' ? [...bEl.querySelectorAll('.s')] : [bEl.querySelector(`.s[data-s="${it.s < 0 ? 0 : it.s}"]`)];
  sEls.filter(Boolean).forEach(e => { e.classList.add('cur'); curEls.push(e); });
  if (scroll) scrollToCur();
  updateWhere();
  const pt = partAtPos();
  if (pt && pt.id !== S._lastPart) { S._lastPart = pt.id; renderRolebar(); }
}
function scrollToCur(instant) {
  const it = S.items[S.pos];
  const el = it && document.getElementById('b' + it.b);
  if (!el) return;
  const r = el.getBoundingClientRect();
  const top = 120, bottom = window.innerHeight - 140;
  if (instant || r.top < top || r.bottom > bottom) el.scrollIntoView({ block: 'center', behavior: instant ? 'auto' : 'smooth' });
}
function currentSection() {
  const it = S.items[S.pos];
  if (!it) return null;
  let sec = null;
  for (const s of S.doc.sections) { if (s.id <= it.b) sec = s; else break; }
  return sec;
}
function updateWhere() {
  const w = document.getElementById('where'); if (!w) return;
  const sec = currentSection();
  const pct = S.items.length ? Math.round((S.pos / S.items.length) * 100) : 0;
  document.getElementById('prog').style.width = pct + '%';
  const it = S.items[S.pos];
  const who = it && it.who && it.who !== '*' ? titleCase(it.who) : '';
  w.innerHTML = `<b>${esc(sec ? titleCase(sec.title) : S.doc.title)}</b>${who ? esc(who) + ' · ' : ''}%${pct}`;
  const pb = document.getElementById('b-play');
  if (pb) { pb.innerHTML = S.playing ? ICON.pause : ICON.play; pb.setAttribute('aria-label', S.playing ? 'Duraklat' : 'Oynat'); }
}

/* ---------------- Hazır sesler (yayınlanan metinler) ---------------- */
// Kadın karakterler Emel, erkekler Ahmet sesiyle önceden seslendirildi (tools/seslendir.py)
function audioUrl(it) {
  if (!S.audio) return null;
  let h;
  if (it.s === -1) h = S.audio.n[it.nameKey];
  else {
    const e = S.audio.a[`${it.b}:${it.s}`];
    h = Array.isArray(e) ? e[settings.parens ? 0 : 1] : e;
  }
  return h ? 'ses/' + h + '.mp3' : null;
}
const au = new Audio();
au.preload = 'auto';
let auDone = null;
function playAudio(url, { volume = 1 } = {}) {
  return new Promise(res => {
    stopAudio();
    let fin = false;
    const finish = ok => { if (fin) return; fin = true; au.onended = au.onerror = null; auDone = null; res(ok); };
    auDone = finish;
    au._tr = null;
    au.onended = () => finish(true);
    au.onerror = () => finish(false);
    au.src = url;
    au.volume = volume;
    au.preservesPitch = true;
    au.playbackRate = settings.rate;
    const p = au.play();
    if (p) p.catch(() => finish(false));
  });
}
function stopAudio() {
  try { au.pause(); } catch { /* */ }
  if (auDone) auDone(false);
}
const preloaded = new Map();
function preloadNext() {
  for (let k = 1; k <= 3; k++) {
    const nx = S.items[S.pos + k];
    const url = nx && !nx.mine && audioUrl(nx);
    if (url && !preloaded.has(url)) {
      const a = new Audio(); a.preload = 'auto'; a.src = url; preloaded.set(url, a);
      if (preloaded.size > 12) preloaded.delete(preloaded.keys().next().value);
    }
  }
}

/* ---------------- Tek parça ses (okuma metinleri) ---------------- */
// Metnin tamamı tek dosyadır; cümle zamanları vurgulama ve atlama için kullanılır.
const tracks = new Map(); // h → { t: [sn], src, bozuk }
function trackInfo() {
  return S.audio?.tam?.[(settings.headings ? '1' : '0') + (settings.parens ? '1' : '0')] || null;
}
function loadTrack() {
  const info = trackInfo();
  if (!info) return null;
  let tr = tracks.get(info.h);
  if (tr) return tr;
  tr = { t: null, src: `ses/${info.h}.mp3`, bozuk: false };
  tr.idx = new Map(info.k.map((k, i) => [k, i]));
  tr.hazir = fetch(`ses/${info.h}.json`).then(r => { if (!r.ok) throw 0; return r.json(); })
    .then(t => { if (t.length !== info.k.length) throw 0; tr.t = t; })
    .catch(() => { tr.bozuk = true; tracks.delete(info.h); });
  // Arkada tamamını indir: atlamalar anında olur, internet kopsa da sürer
  fetch(tr.src).then(r => { if (!r.ok) throw 0; return r.blob(); })
    .then(b => { tr.blob = URL.createObjectURL(b); }).catch(() => { /* doğrudan adresten çalar */ });
  tracks.set(info.h, tr);
  return tr;
}
// Dönüş: 'bitti' | 'durdu' | 'yok' (çalınamadı → cümle cümle okumaya dön)
async function playTrack(tr, my) {
  if (!tr.t) await tr.hazir;
  if (my !== S.run) return 'durdu';
  if (!tr.t) return 'yok';
  const yer = S.items.map(it => tr.idx.get(`${it.b}:${it.s}`) ?? -1);
  let p = S.pos;
  while (p < yer.length && yer[p] < 0) p++;
  if (p >= yer.length) return 'bitti';
  const bas = tr.t[yer[p]], son = tr.t[yer[p] + 1] ?? Infinity;
  const ayni = au._tr === tr && au.src && !au.error;
  // Duraklatıp devam edince kaldığı kelimeden sürer
  const sur = ayni && !S.seek && au.currentTime >= bas && au.currentTime < son && !au.ended;
  S.seek = false;
  return new Promise(res => {
    let fin = false, raf = 0;
    const finish = r => {
      if (fin) return; fin = true;
      clearInterval(raf); au.onended = au.onerror = au.onpause = au.onloadedmetadata = null; auDone = null;
      res(r);
    };
    auDone = () => finish('durdu');
    au.onended = () => finish('bitti');
    au.onerror = () => { au._tr = null; finish('yok'); };
    if (!ayni) { au.src = tr.blob || tr.src; au._tr = tr; }
    au.volume = 1; au.preservesPitch = true;
    au.defaultPlaybackRate = au.playbackRate = settings.rate;
    let hazir = sur;
    const git = () => { au.currentTime = Math.max(0, bas - 0.05); hazir = true; };
    if (!sur) { if (au.readyState >= 1) git(); else au.onloadedmetadata = git; }
    const pr = au.play();
    if (pr) pr.catch(() => finish('yok'));
    // Telefon araması, kulaklık çıkması vb. sesi durdurursa düğme de güncellensin
    au.onpause = () => { if (au.paused && !au.ended && !fin && my === S.run) pause(); };
    raf = setInterval(() => {
      if (!hazir || au.seeking) return;
      const now = au.currentTime + 0.08;
      let q = S.pos;
      if (now < tr.t[yer[p]]) return;
      while (q + 1 < yer.length && (yer[q + 1] < 0 || tr.t[yer[q + 1]] <= now)) q++;
      if (q !== S.pos) { S.pos = q; highlight(true); savePos(); }
    }, 100);
  });
}
function setRate() {
  if (!S.playing) return;
  if (au._tr && auDone) au.playbackRate = settings.rate; else jump(S.pos, true);
}

/* ---------------- Oynatma ---------------- */
async function wakeOn() {
  try { if ('wakeLock' in navigator && !S.wake) { S.wake = await navigator.wakeLock.request('screen'); S.wake.addEventListener('release', () => { S.wake = null; }); } } catch { /* izin yok */ }
}
function wakeOff() { try { S.wake?.release(); } catch { /* */ } S.wake = null; }
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && S.playing) wakeOn(); });

function togglePlay() {
  if (!tts.supported) return toast('Bu tarayıcı sesli okumayı desteklemiyor. Chrome veya Safari dene.', 5000);
  if (S.playing) pause(); else play();
}
function play() {
  if (!S.items.length) return toast('Okunacak bir şey yok.');
  if (S.pos >= S.items.length) S.pos = 0;
  if (!loadTrack()) tts.unlock();
  if (!S.audio && !tts.getVoices().length) toast('Türkçe ses bulunamadı; varsayılan ses kullanılacak. Telefon ayarlarından Türkçe ses indirebilirsin.', 5000);
  S.playing = true; wakeOn(); updateWhere();
  loop();
}
function pause() {
  S.playing = false; S.run++; tts.stop(); stopAudio(); hideTurn(); wakeOff(); updateWhere(); savePos();
}
function stopAll() {
  S.playing = false; S.run++; tts.stop(); stopAudio(); hideTurn(); wakeOff(); closeSheet();
}
function savePos() {
  const it = S.items[S.pos];
  if (it && S.key) store.set('konum:' + S.key, { b: it.b, s: typeof it.s === 'number' ? Math.max(0, it.s) : 0 });
}
function jump(i, andPlay) {
  const was = S.playing || andPlay;
  S.run++; tts.stop(); stopAudio(); hideTurn();
  S.pos = Math.max(0, Math.min(S.items.length - 1, i));
  S.seek = true;
  highlight(true); savePos();
  if (was) { S.playing = true; wakeOn(); updateWhere(); loop(); }
}
function step(dir) {
  const cur = S.items[S.pos];
  if (!cur) return;
  let i = S.pos;
  if (dir > 0) { while (i < S.items.length && S.items[i].b === cur.b) i++; }
  else {
    const first = S.items.findIndex(it => it.b === cur.b);
    i = first < S.pos ? first : first - 1;
    if (i >= 0) { const pb = S.items[i].b; while (i > 0 && S.items[i - 1].b === pb) i--; }
  }
  if (i >= 0 && i < S.items.length) jump(i, false);
}
function cycleRate() {
  const steps = [0.8, 0.9, 1, 1.1, 1.2, 1.35, 1.5];
  const i = steps.findIndex(x => x >= settings.rate - 0.001);
  settings.rate = steps[(i + 1) % steps.length];
  saveSettings();
  document.getElementById('b-rate').textContent = settings.rate.toFixed(settings.rate * 10 % 1 ? 2 : 1) + '×';
  setRate();
}

async function loop() {
  const my = ++S.run;
  const tr = loadTrack();
  if (tr) {
    highlight(true);
    const r = await playTrack(tr, my);
    if (r === 'durdu' || my !== S.run) return;
    if (r === 'bitti') S.pos = S.items.length;
  }
  while (S.playing && my === S.run && S.pos < S.items.length) {
    const it = S.items[S.pos];
    highlight(true);
    const text = itemText(it);
    if (it.mine) {
      if (settings.myMode === 'dur') {
        const ok = await waitTurn(it);
        if (!ok || my !== S.run) return;
      } else {
        const words = text.split(/\s+/).length;
        await sleep((600 + words * 420) / settings.rate);
        if (my !== S.run) return;
      }
    } else if (!/[\p{L}\p{N}]/u.test(itemText(it, true))) {
      // Tamamı parantez içi: atla
    } else {
      const url = audioUrl(it);
      preloadNext();
      let ok = url ? await playAudio(url, { volume: it.dir ? 0.85 : 1 }) : false;
      if (my !== S.run) return;
      if (!ok) { // hazır ses yoksa (ya da yüklenemediyse) telefonun sesiyle oku
        const v = voiceFor(it.who);
        ok = await tts.say(S.say(itemText(it, true)), {
          voice: v.voice, pitch: v.pitch,
          rate: settings.rate * v.rate * (it.dir ? 1.05 : 1),
          volume: it.dir ? 0.85 : 1,
        });
      }
      if (my !== S.run) return;
      if (!ok) { await sleep(50); }
      // Replikler arasında doğal bir nefes
      const nx = S.items[S.pos + 1];
      if (nx && nx.b !== it.b) await sleep(S.doc.kind === 'play' ? 220 / settings.rate : 120);
      if (my !== S.run) return;
    }
    S.pos++;
    if (S.pos % 5 === 0) savePos();
  }
  if (my === S.run && S.pos >= S.items.length) {
    S.playing = false; S.pos = S.items.length - 1; wakeOff(); updateWhere();
    store.set('konum:' + S.key, null);
    toast('Metnin sonu.');
  }
}

function waitTurn(it) {
  return new Promise(res => {
    hideTurn();
    const el = document.createElement('div');
    el.className = 'turn';
    el.innerHTML = `<div class="t"><b>Sıra sende: ${esc(titleCase(it.who))}</b>Repliğini söyle, sonra devam et.</div><button>Devam ▶</button>`;
    document.body.appendChild(el);
    const b = document.getElementById('b' + it.b);
    if (b && settings.hideMine) b.classList.add('hide');
    S.turnResolve = ok => { el.remove(); S.turnResolve = null; res(ok); };
    el.querySelector('button').onclick = () => {
      if (b && settings.hideMine) { b.classList.remove('hide'); }
      S.turnResolve?.(true);
    };
  });
}
function hideTurn() { if (S.turnResolve) S.turnResolve(false); document.querySelectorAll('.turn').forEach(e => e.remove()); }

/* ---------------- Sayfalar: bölümler / karakterler / ayarlar ---------------- */
function goSection(id) {
  closeSheet();
  const i = S.items.findIndex(it => it.b >= id);
  const el = document.getElementById('b' + id);
  if (i >= 0) jump(i, false);
  el?.scrollIntoView({ block: 'start', behavior: 'smooth' });
}
function openSections() {
  const cur = currentSection();
  sheet(`<h3>Bölümler</h3><p class="sub">Dokunduğun yerden okumaya başlar.</p>` +
    S.doc.sections.map(s => `<button class="list-item${s.level > 1 && S.doc.kind === 'play' ? ' sub2' : ''}" data-id="${s.id}">${cur && cur.id === s.id ? '▶ ' : ''}${esc(S.doc.kind === 'play' ? titleCase(s.title) : s.title)}</button>`).join(''),
  sh => sh.onclick = e => { const b = e.target.closest('[data-id]'); if (b) goSection(+b.dataset.id); });
}

function openRoles(partId) {
  if (!S.parts.length) return toast('Bu metinde karakter bulunamadı.');
  let pid = partId ?? partAtPos().id;
  const draw = sh => {
    const pt = S.parts.find(p => p.id === pid) || S.parts[0];
    const me = S.docPrefs.mine[pt.id];
    sh.innerHTML = `<div class="grab"></div><h3>Karakterini seç</h3>
      <p class="sub">Her katta bir karakter seçebilirsin. Senin repliklerin gelince uygulama susar, sen söylersin.</p>
      ${S.parts.length > 1 ? `<div class="rolebar" style="padding:0 18px 12px">${S.parts.map(p => `<button class="pill${p.id === pt.id ? ' on' : ''}" data-part="${p.id}">${esc(titleCase(p.title))}${S.docPrefs.mine[p.id] ? ' ✓' : ''}</button>`).join('')}</div>` : ''}
      ${pt.chars.map(c => `<div class="char">
        <span class="dot" style="background:${colorOf(c.name)}"></span>
        <span class="nm">${esc(titleCase(c.name))}<small>${c.lines} replik · ${genderOf(c.name) === 'F' ? 'kadın sesi' : 'erkek sesi'}</small></span>
        <button class="test" data-test="${esc(c.name)}" aria-label="Sesi dene">🔊</button>
        <button class="me${me === c.name ? ' on' : ''}" data-me="${esc(c.name)}">${me === c.name ? 'Benim' : 'Seç'}</button>
      </div>`).join('')}
      <div class="char"><span class="nm" style="font-weight:400;color:var(--muted)">Bu katta rolüm yok, sadece dinleyeceğim</span>
        <button class="me${!me ? ' on' : ''}" data-me="-">${!me ? 'Seçili' : 'Seç'}</button></div>
      <div class="grp"><span class="lbl">Sıram gelince</span>
        <div class="seg" id="seg-my">
          <button data-v="dur" class="${settings.myMode === 'dur' ? 'on' : ''}">Beklesin</button>
          <button data-v="bekle" class="${settings.myMode === 'bekle' ? 'on' : ''}">Süre kadar sussun</button>
          <button data-v="oku" class="${settings.myMode === 'oku' ? 'on' : ''}">Benimkini de oku</button>
        </div>
        <label class="tog" style="margin-top:10px">Repliklerimi gizle (ezber için)<input type="checkbox" id="t-hide" ${settings.hideMine ? 'checked' : ''}></label>
      </div>
      <div class="grp"><button class="btn primary" style="width:100%" id="b-done">Tamam</button></div>`;
  };
  sheet('', sh => {
    draw(sh);
    sh.onclick = e => {
      const t = e.target.closest('button, input'); if (!t) return;
      if (t.dataset.part != null) { pid = +t.dataset.part; draw(sh); return; }
      if (t.dataset.me) {
        if (t.dataset.me === '-' || S.docPrefs.mine[pid] === t.dataset.me) delete S.docPrefs.mine[pid];
        else S.docPrefs.mine[pid] = t.dataset.me; // tek seçim: öncekinin yerine geçer
      } else if (t.dataset.test) {
        tryCharVoice(t.dataset.test);
        return;
      } else if (t.dataset.v) {
        settings.myMode = t.dataset.v; saveSettings();
      } else if (t.id === 't-hide') {
        settings.hideMine = t.checked; saveSettings();
      } else if (t.id === 'b-done') { closeSheet(); return; }
      else return;
      store.set('belge:' + S.key, S.docPrefs);
      const y = sh.scrollTop; draw(sh); sh.scrollTop = y;
      applyPrefs();
    };
  });
}

// Karakterin sesini dinlet: hazır ses varsa ilk repliği, yoksa telefonun sesi
function tryCharVoice(name) {
  tts.stop(); stopAudio();
  const b = S.doc.blocks.find(x => x.type === 'line' && x.speakers[0] === name);
  const url = b && audioUrl({ b: b.id, s: 0 });
  if (url) { playAudio(url); return; }
  const v = voiceFor(name);
  tts.say('Merhaba, ben ' + titleCase(name) + '.', { voice: v.voice, pitch: v.pitch, rate: settings.rate * v.rate });
}

function applyPrefs() {
  const it = S.items[S.pos];
  const keep = it ? { b: it.b, s: it.s } : null;
  const was = S.playing;
  if (was) { S.run++; tts.stop(); stopAudio(); hideTurn(); }
  const y = window.scrollY;
  renderDoc(); renderRolebar(); buildQueue();
  window.scrollTo(0, y);
  if (keep) {
    let i = S.items.findIndex(x => x.b === keep.b && (x.s === keep.s || x.s === 'all' || keep.s === 'all'));
    if (i < 0) i = S.items.findIndex(x => x.b >= keep.b);
    S.pos = Math.max(0, i);
  }
  highlight(false);
  if (was) loop();
}

function openSettings() {
  const vs = tts.getVoices();
  const opts = (sel, g) => {
    const def = g === 'N' ? voiceFor(null).voice : tts.defaultVoice(g);
    return `<option value="">Otomatik${def ? ' (' + esc(def.name) + ')' : ''}</option>` +
      vs.map(v => `<option value="${esc(v.voiceURI)}" ${v.voiceURI === sel ? 'selected' : ''}>${esc(v.name)}${v.localService ? '' : ' · internet'}</option>`).join('');
  };
  const isPlay = S.doc.kind === 'play';
  sheet(`<h3>Ayarlar</h3><p class="sub">${vs.length ? vs.length + ' Türkçe ses bulundu.' : 'Türkçe ses bulunamadı. Telefon ayarlarından (Metin okuma / Konuşma) Türkçe ses indirebilirsin.'}</p>
    <div class="grp"><label class="lbl" for="r-rate">Hız: <span id="rate-v">${settings.rate.toFixed(2)}×</span></label>
      <input type="range" id="r-rate" min="0.6" max="1.8" step="0.05" value="${settings.rate}"></div>
    ${S.audio ? `<div class="grp"><span class="lbl">Sesler</span><p class="sub" style="padding:0;margin:0">${isPlay ? 'Bu metin hazır doğal seslerle okunur: kadın karakterler Emel, erkek karakterler Ahmet sesiyle, sahne yönergeleri anlatıcı sesiyle.' : 'Bu metin hazır doğal sesle (Emel) okunur.'}</p></div>` : `<div class="grp"><span class="lbl">Sesler</span>
      <div class="vrow"><span>${isPlay ? 'Anlatıcı' : 'Okuyucu'}</span><select id="v-N">${opts(settings.voiceN, 'N')}</select><button class="icon-btn" data-try="N">🔊</button></div>
      ${isPlay ? `<p class="sub" style="padding:0">Kadın karakterleri kadın sesi, erkek karakterleri erkek sesi okur.${vs.length <= 1 ? ' Telefonunda tek Türkçe ses olduğu için ses tonuyla ayrılırlar.' : ''}</p>` : ''}
    </div>`}
    ${isPlay ? `<div class="grp"><span class="lbl">Sahne yönergeleri</span>
      <div class="seg" id="seg-dir"><button data-v="oku" class="${settings.dirs === 'oku' ? 'on' : ''}">Anlatıcı okusun</button><button data-v="atla" class="${settings.dirs === 'atla' ? 'on' : ''}">Atla</button></div>
      <label class="tog" style="margin-top:8px">Karakter adlarını da oku<input type="checkbox" id="t-names" ${settings.names ? 'checked' : ''}></label>
      <button class="btn" style="width:100%;margin-top:8px" id="b-roles2">Karakterim ve sesler…</button></div>` : ''}
    <div class="grp"><label class="tog">Parantez içlerini oku<input type="checkbox" id="t-par" ${settings.parens ? 'checked' : ''}></label>
      <label class="tog">Başlıkları oku<input type="checkbox" id="t-head" ${settings.headings ? 'checked' : ''}></label></div>
    <div class="grp"><span class="lbl">Metin türü</span>
      <div class="seg" id="seg-kind"><button data-v="play" class="${isPlay ? 'on' : ''}">Tiyatro</button><button data-v="text" class="${!isPlay ? 'on' : ''}">Düz metin</button></div>
      <p class="sub" style="padding:0;margin-top:6px">Otomatik algılanır; yanlışsa buradan değiştir.</p></div>
    ${S.meta.dosya ? `<div class="grp"><a class="btn" style="width:100%" href="${esc(S.meta.dosya)}" target="_blank" rel="noopener">Orijinal dosyayı aç</a></div>` : ''}`,
  sh => {
    const rr = sh.querySelector('#r-rate');
    rr.oninput = () => { settings.rate = +rr.value; sh.querySelector('#rate-v').textContent = settings.rate.toFixed(2) + '×'; document.getElementById('b-rate').textContent = settings.rate.toFixed(settings.rate * 10 % 1 ? 2 : 1) + '×'; };
    rr.onchange = () => { saveSettings(); setRate(); };
    ['F', 'M', 'N'].forEach(k => { const s = sh.querySelector('#v-' + k); if (s) s.onchange = () => { settings['voice' + k] = s.value; saveSettings(); }; });
    sh.onclick = e => {
      const t = e.target.closest('button, input'); if (!t) return;
      if (t.dataset.try) {
        const k = t.dataset.try;
        const v = k === 'N' ? voiceFor(null).voice : tts.findVoice(settings['voice' + k], k);
        tts.stop(); tts.say('Merhaba, bu sesle okuyacağım.', { voice: v, rate: settings.rate }); return;
      }
      const seg = t.closest('.seg');
      if (seg && t.dataset.v) {
        seg.querySelectorAll('button').forEach(b => b.classList.toggle('on', b === t));
        if (seg.id === 'seg-dir') { settings.dirs = t.dataset.v; saveSettings(); applyPrefs(); }
        if (seg.id === 'seg-kind') {
          S.docPrefs.kind = t.dataset.v; store.set('belge:' + S.key, S.docPrefs);
          closeSheet(); renderReader({ paras: S.paras, title: S.doc.title, key: S.key, meta: S.meta });
        }
        return;
      }
      if (t.id === 't-names') { settings.names = t.checked; saveSettings(); applyPrefs(); }
      if (t.id === 't-par') { settings.parens = t.checked; saveSettings(); document.body.classList.toggle('noparen', !settings.parens); if (S.playing) jump(S.pos, true); }
      if (t.id === 't-head') { settings.headings = t.checked; saveSettings(); applyPrefs(); }
      if (t.id === 'b-roles2') openRoles();
    };
  });
}

/* ---------------- Yönlendirme ---------------- */
function loadingView(msg) { $app.innerHTML = `<div class="loading"><div class="spin"></div>${esc(msg)}</div>`; }

async function route() {
  const h = location.hash || '#/';
  if (h.startsWith('#/oku/')) {
    const id = decodeURIComponent(h.slice(6));
    loadingView('Metin hazırlanıyor…');
    const cat = await loadCatalog();
    const meta = [...(cat.tiyatro || []), ...(cat.okuma || [])].find(x => x.id === id);
    if (!meta) { toast('Metin bulunamadı.'); location.hash = '#/'; return; }
    try {
      const [paras, sesMap] = await Promise.all([
        fetch(meta.veri).then(r => r.json()),
        meta.ses ? fetch(meta.ses).then(r => r.ok ? r.json() : null).catch(() => null) : null,
      ]);
      meta.sesMap = sesMap;
      await renderReader({ paras, title: meta.baslik, key: 'y:' + meta.id + ':' + (meta.surum || ''), meta });
    } catch {
      toast('Metin yüklenemedi. İnternet bağlantını kontrol et.', 4000); location.hash = '#/';
    }
    return;
  }
  if (h === '#/yerel') {
    let p = window.__yerel;
    if (!p) { try { p = JSON.parse(sessionStorage.getItem('yerel')); } catch { /* */ } }
    if (!p) { location.hash = '#/'; return; }
    const key = 'l:' + hash(p.paras.slice(0, 40).map(x => x.t).join('\n'));
    await renderReader({ paras: p.paras, title: p.title, key, meta: {} });
    return;
  }
  renderHome();
}

window.addEventListener('hashchange', route);
window.addEventListener('pagehide', () => { if (S.playing) savePos(); });
document.body.classList.toggle('noparen', !settings.parens);
route();

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
