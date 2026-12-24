// Siteyi _site/ klasörüne derler: uygulama dosyaları + icerik/ altındaki metinlerin hazır hâli.
// Kullanım: node tools/build.mjs
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import mammoth from 'mammoth';
import { DOMParser } from 'linkedom';
import { extractFromBuffer } from '../js/extract.js';
import { parseDoc, makePronouncer, withoutParens } from '../js/parse.js';

globalThis.DOMParser = DOMParser;
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, '$1')), '..');
const out = path.join(root, '_site');
const KINDS = ['tiyatro', 'okuma'];
const EXT = /\.(pdf|docx|txt|md)$/i;

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(path.join(out, 'data'), { recursive: true });

// 1) Uygulama dosyalarını kopyala
for (const f of ['index.html', 'manifest.webmanifest']) fs.copyFileSync(path.join(root, f), path.join(out, f));
for (const d of ['css', 'js', 'vendor', 'img']) fs.cpSync(path.join(root, d), path.join(out, d), { recursive: true });

// 2) Metinleri işle
const slug = s => s.toLocaleLowerCase('tr').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ı/g, 'i')
  .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'metin';
function gitDate(file) {
  try {
    const d = execFileSync('git', ['log', '-1', '--format=%cI', '--', file], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    if (d) return d;
  } catch { /* git yok */ }
  return fs.statSync(file).mtime.toISOString();
}

const liste = { tiyatro: [], okuma: [], olusturma: new Date().toISOString() };

// ---- Ses planı: her cümle için hangi ses, hangi metin ----
// Kadın karakterler Emel, erkekler Ahmet; her karaktere küçük ton/hız farkı (birbirinden ayırt edilsin)
const SES = process.env.SES !== '0';
const jobs = new Map();
const fnv = s => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; };
const NARRATOR = { voice: 'tr-TR-EmelNeural', pitch: '-12Hz', rate: '+6%' };
const READER = { voice: 'tr-TR-EmelNeural', pitch: '+0Hz', rate: '+0%' };
function charVoice(c) {
  const h = fnv(c.name);
  const pitch = [0, -5, 5, -9, 9][h % 5];
  const rate = [0, -4, 4][(h >>> 4) % 3];
  return { voice: c.gender === 'F' ? 'tr-TR-EmelNeural' : 'tr-TR-AhmetNeural', pitch: `${pitch >= 0 ? '+' : ''}${pitch}Hz`, rate: `${rate >= 0 ? '+' : ''}${rate}%` };
}
function job(text, v) {
  text = text.replace(/\s+/g, ' ').trim();
  if (!/[\p{L}\p{N}]/u.test(text)) return '';
  const h = crypto.createHash('sha1').update([v.voice, v.pitch, v.rate, text].join('|')).digest('hex').slice(0, 16);
  if (!jobs.has(h)) jobs.set(h, { h, text, ...v });
  return h;
}
const titleCase = s => s.toLocaleLowerCase('tr').replace(/(^|[\s/(-])(\p{L})/gu, (_, a, b) => a + b.toLocaleUpperCase('tr'));
function planAudio(paras) {
  const doc = parseDoc(paras);
  const say = makePronouncer(doc.pron);
  const play = doc.kind === 'play';
  const chars = new Map(doc.cast.map(c => [c.name, c]));
  const map = { kind: doc.kind, a: {}, n: {} };
  for (const b of doc.blocks) {
    if (!b.sents) continue;
    let v = play ? NARRATOR : READER;
    if (b.type === 'line' && b.speakers[0] !== '*') v = charVoice(chars.get(b.speakers[0]) || { name: b.speakers[0], gender: 'M' });
    b.sents.forEach((r, i) => {
      const full = job(say(b.text.slice(r.s, r.e)), v);
      const np = job(say(withoutParens(b, r.s, r.e)), v);
      map.a[`${b.id}:${i}`] = np === full ? full : [full, np];
    });
    if (b.type === 'line' && b.speakers[0] !== '*') {
      const key = b.speakers.join(' / ');
      if (!(key in map.n)) map.n[key] = job(titleCase(b.speakers.join(' ve ')) + '.', NARRATOR);
    }
  }
  if (!play) map.tam = planTrack(doc, say);
  return map;
}
// Okuma metni: baştan sona tek ses dosyası (cümle aralarında bekleme olmaz).
// Anahtar = başlıklar okunsun mu + parantez içleri okunsun mu; "k" cümle sırası (blok:cümle).
function planTrack(doc, say) {
  const tam = {};
  for (const bas of [0, 1]) for (const par of [0, 1]) {
    const k = [], c = [];
    for (const b of doc.blocks) {
      if (!b.sents || (b.type === 'h' && !bas)) continue;
      b.sents.forEach((r, i) => {
        let t = say(par ? b.text.slice(r.s, r.e) : withoutParens(b, r.s, r.e)).replace(/\s+/g, ' ').trim();
        if (!/[\p{L}\p{N}]/u.test(t)) return;
        if (b.type === 'h' && !/[.!?…:]$/.test(t)) t += '.';
        k.push(`${b.id}:${i}`); c.push([b.id, t]);
      });
    }
    if (!c.length) continue;
    const h = 'tam-' + crypto.createHash('sha1').update(JSON.stringify([2, READER, c])).digest('hex').slice(0, 16);
    if (!jobs.has(h)) jobs.set(h, { h, cumleler: c, ...READER });
    tam[`${bas}${par}`] = { h, k };
  }
  return tam;
}
const used = new Set();
for (const kind of KINDS) {
  const dir = path.join(root, 'icerik', kind);
  if (!fs.existsSync(dir)) continue;
  for (const name of fs.readdirSync(dir).filter(n => EXT.test(n))) {
    const file = path.join(dir, name);
    const buf = fs.readFileSync(file);
    const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
    let paras;
    try {
      paras = await extractFromBuffer(name, ab, { pdfjs, mammoth });
    } catch (e) {
      console.error(`HATA ${kind}/${name}: ${e.message}`);
      continue;
    }
    if (!paras.length) { console.error(`UYARI ${kind}/${name}: metin bulunamadı (taranmış PDF olabilir)`); continue; }
    const baslik = name.replace(EXT, '').replace(/[_]+/g, ' ').trim();
    let id = slug(baslik); while (used.has(id)) id += '-2'; used.add(id);
    const surum = crypto.createHash('sha1').update(buf).digest('hex').slice(0, 8);
    paras.forEach(p => { if (p.lines && p.lines.length === 1) delete p.lines; });
    fs.writeFileSync(path.join(out, 'data', `${id}.json`), JSON.stringify(paras));
    let ses;
    if (SES) {
      fs.writeFileSync(path.join(out, 'data', `${id}.ses.json`), JSON.stringify(planAudio(paras)));
      ses = `data/${id}.ses.json?v=${surum}`;
    }
    fs.mkdirSync(path.join(out, 'dosya'), { recursive: true });
    const dosyaAd = `${id}${path.extname(name).toLowerCase()}`;
    fs.copyFileSync(file, path.join(out, 'dosya', dosyaAd));
    liste[kind].push({ id, baslik, tarih: gitDate(file), surum, veri: `data/${id}.json?v=${surum}`, ses, dosya: `dosya/${dosyaAd}` });
    console.log(`✓ ${kind}/${name} → ${paras.length} paragraf`);
  }
}
for (const kind of KINDS) liste[kind].sort((a, b) => b.tarih.localeCompare(a.tarih));
fs.writeFileSync(path.join(out, 'data', 'liste.json'), JSON.stringify(liste, null, 1));
if (SES) {
  fs.writeFileSync(path.join(out, 'ses-isler.json'), JSON.stringify([...jobs.values()]));
  console.log(`Ses işi: ${jobs.size} cümle → sonra: python tools/seslendir.py`);
}

// 3) Service worker: sürüm = tüm dosyaların özeti (her yayında önbellek yenilenir)
const h = crypto.createHash('sha1');
const walk = d => fs.readdirSync(d, { withFileTypes: true }).forEach(e => {
  const p = path.join(d, e.name);
  if (e.isDirectory()) walk(p); else h.update(e.name).update(fs.readFileSync(p));
});
walk(out);
const sw = fs.readFileSync(path.join(root, 'sw.js'), 'utf8').replace('__SURUM__', h.digest('hex').slice(0, 10));
fs.writeFileSync(path.join(out, 'sw.js'), sw);
fs.writeFileSync(path.join(out, '.nojekyll'), '');
console.log('Site hazır: _site/');
