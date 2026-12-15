// Excel modelo del estudio: entender su estructura, aprender del año anterior y guardar solo el diseño.
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import type { Side, TemplateStructure } from '../../shared/types.js';
import { conceptKey } from '../../shared/concepts.js';
import { useAI, type AIContext } from '../ai/index.js';
import { analyzeGrid } from '../ai/local.js';
import { HttpError } from '../errors.js';

export const cellText = (value: ExcelJS.CellValue): string => {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === 'object') {
    if ('richText' in value) return value.richText.map(r => r.text).join('');
    if ('result' in value) return cellText(value.result as ExcelJS.CellValue);
    if ('formula' in value || 'sharedFormula' in value) return '';
    if ('text' in value) return String(value.text);
    return '';
  }
  return String(value);
};
export const cellNumber = (value: ExcelJS.CellValue): number | null => {
  if (typeof value === 'number') return value;
  if (value && typeof value === 'object' && 'result' in value && typeof value.result === 'number') return null; // fórmulas: no son movimientos
  return null;
};

/** Vista compacta de una hoja para la IA: "R24: A=Gastos | B=IVA". */
export function sheetGrid(ws: ExcelJS.Worksheet, maxRows = 40): string {
  const out: string[] = [];
  let dataRows = 0;
  ws.eachRow({ includeEmpty: false }, (row, n) => {
    if (out.length >= maxRows) return;
    const cells: string[] = [];
    row.eachCell({ includeEmpty: false }, cell => {
      const text = cellText(cell.value).replace(/\s+/g, ' ').trim().slice(0, 40);
      if (text && cells.length < 22) cells.push(`${cell.address.replace(/\d+/, '')}=${text}`);
    });
    if (!cells.length) return;
    // Después de los títulos alcanza con unos pocos renglones de ejemplo.
    if (out.some(l => /FECHA/i.test(l) && /CONCEPTO|DESCRIP|DETALLE/i.test(l))) { if (++dataRows > 6) return; }
    out.push(`R${n}: ${cells.join(' | ')}`);
  });
  return out.join('\n');
}

const letters = /^[A-Z]{1,3}$/;
function validStructure(s: TemplateStructure | null, wb: ExcelJS.Workbook): s is TemplateStructure {
  if (!s || !wb.getWorksheet(s.sheet)) return false;
  if (!letters.test(s.dateCol) || !letters.test(s.descCol) || !s.columns.length) return false;
  return s.columns.every(c => letters.test(c.col) && c.label && (c.side === 'debit' || c.side === 'credit')) && s.firstDataRow > s.headerRow;
}

/** Una planilla de conciliación nunca usa más filas que estas. Lo que esté más abajo es una celda suelta o formato. */
export const ROW_LIMIT = 5000;
const VALIDATION_LIMIT = 1000;

/**
 * Limpia el .xlsx antes de abrirlo con ExcelJS: descarta filas por debajo de ROW_LIMIT (por ejemplo una celda
 * suelta en la fila 1.048.576) y acota validaciones de columna entera, que ExcelJS expande celda por celda.
 * Sin esto, una planilla con muchas hojas deja al servidor sin memoria.
 */
