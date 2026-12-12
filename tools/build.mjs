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
    fs.mkdirSync(path.join(out, 'dosya'), { recursive: true });
    const dosyaAd = `${id}${path.extname(name).toLowerCase()}`;
    fs.copyFileSync(file, path.join(out, 'dosya', dosyaAd));
    liste[kind].push({ id, baslik, tarih: gitDate(file), surum, veri: `data/${id}.json?v=${surum}`, dosya: `dosya/${dosyaAd}` });
    console.log(`✓ ${kind}/${name} → ${paras.length} paragraf`);
  }
}
for (const kind of KINDS) liste[kind].sort((a, b) => b.tarih.localeCompare(a.tarih));
fs.writeFileSync(path.join(out, 'data', 'liste.json'), JSON.stringify(liste, null, 1));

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
