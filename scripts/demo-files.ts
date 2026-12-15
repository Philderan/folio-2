// Genera documentos ficticios para probar Folio: `npm run demo:files` → carpeta demo/.
import fs from 'node:fs';
import path from 'node:path';
import { pampaPdf, pampaMovements, litoralPdf, lastYearWorkbook } from '../tests/fixtures.js';
import { macroPdf, macroWorkbook } from '../tests/macro-fixtures.js';
import { categoriaPdf, categoriaWorkbook } from '../tests/categoria-fixtures.js';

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
// Forma de Macro: tres cuentas (dos en pesos, una en dólares) y planillas separadas por moneda.
fs.writeFileSync(path.join(out, '4-demo-macro-2026-07.pdf'), macroPdf(2026, 7));
fs.writeFileSync(path.join(out, '5-demo-macro-pesos-2025.xlsx'), await macroWorkbook('ARS', 2025));
fs.writeFileSync(path.join(out, '6-demo-macro-dolares-2025.xlsx'), await macroWorkbook('USD', 2025));
// Estudio que concilia por categoría (títulos en dos filas, importes sumados por día).
fs.writeFileSync(path.join(out, '7-ficticia-categoria-2026-06.pdf'), categoriaPdf(2026, 6));
fs.writeFileSync(path.join(out, '8-ficticia-categoria-2025.xlsx'), await categoriaWorkbook(2025));
console.log('Documentos ficticios en', out);