export async function sanitizeXlsx(buffer: Buffer): Promise<{ buffer: Buffer; trimmed: boolean }> {
  let zip: JSZip;
  try { zip = await JSZip.loadAsync(buffer); } catch { throw new HttpError(400, 'No pude abrir el Excel. Guardalo como .xlsx y volvé a subirlo.'); }
  let trimmed = false;
  const clampRef = (ref: string, limit: number) => ref.replace(/([A-Z]{1,3})(\d+)/g, (m, col: string, row: string) => (Number(row) > limit ? (trimmed = true, col + limit) : m));
  for (const name of Object.keys(zip.files).filter(n => /^xl\/worksheets\/sheet\d+\.xml$/.test(n))) {
    let xml = await zip.file(name)!.async('string');
    let maxRow = 1, maxCol = 1;
    xml = xml.replace(/<row\b[^>]*?\/>|<row\b[^>]*>[\s\S]*?<\/row>/g, row => {
      const r = Number(/\br="(\d+)"/.exec(row)?.[1] || 0);
      if (r > ROW_LIMIT) { trimmed = true; return ''; }
      maxRow = Math.max(maxRow, r);
      for (const m of row.matchAll(/<c\b[^>]*\br="([A-Z]{1,3})\d+"/g)) maxCol = Math.max(maxCol, colNumber(m[1]));
      return row;
    });
    xml = xml.replace(/<dimension\b[^>]*\/>/, `<dimension ref="A1:${colName(maxCol)}${maxRow}"/>`);
    xml = xml.replace(/<mergeCell\b[^>]*\bref="[^"]*?(\d+)"[^>]*\/>/g, (m, last: string) => (Number(last) > ROW_LIMIT ? (trimmed = true, '') : m));
    xml = xml.replace(/(<dataValidation\b[^>]*\bsqref=")([^"]*)"/g, (_m, start: string, ref: string) => `${start}${clampRef(ref, VALIDATION_LIMIT)}"`);
    xml = xml.replace(/(<conditionalFormatting\b[^>]*\bsqref=")([^"]*)"/g, (_m, start: string, ref: string) => `${start}${clampRef(ref, ROW_LIMIT)}"`);
    zip.file(name, xml);
  }
  return { buffer: await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }), trimmed };
}
const colNumber = (col: string) => [...col].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
const colName = (n: number) => { let s = ''; for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s; return s; };

export async function loadWorkbook(buffer: Buffer) {
  const clean = await sanitizeXlsx(buffer);
  const wb = new ExcelJS.Workbook();
  try { await wb.xlsx.load(clean.buffer as unknown as ArrayBuffer); } catch { throw new HttpError(400, 'No pude abrir el Excel. Guardalo como .xlsx y volvé a subirlo.'); }
  if (!wb.worksheets.length) throw new HttpError(400, 'El Excel no tiene hojas.');
  if (wb.worksheets.length > 400) throw new HttpError(400, 'El Excel tiene más de 400 hojas. Subí solo la planilla de conciliación del banco.');
  return wb;
}

export async function analyzeTemplate(wb: ExcelJS.Workbook, fileName: string, ctx: AIContext): Promise<TemplateStructure> {
  const sheets = wb.worksheets.filter(ws => ws.state === 'visible' || !ws.state).slice(0, 3).map(ws => ({ name: ws.name, grid: sheetGrid(ws) }));
  let structure: TemplateStructure | null = null;
  try {
    structure = await useAI(ctx, 'entender Excel modelo', engine => engine.template({ fileName, sheets }));
  } catch { structure = null; }
  if (!validStructure(structure, wb)) {
    structure = null;
    for (const s of sheets) { structure = analyzeGrid(s.name, s.grid); if (structure) break; }
  }
  if (!validStructure(structure, wb)) throw new HttpError(400, 'No encontré en el Excel una fila de títulos con "Fecha", "Concepto" y columnas de importes. ¿Es la planilla de conciliación del banco?');
  structure.columns = structure.columns
    .filter((c, i, list) => list.findIndex(x => x.col === c.col) === i && c.col !== structure!.dateCol && c.col !== structure!.descCol);
  refineHeader(wb, structure);
  return structure;
}

const isAmountText = (t: string) => /^-?[\d.,]+$/.test(t) || /^\d{4}-\d{2}-\d{2}/.test(t);

/**
 * Títulos en dos filas (por ejemplo "ACREDITACIONES" combinado arriba y "COBRO VTAS" abajo): arma un título único
 * por columna ("ACREDITACIONES · COBRO VTAS") y corre la primera fila de datos debajo de la segunda fila.
 * Los títulos siempre se toman del Excel real, no de lo que devolvió la IA.
 */
