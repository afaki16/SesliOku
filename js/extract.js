// Dosyadan (PDF / Word / TXT) paragraf listesi çıkarır.
// Paragraf: { t: metin, it: italik mi, b: kalın mı, rel: gövde yazısına göre boyut, pg: sayfa }

const SPEAKER_START = /^[\p{Lu}][\p{Lu}0-9'’ ./()-]{0,44}\s*:/u;
const BULLET_START = /^[●•▪◦■–-]\s/;
const SENT_END = /[.!?…:"”’)\]]$/;

export async function extractFromBuffer(name, buf, libs) {
  const ext = (name.split('.').pop() || '').toLowerCase();
  if (ext === 'pdf') return extractPdf(buf, libs.pdfjs);
  if (ext === 'docx') return extractDocx(buf, libs.mammoth);
  if (ext === 'doc') throw new Error('Eski .doc biçimi desteklenmiyor. Word\'de "Farklı kaydet → .docx" yapıp tekrar dene.');
  const text = new TextDecoder('utf-8').decode(buf);
  return extractText(text);
}

/* ---------------- TXT / yapıştırılan metin ---------------- */
export function extractText(text) {
  const lines = text.replace(/\r\n?/g, '\n').split('\n').map(l => l.replace(/\s+/g, ' ').trim());
  const paras = [];
  let prevBlank = true;
  for (const l of lines) {
    if (!l) { prevBlank = true; continue; }
    const last = paras[paras.length - 1];
    // Sabit satır kırılımlı yapıştırmaları birleştir: önceki satır cümle sonu değil ve bu satır küçük harfle başlıyor
    if (last && !prevBlank && !SENT_END.test(last.t) && /^\p{Ll}/u.test(l) && !SPEAKER_START.test(l)) {
      last.t += ' ' + l;
    } else {
      paras.push({ t: l, it: false, b: false, rel: 1, pg: 1 });
    }
    prevBlank = false;
  }
  return paras;
}

/* ---------------- Word (.docx) ---------------- */
export async function extractDocx(buf, mammoth) {
  const res = await mammoth.convertToHtml({ arrayBuffer: buf });
  const doc = new DOMParser().parseFromString(res.value, 'text/html');
  const paras = [];
  doc.body.querySelectorAll('p, h1, h2, h3, h4, h5, h6, li').forEach(el => {
    if (el.tagName === 'P' && el.closest('li')) return;
    const t = el.textContent.replace(/\s+/g, ' ').trim();
    if (!t) return;
    const total = t.replace(/\s/g, '').length || 1;
    const count = sel => [...el.querySelectorAll(sel)].reduce((n, e) => n + e.textContent.replace(/\s/g, '').length, 0);
    const h = /^H(\d)$/.exec(el.tagName);
    paras.push({
      t,
      it: count('em, i') > total / 2,
      b: !!h || count('strong, b') > total / 2,
      rel: h ? [0, 1.8, 1.5, 1.3, 1.2, 1.1, 1.1][+h[1]] : 1,
      pg: 1,
    });
  });
  return paras;
}

/* ---------------- PDF ---------------- */
function fontStyle(page, fontName, style) {
  let name = '', it = false, b = false;
  try {
    const f = page.commonObjs.get(fontName);
    if (f) { name = f.name || ''; it = !!f.italic; b = !!(f.bold || f.black); }
  } catch { /* yazı tipi henüz yüklenmemiş */ }
  name += ' ' + ((style && style.fontFamily) || '');
  return {
    it: it || /italic|oblique/i.test(name),
    b: b || /bold|black|heavy|semibold|demi/i.test(name),
  };
}

export async function extractPdf(buf, pdfjs) {
  const pdf = await pdfjs.getDocument({ data: new Uint8Array(buf), isEvalSupported: false }).promise;
  const pages = [];
  for (let p = 1; p <= pdf.numPages; p++) {
    const page = await pdf.getPage(p);
    try { await page.getOperatorList(); } catch { /* yalnızca yazı tipi bilgisi için */ }
    const tc = await page.getTextContent();
    const fonts = {};
    const lines = [];
    let cur = null;
    const flush = () => {
      if (cur) splitRuns(cur).forEach(l => { if (l.text.trim()) lines.push(l); });
      cur = null;
    };
    for (const it of tc.items) {
      if (!('str' in it)) continue;
      const x = it.transform[4], y = it.transform[5];
      const h = Math.abs(it.transform[3]) || it.height || 10;
      if (it.str) {
        if (cur && Math.abs(y - cur.y) > Math.max(2, h * 0.45)) flush();
        if (!cur) cur = { y, x, h, runs: [], endX: x };
        const f = fonts[it.fontName] || (fonts[it.fontName] = fontStyle(page, it.fontName, tc.styles[it.fontName]));
        const lastRun = cur.runs[cur.runs.length - 1];
        const gap = lastRun && !/\s$/.test(lastRun.text) && !/^\s/.test(it.str) && x - cur.endX > h * 0.12 ? ' ' : '';
        const n = it.str.replace(/\s/g, '').length;
        if (lastRun && (lastRun.it === f.it || !n)) {
          lastRun.text += gap + it.str; lastRun.n += n; if (f.b) lastRun.bC += n;
        } else {
          cur.runs.push({ text: (lastRun ? gap : '') + it.str, it: f.it, n, bC: f.b ? n : 0 });
        }
        cur.endX = x + (it.width || 0);
        if (n) cur.h = Math.max(cur.h, h);
      }
      if (it.hasEOL) flush();
    }
    flush();
    pages.push(lines.map(l => ({
      t: l.text.replace(/\s+/g, ' ').trim(), y: l.y, x: l.x, h: l.h,
      it: l.it, b: l.b, pg: p,
    })));
    page.cleanup();
  }
  await pdf.destroy();
  removeRunningHeaders(pages);
  return linesToParagraphs(pages);
}

// Her sayfada tekrar eden üst/alt bilgi satırlarını ("Bursa #3 · okuma metni · 4" gibi) at
function removeRunningHeaders(pages) {
  const norm = t => t.toLocaleLowerCase('tr').replace(/\d+/g, '#').replace(/\s+/g, ' ');
  const counts = new Map();
  pages.forEach(lines => {
    const seen = new Set();
    [...lines.slice(0, 2), ...lines.slice(-2)].forEach(l => {
      const k = norm(l.t);
      if (l.t.length < 100 && !seen.has(k)) { seen.add(k); counts.set(k, (counts.get(k) || 0) + 1); }
    });
  });
  const limit = Math.max(3, Math.ceil(pages.length * 0.4));
  pages.forEach((lines, i) => {
    pages[i] = lines.filter((l, j) => {
      if (/^\d{1,3}$/.test(l.t)) return false; // tek başına sayfa numarası
      const edge = j < 2 || j >= lines.length - 2;
      return !(edge && (counts.get(norm(l.t)) || 0) >= limit);
    });
  });
}

// Bir satırı italik/normal geçişlerinden böl (ör. replik + aynı satırdaki sahne yönergesi)
function splitRuns(cur) {
  const out = [];
  for (const r of cur.runs) {
    const last = out[out.length - 1];
    if (last && (last.it === r.it || r.n < 4 || last.n < 4)) {
      last.text += r.text; last.n += r.n; last.bC += r.bC; last.itC += r.it ? r.n : 0;
    } else {
      out.push({ text: r.text, n: r.n, bC: r.bC, itC: r.it ? r.n : 0 });
    }
  }
  return out.map(o => ({ y: cur.y, x: cur.x, h: cur.h, text: o.text, it: o.itC > o.n / 2, b: o.bC > o.n / 2 }));
}

function mode(values, step) {
  const m = new Map();
  values.forEach(([v, w]) => { const k = Math.round(v / step) * step; m.set(k, (m.get(k) || 0) + w); });
  let best = values.length ? values[0][0] : 0, bw = -1;
  m.forEach((w, k) => { if (w > bw) { bw = w; best = k; } });
  return best;
}

function linesToParagraphs(pages) {
  const all = pages.flat();
  const body = mode(all.map(l => [l.h, l.t.length]), 0.5) || 10;
  // Aynı paragraf içindeki normal satır aralığı (yazı boyutuna oranla)
  const gaps = [];
  pages.forEach(lines => {
    for (let i = 1; i < lines.length; i++) {
      const g = (lines[i - 1].y - lines[i].y) / Math.max(lines[i - 1].h, lines[i].h);
      if (g > 0.5 && g < 4) gaps.push([g, 1]);
    }
  });
  const lineGap = mode(gaps, 0.05) || 1.2;

  const paras = [];
  let last = null;
  pages.forEach(lines => {
    lines.forEach((l, i) => {
      const rel = Math.round((l.h / body) * 100) / 100;
      let join = false;
      if (last) {
        if (i === 0) {
          // Sayfa geçişi: cümle yarım kaldıysa ve yeni sayfa küçük harfle başlıyorsa birleştir
          join = !SENT_END.test(last.t) && /^\p{Ll}/u.test(l.t) && last.it === l.it;
        } else {
          const prev = lines[i - 1];
          const g = (prev.y - l.y) / Math.max(prev.h, l.h);
          join = g <= lineGap * 1.3 && last.it === l.it && last.b === l.b &&
            Math.abs(last.rel - rel) < 0.12 && !SPEAKER_START.test(l.t) && !BULLET_START.test(l.t);
        }
      }
      if (join) { last.t += (last.t.endsWith('-') && /^\p{Ll}/u.test(l.t) ? '' : ' ') + l.t; last.lines.push(l.t); }
      else { last = { t: l.t, it: l.it, b: l.b, rel, pg: l.pg, lines: [l.t] }; paras.push(last); }
    });
  });
  paras.forEach(p => { p.t = p.t.replace(/\s+/g, ' ').trim(); });
  return paras.filter(p => p.t);
}
