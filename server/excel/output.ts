// Genera el Excel final copiando el diseño del modelo: una hoja por cuenta y mes.
import ExcelJS from 'exceljs';
import type { TemplateStructure } from '../../shared/types.js';

export type OutputRow = { date: string; description: string; amount: number; column: string | null; pending: boolean; note?: string };
export type OutputSheet = { name: string; period: string; account: string; opening: number | null; closing: number | null; rows: OutputRow[] };

const MONTHS = ['ENERO', 'FEBRERO', 'MARZO', 'ABRIL', 'MAYO', 'JUNIO', 'JULIO', 'AGOSTO', 'SEPTIEMBRE', 'OCTUBRE', 'NOVIEMBRE', 'DICIEMBRE'];
export const monthLabel = (period: string) => `${MONTHS[Number(period.slice(5, 7)) - 1]} ${period.slice(0, 4)}`;
export const safeSheetName = (name: string) => name.replace(/[\\/*?:\[\]]/g, '-').slice(0, 31);

const RED = 'FFC00000';

export async function buildWorkbook(model: Buffer, s: TemplateStructure, sheets: OutputSheet[], clientName: string): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(model as unknown as ArrayBuffer);
  const source = wb.getWorksheet(s.sheet) || wb.worksheets[0];
  const byLabel = new Map(s.columns.map(c => [c.label, c.col]));
  const styleRow = s.firstDataRow;
  const allCols = [s.dateCol, s.descCol, ...s.columns.map(c => c.col)];
  const baseStyles = new Map(allCols.map(c => [c, structuredClone(source.getCell(c + styleRow).style || {})]));

  for (const spec of sheets) {
    const ws = wb.addWorksheet(safeSheetName(spec.name));
    // Copia completa de la hoja modelo: estilos, anchos, combinaciones, vistas e impresión.
    const model = structuredClone(source.model);
    ws.model = { ...model, name: ws.name, id: ws.id } as typeof ws.model;
    if (s.periodCell) ws.getCell(s.periodCell).value = monthLabel(spec.period);
    if (s.clientCell) ws.getCell(s.clientCell).value = clientName;
    if (s.accountCell) ws.getCell(s.accountCell).value = spec.account;
    if (s.openingCell && spec.opening !== null) ws.getCell(s.openingCell).value = spec.opening;
    if (s.closingCell && spec.closing !== null) ws.getCell(s.closingCell).value = spec.closing;
    let r = styleRow;
    for (const row of spec.rows) {
      for (const c of allCols) ws.getCell(c + r).style = structuredClone(baseStyles.get(c)!);
      const date = ws.getCell(s.dateCol + r);
      date.value = new Date(row.date + 'T00:00:00Z');
      if (!date.numFmt) date.numFmt = 'dd/mm/yyyy';
      ws.getCell(s.descCol + r).value = row.description;
      const col = row.column ? byLabel.get(row.column) : undefined;
      if (col) {
        const cell = ws.getCell(col + r);
        cell.value = row.amount;
        if (!cell.numFmt) cell.numFmt = '#,##0.00';
      }
      if (row.pending) {
        for (const c of allCols) { const cell = ws.getCell(c + r); cell.font = { ...(cell.font || {}), color: { argb: RED } }; }
        ws.getCell(s.descCol + r).note = row.note || 'Concepto sin confirmar en Folio. Revisá la columna.';
      }
      r++;
    }
  }
  wb.removeWorksheet(source.id);
  wb.calcProperties.fullCalcOnLoad = true;
  return Buffer.from(await wb.xlsx.writeBuffer());
}