export function refineHeader(wb: ExcelJS.Workbook, s: TemplateStructure) {
  const ws = wb.getWorksheet(s.sheet)!;
  const text = (r: number, col: string) => (r >= 1 ? cellText(ws.getCell(col + r).value).replace(/\s+/g, ' ').trim() : '');
  const cols = s.columns.map(c => c.col);
  const titled = (r: number) => cols.filter(c => { const t = text(r, c); return t && !isAmountText(t); }).length >= Math.max(2, Math.ceil(cols.length / 2));
  const differs = (top: number, sub: number) => cols.some(c => text(sub, c) && text(top, c) && text(sub, c) !== text(top, c));
  s.subHeaderRow = null;
  if (titled(s.headerRow - 1) && titled(s.headerRow) && differs(s.headerRow - 1, s.headerRow)) { s.subHeaderRow = s.headerRow; s.headerRow -= 1; }
  else if (titled(s.headerRow + 1) && differs(s.headerRow, s.headerRow + 1)) s.subHeaderRow = s.headerRow + 1;
  const seen = new Set<string>();
  s.columns = s.columns.map(c => {
    const top = text(s.headerRow, c.col), sub = s.subHeaderRow ? text(s.subHeaderRow, c.col) : '';
    let label = !sub || sub === top ? top : !top ? sub : `${top} · ${sub}`;
    label ||= c.label;
    if (seen.has(label)) label = `${label} (${c.col})`;
    seen.add(label);
    return { ...c, label };
  });
  s.firstDataRow = Math.max(s.firstDataRow, (s.subHeaderRow || s.headerRow) + 1);
}

/**
 * Deduce de qué lado está cada columna con los saldos del año anterior: en cada hoja,
 * saldo inicial + entradas − salidas = saldo final. Prueba las combinaciones de las columnas usadas
 * y se queda con los lados en los que coinciden todas las soluciones. Devuelve cuántas columnas corrigió.
 */
export function inferSides(wb: ExcelJS.Workbook, s: TemplateStructure): number {
  if (!s.openingCell || !s.closingCell) return 0;
  const model = wb.getWorksheet(s.sheet)!;
  const labels = s.columns.map(c => cellText(model.getCell(c.col + s.headerRow).value).trim());
  const sheets: { delta: number; sums: number[] }[] = [];
  for (const ws of wb.worksheets) {
    const same = s.columns.filter((c, i) => cellText(ws.getCell(c.col + s.headerRow).value).trim() === labels[i]).length;
    if (same < Math.max(1, s.columns.length * 0.7)) continue;
    const opening = numberIn(ws.getCell(s.openingCell).value), closing = numberIn(ws.getCell(s.closingCell).value);
    if (opening === null || closing === null) continue;
    const sums = s.columns.map(() => 0);
    for (let r = s.firstDataRow; r <= Math.min(ws.rowCount, ROW_LIMIT); r++) {
      s.columns.forEach((c, i) => { sums[i] += numberIn(ws.getCell(c.col + r).value) || 0; });
    }
    if (sums.some(x => Math.abs(x) > 0.001)) sheets.push({ delta: closing - opening, sums });
  }
  const used = s.columns.map((_, i) => i).filter(i => sheets.some(sh => Math.abs(sh.sums[i]) > 0.001));
  if (sheets.length < 2 || !used.length || used.length > 16) return 0;
  const solutions: number[] = [];
  for (let mask = 0; mask < 1 << used.length; mask++) {
    // bit en 1 = la columna suma (entra dinero)
    const fits = sheets.every(sh => Math.abs(used.reduce((t, col, b) => t + (mask >> b & 1 ? 1 : -1) * sh.sums[col], 0) - sh.delta) < 0.02);
    if (fits) solutions.push(mask);
    if (solutions.length > 64) return 0;
  }
  if (!solutions.length) return 0;
  let changed = 0;
  used.forEach((col, b) => {
    const credit = solutions.every(m => m >> b & 1), debit = solutions.every(m => !(m >> b & 1));
    const side = credit ? 'credit' : debit ? 'debit' : null;
    if (side && s.columns[col].side !== side) { s.columns[col].side = side; changed++; }
  });
  return changed;
}
export const numberIn = (v: ExcelJS.CellValue): number | null => {
  if (typeof v === 'number') return v;
  if (v && typeof v === 'object' && 'result' in v && typeof v.result === 'number') return v.result;
  return null;
};

