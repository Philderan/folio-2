// Genera documentos ficticios para probar Folio: `npm run demo:files` → carpeta demo/.
import fs from 'node:fs';
import path from 'node:path';
import { pampaPdf, pampaMovements, litoralPdf, lastYearWorkbook } from '../tests/fixtures.js';

const out = path.resolve('demo');
fs.mkdirSync(out, { recursive: true });
let opening = 1_000_000;
for (let m = 7; m <= 11; m++) {
  const p = pampaPdf(2026, m, opening, pampaMovements(m, m === 7 || m === 10));
  fs.writeFileSync(path.join(out, `1-acme-banco-pampa-2026-${String(m).padStart(2, '0')}.pdf`), p.buffer);
  opening = p.closing;
}
fs.writeFileSync(path.join(out, '2-acme-banco-pampa-2025-conciliado.xlsx'), await lastYearWorkbook(2025));
fs.writeFileSync(path.join(out, '3-rivera-banco-litoral-2026-07.pdf'), litoralPdf(2026, 7, 500_000, pampaMovements(7, true)).buffer);
console.log('Documentos ficticios en', out);
