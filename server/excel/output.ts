// Genera el Excel final copiando el diseño del modelo: una hoja por cuenta y mes.
import ExcelJS from 'exceljs';
import type { TemplateStructure } from '../../shared/types.js';
import { destConcept, destLabel } from '../../shared/dest.js';

/** column: destino ("columna" o "columna » concepto"). */
export type OutputRow = { date: string; description: string; amount: number; column: string | null; pending: boolean; note?: string };
/** missing: aviso si el mes no está completo (resúmenes que cierran a mitad de mes). */
export type OutputSheet = { name: string; period: string; account: string; opening: number | null; closing: number | null; rows: OutputRow[]; missing?: string };

const MONTHS = ['ENERO', 'FEBRERO', 'MARZO', 'ABRIL', 'MAYO', 'JUNIO', 'JULIO', 'AGOSTO', 'SEPTIEMBRE', 'OCTUBRE', 'NOVIEMBRE', 'DICIEMBRE'];
export const monthLabel = (period: string) => `${MONTHS[Number(period.slice(5, 7)) - 1]} ${period.slice(0, 4)}`;
export const safeSheetName = (name: string) => name.replace(/[\\/*?:\[\]]/g, '-').slice(0, 31);

/** Nombre de hoja con el patrón del estudio ({MM}, {YYYY}, {MES}, {CTA:n}, {N:n}). */
export function sheetNameFor(pattern: string, period: string, account: string): string {
  return pattern
    .replace('{MM}', period.slice(5, 7))
    .replace('{YYYY}', period.slice(0, 4))
    .replace('{MES}', MONTHS[Number(period.slice(5, 7)) - 1])
    .replace('{Mes}', MONTHS[Number(period.slice(5, 7)) - 1][0] + MONTHS[Number(period.slice(5, 7)) - 1].slice(1).toLowerCase())
    .replace('{mes}', MONTHS[Number(period.slice(5, 7)) - 1].toLowerCase())
    .replace(/\{CTA:(\d+)\}/, (_m, n: string) => account.slice(-Number(n)))
    .replace(/\{N:(\d+)\}/, (_m, n: string) => account.replace(/\D/g, '').slice(-Number(n)));
}

const RED = 'FFC00000';
const money = (n: number) => n.toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const round = (n: number) => Math.round(n * 100) / 100;

/** Una fila de la planilla: fecha, concepto y uno o más importes por columna. */
type SheetRow = { date: string; text: string; cells: Map<string, number[]>; pending: boolean; note?: string; lines: string[] };

/**
 * Planillas por categoría: una fila por día y concepto, con los importes de cada columna sumados
 * (como "=600000+2131000"). Nunca se compensan entradas con salidas: cada importe va a su columna.
 * Los movimientos sin confirmar quedan solos, en rojo y con el texto del banco.
 */
function arrange(s: TemplateStructure, rows: OutputRow[]): SheetRow[] {
  const byLabel = new Map(s.columns.map(c => [c.label, c]));
  const out: SheetRow[] = [];
  const groups = new Map<string, SheetRow>();
  for (const row of rows) {
    const label = row.column ? destLabel(row.column) : null;
    const column = label ? byLabel.get(label) : undefined;
    const add = (target: SheetRow) => {
      if (column) target.cells.set(column.col, [...(target.cells.get(column.col) || []), row.amount]);
      target.lines.push(`${row.description}: $ ${money(row.amount)}`);
    };
    if (s.conceptMode !== 'category' || row.pending || !column) {
      const target: SheetRow = { date: row.date, text: row.description, cells: new Map(), pending: row.pending, note: row.note, lines: [] };
      add(target);
      out.push(target);
      continue;
    }
    const concept = destConcept(row.column!) || column.concepts?.[0]?.text || row.description;
    const key = `${row.date}|${column.side}|${concept.toUpperCase()}`;
    let target = groups.get(key);
    if (!target) {
      target = { date: row.date, text: concept, cells: new Map(), pending: false, lines: [] };
      groups.set(key, target);
      out.push(target);
    }
    add(target);
  }
  // El orden del resumen se respeta dentro de cada día.
  return out.map((r, i) => ({ r, i })).sort((a, b) => a.r.date.localeCompare(b.r.date) || a.i - b.i).map(x => x.r);
}

export async function buildWorkbook(model: Buffer, s: TemplateStructure, sheets: OutputSheet[], clientName: string): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(model as unknown as ArrayBuffer);
  const source = wb.getWorksheet(s.sheet) || wb.worksheets[0];
  const styleRow = s.firstDataRow;
  const allCols = [s.dateCol, s.descCol, ...s.columns.map(c => c.col)];
  const baseStyles = new Map(allCols.map(c => [c, structuredClone(source.getCell(c + styleRow).style || {})]));
  const used = new Set<string>();

  for (const spec of sheets) {
    let name = safeSheetName(spec.name);
    for (let n = 2; used.has(name.toLowerCase()); n++) name = safeSheetName(`${spec.name} (${n})`);
    used.add(name.toLowerCase());
    const ws = wb.addWorksheet(name);
    // Copia completa de la hoja modelo: estilos, anchos, combinaciones, fórmulas de totales, vistas e impresión.
    const model = structuredClone(source.model);
    // ExcelJS devuelve las combinaciones como "merges" pero al asignar las lee de "mergeCells".
    ws.model = { ...model, mergeCells: (model as unknown as { merges: string[] }).merges, name: ws.name, id: ws.id } as typeof ws.model;
    if (s.periodCell) ws.getCell(s.periodCell).value = monthLabel(spec.period);
    if (spec.missing) ws.getCell(s.periodCell || `${s.dateCol}${s.headerRow}`).note = spec.missing;
    if (s.clientCell) ws.getCell(s.clientCell).value = s.clientText && clientName.toUpperCase().startsWith(s.clientText.toUpperCase()) ? s.clientText : clientName;
    if (s.accountCell) {
      const format = s.accountFormat || '{cta}';
      ws.getCell(s.accountCell).value = format.replace('{n}', spec.account.replace(/\D/g, '')).replace('{cta}', spec.account);
    }
    if (s.openingCell && spec.opening !== null) ws.getCell(s.openingCell).value = spec.opening;
    if (s.closingCell && spec.closing !== null) ws.getCell(s.closingCell).value = spec.closing;
    let r = styleRow;
    for (const row of arrange(s, spec.rows)) {
      for (const c of allCols) ws.getCell(c + r).style = structuredClone(baseStyles.get(c)!);
      const date = ws.getCell(s.dateCol + r);
      date.value = new Date(row.date + 'T00:00:00Z');
      if (!date.numFmt) date.numFmt = 'dd/mm/yyyy';
      const desc = ws.getCell(s.descCol + r);
      desc.value = row.text;
      for (const [col, amounts] of row.cells) {
        const cell = ws.getCell(col + r);
        const total = round(amounts.reduce((t, a) => t + a, 0));
        cell.value = amounts.length === 1 ? amounts[0] : { formula: amounts.map(a => String(round(a))).join('+'), result: total };
        if (!cell.numFmt) cell.numFmt = '#,##0.00';
      }
      if (row.pending) {
        for (const c of allCols) { const cell = ws.getCell(c + r); cell.font = { ...(cell.font || {}), color: { argb: RED } }; }
        desc.note = row.note || 'Concepto sin confirmar en Folio. Revisá la columna.';
      } else if (s.conceptMode === 'category' && row.lines.length) {
        desc.note = `Según el resumen:\n${row.lines.slice(0, 40).join('\n')}${row.lines.length > 40 ? `\n… y ${row.lines.length - 40} más` : ''}`;
      }
      r++;
    }
  }
  wb.removeWorksheet(source.id);
  wb.calcProperties.fullCalcOnLoad = true;
  return Buffer.from(await wb.xlsx.writeBuffer());
}