/** Hojas del Excel con el mismo diseño que la hoja modelo (los otros meses y cuentas). */
function sameLayoutSheets(wb: ExcelJS.Workbook, s: TemplateStructure) {
  const model = wb.getWorksheet(s.sheet)!;
  const labels = s.columns.map(c => cellText(model.getCell(c.col + s.headerRow).value).trim());
  return wb.worksheets.filter(ws => s.columns.filter((c, i) => cellText(ws.getCell(c.col + s.headerRow).value).trim() === labels[i]).length >= Math.max(1, s.columns.length * 0.7));
}
const normText = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();

/**
 * Cómo carga el estudio: si en la columna de concepto escribe categorías propias ("Cobros por Ventas",
 * "Gastos Bancarios") y agrupa importes, o si copia el texto del banco. En el primer caso guarda,
 * por columna, las categorías que usó el año pasado.
 */
export function learnLayout(wb: ExcelJS.Workbook, s: TemplateStructure) {
  const texts: string[] = [];
  let amounts = 0, sums = 0;
  const vocab = new Map<string, Map<string, { text: string; count: number; forms: Map<string, number> }>>();
  for (const ws of sameLayoutSheets(wb, s)) {
    for (let r = s.firstDataRow; r <= Math.min(ws.rowCount, ROW_LIMIT); r++) {
      const text = cellText(ws.getCell(s.descCol + r).value).replace(/\s+/g, ' ').trim();
      if (!text) continue;
      texts.push(text);
      for (const c of s.columns) {
        const v = ws.getCell(c.col + r).value;
        const n = numberIn(v);
        if (!n) continue;
        amounts++;
        if (v && typeof v === 'object' && 'formula' in v && /\d\s*\+\s*\d/.test(String(v.formula))) sums++;
        const byCol = vocab.get(c.col) || new Map();
        const k = normText(text);
        const entry = byCol.get(k) || { text, count: 0, forms: new Map<string, number>() };
        entry.count++;
        entry.forms.set(text, (entry.forms.get(text) || 0) + 1);
        byCol.set(k, entry);
        vocab.set(c.col, byCol);
      }
    }
  }
  const distinct = new Set(texts.map(normText)).size;
  const lower = texts.filter(t => /[a-z]/.test(t)).length;
  const bankLike = texts.filter(t => /\d{6,}|\bN\/[DC]\b|SUC\.|CUIT|\bCBU\b/i.test(t)).length;
  const category = texts.length > 0 && bankLike <= texts.length * 0.1
    && ((lower >= texts.length * 0.5 && (distinct <= texts.length * 0.5 || texts.length <= 12)) || sums >= Math.max(2, amounts * 0.05));
  s.conceptMode = category ? 'category' : 'bank';
  for (const c of s.columns) {
    if (!category) { delete c.concepts; continue; }
    const list = [...(vocab.get(c.col)?.values() || [])].map(e => ({ text: [...e.forms].sort((a, b) => b[1] - a[1])[0][0], count: e.count }))
      .sort((a, b) => b.count - a.count).slice(0, 8);
    c.concepts = list;
  }
  return { rows: texts.length, category };
}

export type LearnedEntry = { key: string; text: string; side: Side; label: string; count: number };

/** Lee todas las hojas con el mismo diseño y arma "concepto del banco → columna" con lo que hizo el estudio. */
export function learnFromWorkbook(wb: ExcelJS.Workbook, s: TemplateStructure): LearnedEntry[] {
  if (s.conceptMode === 'category') return []; // las categorías del estudio no son textos del banco
  const learned = new Map<string, LearnedEntry>();
  for (const ws of sameLayoutSheets(wb, s)) {
    for (let r = s.firstDataRow; r <= Math.min(ws.rowCount, ROW_LIMIT); r++) {
      const text = cellText(ws.getCell(s.descCol + r).value).trim();
      if (!text) continue;
      const key = conceptKey(text);
      if (!key) continue;
      for (const c of s.columns) {
        const v = numberIn(ws.getCell(c.col + r).value);
        if (!v) continue;
        const id = `${key}|${c.side}|${c.label}`;
        const entry = learned.get(id) || { key, text, side: c.side, label: c.label, count: 0 };
        entry.count++;
        learned.set(id, entry);
      }
    }
  }
  return [...learned.values()];
}

