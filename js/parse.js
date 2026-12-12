// Paragraf listesini okunabilir belgeye çevirir.
// Blok türleri: h (başlık), line (replik), dir (sahne yönergesi), p (paragraf),
//               label (etiket: STAND-UP, DIŞ SES…), note (okunmayan not), cast (karakter listesi), pron (okunuş tablosu)

const up = s => s.toLocaleUpperCase('tr');
const low = s => s.toLocaleLowerCase('tr');
const isUpper = s => /\p{Lu}/u.test(s) && up(s) === s;

const SPEAKER = /^([\p{Lu}0-9][\p{Lu}0-9'’ .\/,()&-]{0,48}?)\s*:\s*(.*)$/u;
const TIMESTAMP = /\s*[([]\s*\d{1,2}:\d{2}\s*[–—-]\s*\d{1,2}:\d{2}\s*[)\]]\s*$/;
const CAST_HEAD = /^(karakterler|kişiler|oyuncular|roller|oyun kişileri)\b/i;
const PRON_HEAD = /^(okunuşlar|okunuş|telaffuz|telaffuzlar|söyleniş)\b/i;
const KNOWN_LABEL = /^(STAND[- ]?UP|DIŞ SES|DIS SES|HİKÂYE|HİKAYE|B[- ]?ROLL|ARA GEÇİŞ|JENERİK|SAHNE|NOT)\b/u;

const FEMALE_WORDS = /\b(kadın|kadini|kadın\w*|kız|kızı|anne|annesi|büyükanne|babaanne|anneanne|teyze|hala|abla|hanım|nine|gelin|eş(?:i)? kadın)\b/iu;
const MALE_WORDS = /\b(adam|erkek|delikanlı|baba|babası|dede|amca|dayı|abi|ağabey|oğlan|oğul|bey|enişte|kaptan)\b/iu;

const FEMALE_NAMES = new Set(('AYŞE FATMA EMİNE HATİCE ZEYNEP ELİF MERVE NECLA FİGEN SEVİM LEYLA PINAR JALE AYLA NİLGÜN MÜŞERREF ' +
  'DERİN GÜLSEREN NERMİN AYŞENUR GÜL GÜLSÜM SEMRA SEDA SİBEL SONGÜL SUNA ŞULE TÜLAY ÜMRAN YASEMİN ZEHRA NUR NURAY ' +
  'NERİMAN HÜLYA FİLİZ EBRU ESRA BURCU BUSE CEREN DİLEK EMEL GÖNÜL HANDE İPEK KADER MELEK MELİKE NAZLI NESRİN NİHAL ' +
  'ÖZLEM SEVGİ SELİN TUBA YELİZ ASLI AYTEN BAHAR BERNA CANAN DENİZ DİDEM DUYGU EDA GAMZE GİZEM GÜLAY GÜLER HAVVA ' +
  'İLKNUR KEZBAN LALE MÜGE NAZAN NEŞE NURTEN PERİHAN SAADET SEHER SEVDA SEVİL SULTAN ŞENAY ŞERİFE TUĞBA ÜLKÜ YELDA ' +
  'ZERRİN ZÜLEYHA HANIM ANNE TEYZE HALA ABLA KADIN KIZ NİNE GELİN').split(' '));
const MALE_HINT = new Set('BEY BABA AMCA DAYI DEDE ADAM OĞLAN ABİ AĞABEY KURYE POLİS GARSON BEKÇİ KAPICI MUHTAR'.split(' '));
const GROUP_ALL = /^(HEPSİ|HERKES|HEP BİRLİKTE|BİRLİKTE|KOro|KORO)$/iu;

function genderFromText(t) {
  if (!t) return null;
  const f = FEMALE_WORDS.test(t), m = MALE_WORDS.test(t);
  if (f && !m) return 'F';
  if (m && !f) return 'M';
  if (f && m) { // ilk geçen kazanır ("bir adam ... kadınların" gibi)
    const fi = t.search(FEMALE_WORDS), mi = t.search(MALE_WORDS);
    return fi < mi ? 'F' : 'M';
  }
  return null;
}
function genderFromName(name) {
  const words = name.split(/[\s'’]+/);
  if (words.some(w => FEMALE_NAMES.has(w))) return 'F';
  if (words.some(w => MALE_HINT.has(w))) return 'M';
  return null;
}

// "PINAR (TELEFONDAN)" → { names:['PINAR'], note:'telefondan' }; "NİHAT'IN SESİ (5. KAT)" → NİHAT
function parseSpeakerLabel(label) {
  let note = '';
  let s = label.replace(/\s*\(([^)]*)\)\s*/g, (_, n) => { note += (note ? ', ' : '') + low(n); return ' '; }).trim();
  s = s.replace(/['’](IN|İN|UN|ÜN|NIN|NİN|NUN|NÜN)\s+SESİ$/u, '').replace(/\s+SESİ$/u, m => (/^SES/.test(s) ? m : ''));
  const names = s.split(/\s*(?:\/|,|&|\bVE\b)\s*/u).map(x => x.trim()).filter(Boolean);
  return { names, note };
}

function looksLikeSpeaker(p) {
  if (p.it) return null;
  const m = SPEAKER.exec(p.t);
  if (!m) return null;
  const label = m[1].trim();
  if (!isUpper(label) || label.replace(/[^\p{L}]/gu, '').length < 2) return null;
  if (/^\d/.test(label) && !/^SES/.test(label)) return null;
  if (TIMESTAMP.test(p.t)) return null;
  return { label, text: m[2].trim() };
}

// Cümlelere böl → [{s, e}] (metin içindeki aralıklar)
const ABBR = /(?:^|[\s(])(?:Dr|Prof|Doç|Av|Op|Yrd|Öğr|Gör|vb|vs|vd|bkz|örn|Sn|St|Hz|No|Mah|Cad|Sok|Apt|Tel|[\p{Lu}]|[IVXLC]+|\d{1,2})\.$/u;
export function splitSentences(text) {
  const out = [];
  const re = /[.!?…]+["”’)\]]*(?=\s|$)/gu; // noktalama + ardından boşluk/son
  let start = 0, m;
  const push = e => {
    let s = start;
    while (s < e && /\s/.test(text[s])) s++;
    let ee = e;
    while (ee > s && /\s/.test(text[ee - 1])) ee--;
    if (ee > s) out.push({ s, e: ee });
    start = e;
  };
  while ((m = re.exec(text))) {
    const end = m.index + m[0].length;
    const before = text.slice(Math.max(0, m.index - 12), m.index + 1);
    const after = text.slice(end).trimStart();
    // Kısaltma / sıra sayısı ("Dr. Ali", "II. Bayezid", "1. Kat") ya da küçük harfle devam → cümle bitmedi
    if (m[0] === '.' && ABBR.test(before) && /^\p{Lu}|^\d/u.test(after)) continue;
    if (/^\p{Ll}/u.test(after)) continue;
    push(end);
  }
  push(text.length);
  // Çok uzun cümleleri virgül/noktalı virgülden böl (bazı telefonlar uzun cümlede takılıyor)
  const res = [];
  for (const r of out) {
    let { s, e } = r;
    while (e - s > 260) {
      const chunk = text.slice(s, s + 260);
      const cut = Math.max(chunk.lastIndexOf('; '), chunk.lastIndexOf(': '), chunk.lastIndexOf(', '));
      if (cut < 80) break;
      res.push({ s, e: s + cut + 1 });
      s = s + cut + 2;
    }
    res.push({ s, e });
  }
  return res.length ? res : [{ s: 0, e: text.length }];
}

function parsePronLines(rawLines) {
  // Parantezi bir sonraki satıra taşmış satırları birleştir
  const lines = [];
  for (const l of rawLines) {
    const last = lines[lines.length - 1];
    if (last && (last.match(/\(/g) || []).length > (last.match(/\)/g) || []).length) lines[lines.length - 1] = last + ' ' + l;
    else lines.push(l);
  }
  const out = [];
  for (const raw of lines) {
    const t = raw.replace(/^[●•▪◦■–-]\s*/, '').trim();
    const m = /^(.+?)\s*(?::|→|=>|=|—)\s*(.+)$/.exec(t);
    if (!m) continue;
    const from = m[1].trim();
    const to = m[2].replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s+/g, ' ').trim();
    if (from && to && from !== to && from.length < 60) out.push([from, to]);
  }
  return out;
}

// Parantez içi aralıklarını bul (cümle sınırlarını aşsa bile)
export function parenRanges(text) {
  const out = []; let depth = 0, st = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '(' || c === '[') { if (!depth++) st = i; }
    else if ((c === ')' || c === ']') && depth) { if (!--depth) out.push([st, i + 1]); }
  }
  if (depth) out.push([st, text.length]);
  return out;
}
export function withoutParens(b, s, e) {
  const rs = b._pr ||= parenRanges(b.text);
  let out = '', i = s;
  for (const [a, z] of rs) {
    if (z <= s || a >= e) continue;
    out += b.text.slice(i, Math.max(i, a)); i = Math.max(i, z);
  }
  return (out + b.text.slice(Math.min(i, e), e)).replace(/\s+([,.!?;:])/g, '$1').replace(/\s{2,}/g, ' ').trim();
}


export function makePronouncer(pairs) {
  if (!pairs.length) return t => t;
  const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/['’]/g, "['’]");
  const sorted = [...pairs].sort((a, b) => b[0].length - a[0].length);
  const map = new Map(sorted.map(([f, t]) => [low(f).replace(/’/g, "'"), t]));
  const re = new RegExp(`(?<![\\p{L}])(${sorted.map(p => esc(p[0])).join('|')})`, 'giu');
  return text => text.replace(re, m => map.get(low(m).replace(/’/g, "'")) ?? m);
}

export function parseDoc(paras, opts = {}) {
  const speakerish = paras.filter(p => looksLikeSpeaker(p)).length;
  const kind = opts.kind || (speakerish >= 8 && speakerish / Math.max(1, paras.length) > 0.15 ? 'play' : 'text');

  const blocks = [];
  const chars = new Map(); // NAME → {name, gender, desc, lines, order}
  const pron = [];
  const addChar = (name, extra = {}) => {
    let c = chars.get(name);
    if (!c) { c = { name, gender: null, desc: '', lines: 0, order: chars.size }; chars.set(name, c); }
    Object.assign(c, Object.fromEntries(Object.entries(extra).filter(([, v]) => v != null && v !== '')));
    return c;
  };

  let mode = null; // 'cast' | 'pron'
  let castLevel = 0;
  let title = opts.title || '';

  const TS_ONLY = /^\s*[([]?\s*\d{1,2}:\d{2}\s*[–—-]\s*\d{1,2}:\d{2}\s*[)\]]?\s*$/;
  paras.forEach((p, i) => {
    // "tabak.Masada" gibi boşluksuz yazılmış cümle geçişlerine boşluk koy
    const t = p.t.replace(/(\p{Ll}{2})([.!?])(\p{Lu}\p{Ll})/gu, '$1$2 $3');
    // Başlığın altına ayrı satıra düşmüş zaman damgası: önceki başlığa ekle
    if (TS_ONLY.test(t)) {
      const prev = blocks[blocks.length - 1];
      if (prev && prev.type === 'h') { prev.time = t.replace(/[()[\]\s]/g, ''); return; }
    }
    // İki satıra bölünmüş başlık: "Hikâye 2: Kendi vakfına dava" + "açan adam (16:35–18:05)"
    {
      const prev = blocks[blocks.length - 1];
      const pp = paras[i - 1];
      if (prev && prev.type === 'h' && !prev.time && pp && prev._src === i - 1 &&
          /^\p{Ll}/u.test(t) && t.length < 60 && Math.abs((p.rel || 1) - (pp.rel || 1)) < 0.05) {
        prev.text = (prev.text + ' ' + t.replace(TIMESTAMP, '').trim()).trim();
        const m = t.match(TIMESTAMP);
        if (m) prev.time = m[0].replace(/[()[\]\s]/g, '');
        return;
      }
    }
    const nextTs = paras[i + 1] && TS_ONLY.test(paras[i + 1].t);
    const tsHeading = (TIMESTAMP.test(t) || nextTs) && t.length < 120;
    const isHeading = (p.rel >= 1.15 && t.length < 90) || tsHeading ||
      (kind === 'text' && p.b && t.length < 70 && p.rel >= 1 && !/[.,;:]$/.test(t) && !isUpper(t)) ||
      (kind === 'play' && p.b && p.rel >= 1.1 && t.length < 60);

    if (!title && kind === 'text' && i < 3 && p.rel >= 1.15 && !CAST_HEAD.test(t) && !PRON_HEAD.test(t)) title = t;

    // Okunuş tablosu
    if (PRON_HEAD.test(t) && t.length < 40) {
      mode = 'pron';
      blocks.push({ type: 'pron', text: t, pairs: [] });
      return;
    }
    if (mode === 'pron') {
      const pairs = parsePronLines(p.lines || [t]);
      const isLegend = /etiket/i.test(t);
      if (pairs.length && !isHeading && !isLegend) {
        pron.push(...pairs);
        blocks[blocks.length - 1].pairs.push(...pairs);
        return;
      }
      mode = null;
    }

    // Karakter listesi
    if (kind === 'play' && CAST_HEAD.test(t) && t.length < 40) {
      mode = 'cast'; castLevel = p.rel;
      blocks.push({ type: 'cast', text: t, items: [] });
      return;
    }
    if (mode === 'cast') {
      const sp = looksLikeSpeaker({ ...p, it: false });
      const endCast = isHeading && isUpper(t) && !sp;
      if (!endCast) {
        const castBlock = blocks.filter(b => b.type === 'cast').pop();
        if (sp) {
          const { names } = parseSpeakerLabel(sp.label);
          names.forEach(n => addChar(n, { desc: sp.text, gender: genderFromText(sp.text) }));
          castBlock.items.push({ name: sp.label, desc: sp.text });
        } else {
          castBlock.items.push({ group: t });
        }
        return;
      }
      mode = null;
    }

    if (isHeading) {
      blocks.push({ type: 'h', text: t.replace(TIMESTAMP, '').trim(), time: (t.match(TIMESTAMP) || [''])[0].replace(/[()[\]\s]/g, ''), level: p.rel >= 1.4 ? 1 : 2, _src: i });
      return;
    }

    if (kind === 'play') {
      const sp = looksLikeSpeaker(p);
      if (sp && sp.text) {
        let { names, note } = parseSpeakerLabel(sp.label);
        const all = names.length === 1 && GROUP_ALL.test(names[0]);
        if (!all) {
          const prevDir = blocks.length && blocks[blocks.length - 1].type === 'dir' ? blocks[blocks.length - 1].text : '';
          names.forEach(n => {
            const isNew = !chars.has(n);
            const c = addChar(n);
            if (isNew && !c.gender) c.gender = genderFromText(prevDir);
            c.lines++;
          });
        }
        blocks.push({ type: 'line', label: sp.label, speakers: all ? ['*'] : names, note, text: sp.text });
        return;
      }
      blocks.push({ type: 'dir', text: t });
      return;
    }

    // Düz metin / okuma metni
    if ((KNOWN_LABEL.test(t) || (isUpper(t) && p.rel < 0.9)) && t.length < 70) {
      blocks.push({ type: 'label', text: t });
      return;
    }
    if (p.rel <= 0.85 || /^\([^)]*\)\.?$/.test(t)) {
      blocks.push({ type: 'note', text: t });
      return;
    }
    blocks.push({ type: 'p', text: t, it: p.it });
  });

  // Cinsiyet tamamlama
  chars.forEach(c => { if (!c.gender) c.gender = genderFromName(c.name) || 'M'; });

  // Cümleler
  blocks.forEach((b, i) => {
    b.id = i;
    if (b.type === 'line' || b.type === 'dir' || b.type === 'p' || b.type === 'h') b.sents = splitSentences(b.text);
  });

  const sections = blocks.filter(b => b.type === 'h').map(b => ({ id: b.id, title: b.text, level: b.level }));
  const characters = [...chars.values()].filter(c => c.lines > 0).sort((a, b) => a.order - b.order);
  return { kind, title: title || 'Metin', blocks, sections, characters, cast: [...chars.values()], pron };
}
