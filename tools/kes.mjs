// Kullanım: node tools/kes.mjs girdi.pdf cikti.pdf 1 14
import fs from 'node:fs';
import { PDFDocument } from 'pdf-lib';
const [, , inp, out, a, b] = process.argv;
const src = await PDFDocument.load(fs.readFileSync(inp));
const dst = await PDFDocument.create();
const idx = Array.from({ length: +b - +a + 1 }, (_, i) => +a - 1 + i);
(await dst.copyPages(src, idx)).forEach(p => dst.addPage(p));
fs.writeFileSync(out, await dst.save());
console.log('ok', idx.length, 'sayfa');