/** Guarda una copia del modelo sin datos: una sola hoja, sin movimientos ni saldos. */
export async function makeModel(wb: ExcelJS.Workbook, s: TemplateStructure): Promise<Buffer> {
  for (const ws of [...wb.worksheets]) if (ws.name !== s.sheet) wb.removeWorksheet(ws.id);
  const ws = wb.getWorksheet(s.sheet)!;
  // Toda la zona de movimientos queda vacía (importes, sumas a mano, notas y comentarios del mes del modelo).
  // Solo se conservan totales (SUMA/SUBTOTAL) que el estudio haya puesto debajo de los datos.
  for (let r = s.firstDataRow; r <= Math.min(ws.rowCount, ROW_LIMIT); r++) {
    ws.getRow(r).eachCell({ includeEmpty: false }, cell => {
      const v = cell.value;
      const formula = v && typeof v === 'object' && 'formula' in v ? String(v.formula) : '';
      if (!/\b(SUM|SUMA|SUBTOTAL)\s*\(/i.test(formula)) cell.value = null;
      if (cell.note) cell.note = undefined as unknown as string;
    });
  }
  for (const ref of [s.openingCell, s.closingCell, s.periodCell, s.clientCell, s.accountCell]) if (ref) ws.getCell(ref).value = null;
  // Arriba de los títulos: se borran los resultados guardados de las fórmulas (eran del mes del modelo; Excel los
  // recalcula al abrir) y los tildes de revisión ("ok") de ese mes.
  for (let r = 1; r < s.firstDataRow; r++) {
    ws.getRow(r).eachCell({ includeEmpty: false }, cell => {
      const v = cell.value;
      if (v && typeof v === 'object' && ('formula' in v || 'sharedFormula' in v) && 'result' in v) {
        const { result: _old, ...rest } = v as unknown as Record<string, unknown>;
        cell.value = rest as unknown as ExcelJS.CellValue;
      } else if (r < s.headerRow && typeof v === 'string' && /^\s*(ok|✓|✔|listo|revisado)\s*$/i.test(v)) cell.value = null;
    });
  }
  // Nombres definidos que apuntaban a las hojas borradas dejarían un Excel "dañado".
  const names = wb.definedNames as unknown as { model: { name: string; ranges: string[] }[] };
  const sheetOf = (range: string) => range.includes('!') ? range.slice(0, range.lastIndexOf('!')).replace(/^'|'$/g, '').replace(/''/g, "'") : null;
  names.model = names.model.map(n => ({ ...n, ranges: n.ranges.filter(r => sheetOf(r) === null || sheetOf(r) === s.sheet) })).filter(n => n.ranges.length);
  wb.calcProperties.fullCalcOnLoad = true;
  return Buffer.from(await wb.xlsx.writeBuffer());
}

const digits = (s: string) => s.replace(/\D/g, '');
const words = (s: string) => normText(s).split(' ').filter(Boolean);
/**
 * Celdas del encabezado del modelo que tienen el nombre del cliente o el número de cuenta: en la salida se
 * completan con los datos del resumen, con el mismo formato que usa el estudio ("CC - Cta Nro 334100000123456").
 */
export function findIdentityCells(wb: ExcelJS.Workbook, s: TemplateStructure, clientName: string, accounts: string[]) {
  const ws = wb.getWorksheet(s.sheet)!;
  const wanted = new Set(accounts.map(digits).filter(d => d.length >= 5));
  const client = words(clientName);
  let clientCell: string | null = null, accountCell: string | null = null, accountFormat: string | null = null, clientText: string | null = null;
  let looseAccount: { cell: string; format: string } | null = null;
  for (let r = 1; r < s.headerRow; r++) {
    ws.getRow(r).eachCell({ includeEmpty: false }, cell => {
      if (cell.isMerged && cell.master !== cell) return;
      const raw = cellText(cell.value).replace(/\s+/g, ' ').trim();
      if (!raw || cell.formula) return;
      const run = [...raw.matchAll(/\d[\d\-\/. ]*\d/g)].map(m => m[0].trim()).find(m => digits(m).length >= 8);
      if (run && !accountCell) {
        const format = raw.replace(run, /^\d+$/.test(run) ? '{n}' : '{cta}');
        if (wanted.has(digits(run))) { accountCell = cell.address; accountFormat = format; return; }
        if (!looseAccount && /\b(CTA|CUENTA|NRO|N°|CBU|C\.?C\.?|C\.?A\.?)\b/i.test(raw)) looseAccount = { cell: cell.address, format };
      }
      const w = words(raw);
      // "FICTICIA" para "FICTICIA DEMO SRL": todas las palabras de la celda están en el nombre del cliente, en orden.
      if (!clientCell && w.length && raw.length >= 3 && client.length && w.every((x, i) => client[i] === x)) {
        clientCell = cell.address;
        clientText = w.length === client.length ? null : raw;
      }
    });
  }
  if (!accountCell && looseAccount) { accountCell = (looseAccount as { cell: string }).cell; accountFormat = (looseAccount as { format: string }).format; }
  return { clientCell, accountCell, accountFormat, clientText };
}

/**
 * Cómo nombra el estudio las hojas: "06", "06 45-6" (mes y final de la cuenta), "JUNIO 2025"…
 * Devuelve un patrón si la mayoría de las hojas lo siguen.
 */
export function sheetNamePattern(wb: ExcelJS.Workbook, accounts: string[]): string | null {
  const names = wb.worksheets.map(ws => ws.name.trim());
  const MONTHS = ['ENERO', 'FEBRERO', 'MARZO', 'ABRIL', 'MAYO', 'JUNIO', 'JULIO', 'AGOSTO', 'SEPTIEMBRE', 'OCTUBRE', 'NOVIEMBRE', 'DICIEMBRE'];
  const patterns = names.map(name => {
    let m = /^(0[1-9]|1[0-2])$/.exec(name);
    if (m) return '{MM}';
    m = /^(0[1-9]|1[0-2])[\s._-]+(.+)$/.exec(name);
    if (m) {
      const tail = m[2];
      if (accounts.some(a => a.endsWith(tail))) return `{MM} {CTA:${tail.length}}`;
      if (/^\d+$/.test(tail) && accounts.some(a => digits(a).endsWith(tail))) return `{MM} {N:${tail.length}}`;
      if (/^(19|20)\d{2}$/.test(tail)) return '{MM} {YYYY}';
    }
    const up = normText(name);
    const month = MONTHS.find(x => up.startsWith(x));
    if (month) {
      const token = name === name.toUpperCase() ? '{MES}' : name[0] === name[0].toUpperCase() ? '{Mes}' : '{mes}';
      return /\b(19|20)\d{2}\b/.test(up) ? `${token} {YYYY}` : token;
    }
    return null;
  });
  const counts = new Map<string, number>();
  for (const p of patterns) if (p) counts.set(p, (counts.get(p) || 0) + 1);
  const best = [...counts].sort((a, b) => b[1] - a[1])[0];
  return best && best[1] >= Math.max(2, names.length * 0.6) ? best[0] : null;
}

/** Números de cuenta (solo dígitos) que aparecen en el encabezado de cualquier hoja del Excel. */
export function accountsInWorkbook(wb: ExcelJS.Workbook, candidates: string[]): Set<string> {
  const wanted = new Map(candidates.map(c => [digits(c), c]));
  const found = new Set<string>();
  for (const ws of wb.worksheets.slice(0, 60)) {
    for (let r = 1; r <= Math.min(30, ws.rowCount); r++) {
      ws.getRow(r).eachCell({ includeEmpty: false }, cell => {
        const hit = wanted.get(digits(cellText(cell.value)));
        if (hit) found.add(hit);
      });
    }
  }
  return found;
}

/** Texto de los encabezados (para pistas como "USD" o "Dólares"). */
export function headerWords(wb: ExcelJS.Workbook): string {
  const out: string[] = [];
  for (const ws of wb.worksheets.slice(0, 4)) {
    out.push(ws.name);
    for (let r = 1; r <= Math.min(30, ws.rowCount); r++) ws.getRow(r).eachCell({ includeEmpty: false }, c => { out.push(cellText(c.value)); });
  }
  return out.join(' ').toUpperCase();
}
