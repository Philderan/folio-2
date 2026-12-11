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
  // Los títulos siempre se toman del Excel real, no de lo que devolvió la IA.
  const ws = wb.getWorksheet(structure.sheet)!;
  structure.columns = structure.columns
    .map(c => ({ ...c, label: cellText(ws.getCell(c.col + structure!.headerRow).value).trim() || c.label }))
    .filter((c, i, list) => list.findIndex(x => x.col === c.col) === i && c.col !== structure!.dateCol && c.col !== structure!.descCol);
  return structure;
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
      s.columns.forEach((c, i) => { const v = ws.getCell(c.col + r).value; if (typeof v === 'number') sums[i] += v; });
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
const numberIn = (v: ExcelJS.CellValue): number | null => {
  if (typeof v === 'number') return v;
  if (v && typeof v === 'object' && 'result' in v && typeof v.result === 'number') return v.result;
  return null;
};

export type LearnedEntry = { key: string; text: string; side: Side; label: string; count: number };

/** Lee todas las hojas con el mismo diseño y arma "concepto → columna" con lo que hizo el estudio. */
export function learnFromWorkbook(wb: ExcelJS.Workbook, s: TemplateStructure): LearnedEntry[] {
  const model = wb.getWorksheet(s.sheet)!;
  const labels = s.columns.map(c => cellText(model.getCell(c.col + s.headerRow).value).trim());
  const learned = new Map<string, LearnedEntry>();
  for (const ws of wb.worksheets) {
    const same = s.columns.filter((c, i) => cellText(ws.getCell(c.col + s.headerRow).value).trim() === labels[i]).length;
    if (same < Math.max(1, s.columns.length * 0.7)) continue;
    for (let r = s.firstDataRow; r <= Math.min(ws.rowCount, ROW_LIMIT); r++) {
      const text = cellText(ws.getCell(s.descCol + r).value).trim();
      if (!text) continue;
      const key = conceptKey(text);
      if (!key) continue;
      for (const c of s.columns) {
        const v = ws.getCell(c.col + r).value;
        if (typeof v !== 'number' || v === 0) continue;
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
  const cols = [s.dateCol, s.descCol, ...s.columns.map(c => c.col)];
  for (let r = s.firstDataRow; r <= Math.min(ws.rowCount, ROW_LIMIT); r++) for (const c of cols) {
    const cell = ws.getCell(c + r);
    if (cell.value !== null && !(typeof cell.value === 'object' && cell.value && 'formula' in cell.value)) cell.value = null;
    if (cell.note) cell.note = undefined as unknown as string;
  }
  for (const ref of [s.openingCell, s.closingCell, s.periodCell, s.clientCell, s.accountCell]) if (ref) ws.getCell(ref).value = null;
  // Nombres definidos que apuntaban a las hojas borradas dejarían un Excel "dañado".
  const names = wb.definedNames as unknown as { model: { name: string; ranges: string[] }[] };
  const sheetOf = (range: string) => range.includes('!') ? range.slice(0, range.lastIndexOf('!')).replace(/^'|'$/g, '').replace(/''/g, "'") : null;
  names.model = names.model.map(n => ({ ...n, ranges: n.ranges.filter(r => sheetOf(r) === null || sheetOf(r) === s.sheet) })).filter(n => n.ranges.length);
  wb.calcProperties.fullCalcOnLoad = true;
  return Buffer.from(await wb.xlsx.writeBuffer());
}

const digits = (s: string) => s.replace(/\D/g, '');
/**
 * Celdas del encabezado del modelo que tienen el nombre del cliente o el número de cuenta:
 * en la salida se completan con los datos del resumen.
 */
export function findIdentityCells(wb: ExcelJS.Workbook, s: TemplateStructure, clientName: string, accounts: string[]) {
  const ws = wb.getWorksheet(s.sheet)!;
  const wanted = new Set(accounts.map(digits).filter(d => d.length >= 5));
  const client = clientName.toUpperCase().replace(/\s+/g, ' ').trim();
  let clientCell: string | null = null, accountCell: string | null = null;
  for (let r = 1; r < s.headerRow; r++) {
    ws.getRow(r).eachCell({ includeEmpty: false }, cell => {
      if (cell.isMerged && cell.master !== cell) return;
      const text = cellText(cell.value).toUpperCase().replace(/\s+/g, ' ').trim();
      if (!text || cell.formula) return;
      if (!accountCell && wanted.has(digits(text)) && digits(text).length >= text.replace(/[^A-Z0-9]/g, '').length - 2) accountCell = cell.address;
      else if (!clientCell && client.length > 3 && text === client) clientCell = cell.address;
    });
  }
  return { clientCell, accountCell };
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
