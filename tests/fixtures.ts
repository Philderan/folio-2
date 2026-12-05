// Documentos ficticios para pruebas y demo. Ningún dato real.
import ExcelJS from 'exceljs';

type Item = [number, string];
type L = { y: number; items: Item[] };

/** Escribe un PDF de texto mínimo (Helvetica) con renglones posicionados. */
export function pdf(pages: L[][]): Buffer {
  const objects: string[] = ['', ''];
  const kids: number[] = [];
  const escape = (s: string) => s.replace(/[^\x20-\x7e]/g, '').replace(/[\\()]/g, '\\$&');
  for (const lines of pages) {
    const pageId = objects.length + 1, fontId = pageId + 1, streamId = pageId + 2;
    kids.push(pageId);
    const stream = lines.flatMap(l => l.items.map(([x, text]) => `BT /F1 7 Tf 1 0 0 1 ${x} ${l.y} Tm (${escape(text)}) Tj ET`)).join('\n');
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 620 840] /Resources << /Font << /F1 ${fontId} 0 R >> >> /Contents ${streamId} 0 R >>`,
      '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>', `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`);
  }
  objects[0] = '<< /Type /Catalog /Pages 2 0 R >>';
  objects[1] = `<< /Type /Pages /Kids [${kids.map(n => n + ' 0 R').join(' ')}] /Count ${kids.length} >>`;
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  for (const [i, o] of objects.entries()) { offsets.push(Buffer.byteLength(out)); out += `${i + 1} 0 obj\n${o}\nendobj\n`; }
  const start = Buffer.byteLength(out);
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n` + offsets.map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('')
    + `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF`;
  return Buffer.from(out);
}

const money = (n: number) => {
  const [int, dec] = Math.abs(n).toFixed(2).split('.');
  return int.replace(/\B(?=(\d{3})+(?!\d))/g, '.') + ',' + dec + (n < 0 ? '-' : '');
};
const pad = (n: number) => String(n).padStart(2, '0');
const lastDay = (y: number, m: number) => new Date(y, m, 0).getDate();
const MONTHS = ['ENERO', 'FEBRERO', 'MARZO', 'ABRIL', 'MAYO', 'JUNIO', 'JULIO', 'AGOSTO', 'SEPTIEMBRE', 'OCTUBRE', 'NOVIEMBRE', 'DICIEMBRE'];

export const ACME = { name: 'ACME DISTRIBUCIONES S.A.', cuit: '30-71234567-9', account: '3-123456/7' };
export const RIVERA = { name: 'RIVERA Y ASOCIADOS S.R.L.', cuit: '30-70555444-2', account: '999888/1' };

export type Mov = { day: number; text: string; debit?: number; credit?: number };

/** Movimientos típicos de un mes. "variant" agrega conceptos que no estaban el año anterior. */
export function pampaMovements(month: number, variant = false): Mov[] {
  const k = month * 1000;
  const movs: Mov[] = [
    { day: 1, text: 'TRANSF RECIBIDA DE LOPEZ HNOS SRL 30708889991 REF 000' + (12345 + month), credit: 150000 + k },
    { day: 2, text: 'IMPUESTO LEY 25413 S/CREDITOS', debit: 900 + month },
    { day: 3, text: 'TRANSF ENVIADA A PROVEEDORA NORTE SA 30699998881', debit: 80000 + k },
    { day: 3, text: 'IMPUESTO LEY 25413 S/DEBITOS', debit: 480 + month },
    { day: 5, text: 'PAGO HABERES', debit: 210000 },
    { day: 8, text: 'DEPOSITO EN EFECTIVO', credit: 50000 },
    { day: 10, text: 'PAGO VEP AFIP 1234567890123', debit: 95000 + k },
    { day: 12, text: 'TRANSF RECIBIDA DE GOMEZ Y CIA 30715553331', credit: 230000 },
    { day: 15, text: 'COMISION MANTENIMIENTO CTA CTE', debit: 12000 },
    { day: 15, text: 'IVA TASA GENERAL', debit: 2520 },
    { day: 15, text: 'PERCEPCION IVA RG 2408', debit: 360 },
    { day: 18, text: 'SIRCREB REGIMEN RECAUDACION', debit: 4100 + month },
    { day: 20, text: 'EXTRACCION CAJERO AUTOMATICO', debit: 30000 },
  ];
  if (variant) {
    movs.push(
      { day: 21, text: 'LIQUIDACION POSNET VISA LOTE 4471', credit: 87000 + k },
      { day: 24, text: 'TRANSF RECIBIDA DE RIVERA SOFTWARE SAS 30722221110', credit: 64000 },
      { day: 26, text: 'DEB AUTOMATICO SEGURO INTEGRAL', debit: 18500 },
    );
  }
  return movs.sort((a, b) => a.day - b.day);
}

/** Banco Pampa: estilo "Macro" (fecha dd/mm/aa, columnas Débitos/Créditos/Saldo). */
export function pampaPdf(year: number, month: number, opening: number, movs: Mov[], client = ACME): { buffer: Buffer; closing: number } {
  let y = 800;
  const lines: L[] = [];
  const line = (items: Item[]) => { lines.push({ y: (y -= 14), items }); };
  const end = lastDay(year, month);
  line([[40, 'Banco Pampa S.A.'], [300, 'CUIT 30-50001234-5']]);
  line([[40, 'Resumen de Cuenta'], [300, `Periodo del Extracto: 01/${pad(month)}/${year} al ${end}/${pad(month)}/${year}`]]);
  line([[40, 'Sr(es):']]);
  line([[40, client.name]]);
  line([[40, `CUIT: ${client.cuit}`]]);
  line([[40, `CUENTA CORRIENTE ESPECIAL EN PESOS NRO.: ${client.account}`]]);
  line([[40, 'Clave Bancaria Uniforme: 3110030211000012345678']]);
  line([[40, 'FECHA'], [110, 'DESCRIPCION'], [380, 'DEBITOS'], [450, 'CREDITOS'], [530, 'SALDO']]);
  const prevEnd = month === 1 ? `31/12/${year - 1}` : `${lastDay(year, month - 1)}/${pad(month - 1)}/${year}`;
  line([[110, `SALDO ULTIMO EXTRACTO AL ${prevEnd}`], [530, money(opening)]]);
  let balance = opening;
  const pages: L[][] = [];
  for (const [i, m] of movs.entries()) {
    balance += (m.credit || 0) - (m.debit || 0);
    const amount: Item = m.debit ? [380, money(m.debit)] : [450, money(m.credit!)];
    line([[40, `${pad(m.day)}/${pad(month)}/${String(year).slice(2)}`], [110, m.text], amount, [530, money(balance)]]);
    if (i === 8) { pages.push(lines.splice(0)); y = 800; line([[40, 'FECHA'], [110, 'DESCRIPCION'], [380, 'DEBITOS'], [450, 'CREDITOS'], [530, 'SALDO']]); }
  }
  line([[110, `SALDO FINAL AL DIA ${end}/${pad(month)}/${year}`], [530, money(balance)]]);
  pages.push(lines);
  return { buffer: pdf(pages), closing: Math.round(balance * 100) / 100 };
}

/** Banco Litoral: otro formato (fecha dd/mm/aaaa, titular en el mismo renglón, descripciones en dos renglones). */
export function litoralPdf(year: number, month: number, opening: number, movs: Mov[], client = RIVERA): { buffer: Buffer; closing: number } {
  let y = 790;
  const lines: L[] = [];
  const line = (items: Item[], step = 16) => { lines.push({ y: (y -= step), items }); };
  const end = lastDay(year, month);
  line([[60, 'BANCO DEL LITORAL']]);
  line([[60, `Titular: ${client.name}`], [380, `C.U.I.T. ${client.cuit}`]]);
  line([[60, 'Resumen de Cuentas'], [380, `Fecha : 01/${pad(month)}/${year} al ${end}/${pad(month)}/${year}`]]);
  line([[60, 'Cuenta Corriente Pesos Nro.'], [180, client.account]]);
  line([[50, 'Fecha'], [150, 'Concepto'], [330, 'Debito'], [410, 'Credito'], [500, 'Saldo']]);
  line([[150, 'SALDO ANTERIOR'], [500, money(opening)]]);
  let balance = opening;
  for (const m of movs) {
    balance += (m.credit || 0) - (m.debit || 0);
    const amount: Item = m.debit ? [330, money(m.debit)] : [410, money(m.credit!)];
    const [first, ...rest] = m.text.length > 30 ? [m.text.slice(0, m.text.lastIndexOf(' ', 30)), m.text.slice(m.text.lastIndexOf(' ', 30) + 1)] : [m.text];
    line([[50, `${pad(m.day)}/${pad(month)}/${year}`], [150, first], amount, [500, money(balance)]]);
    if (rest.length) line([[150, rest.join(' ')]], 10);
  }
  line([[150, `Saldo al ${end}/${pad(month)}/${year}`], [500, money(balance)]]);
  return { buffer: pdf([lines]), closing: Math.round(balance * 100) / 100 };
}

export const COLUMNS: [string, string][] = [
  ['A', 'Gastos Bancarios'], ['B', 'IVA'], ['C', 'IVA 10,5%'], ['D', 'Percepción IVA'], ['E', 'Ley 25413 Débitos'],
  ['F', 'Ley 25413 Créditos'], ['G', 'SIRCREB'], ['H', 'Cobros'], ['I', 'Depósitos'], ['J', 'Transf. propias recibidas'],
  ['K', 'Pagos'], ['L', 'Retiros'], ['M', 'Otros pagos'],
];

/** Cómo clasificaba el estudio cada concepto el año pasado (para armar el Excel viejo). */
export const LAST_YEAR_RULES: Record<string, string> = {
  'TRANSF RECIBIDA DE LOPEZ': 'H', 'IMPUESTO LEY 25413 S/CREDITOS': 'F', 'TRANSF ENVIADA A PROVEEDORA': 'K', 'IMPUESTO LEY 25413 S/DEBITOS': 'E',
  'PAGO HABERES': 'M', 'DEPOSITO EN EFECTIVO': 'I', 'PAGO VEP AFIP': 'M', 'TRANSF RECIBIDA DE GOMEZ': 'H', 'COMISION MANTENIMIENTO': 'A',
  'IVA TASA GENERAL': 'B', 'PERCEPCION IVA': 'D', 'SIRCREB': 'G', 'EXTRACCION CAJERO': 'L',
};

/** Excel del año anterior, con el diseño del estudio (A:O, títulos en fila 24, datos desde la 26). */
export async function lastYearWorkbook(year: number, client = ACME, bank = 'Banco Pampa', movements = pampaMovements): Promise<Buffer> {
  const book = new ExcelJS.Workbook();
  let opening = 1_000_000;
  for (let month = 1; month <= 12; month++) {
    const sh = book.addWorksheet(MONTHS[month - 1].slice(0, 1) + MONTHS[month - 1].slice(1).toLowerCase());
    sh.getCell('A1').value = bank; sh.getCell('A1').font = { bold: true, size: 14, color: { argb: 'FF1F4E3D' } };
    sh.getCell('C1').value = client.name; sh.getCell('G1').value = `${MONTHS[month - 1]} ${year}`;
    sh.getCell('A2').value = 'Cuenta corriente'; sh.getCell('C2').value = client.account;
    sh.getCell('J21').value = 'SALDO INICIAL'; sh.getCell('J22').value = 'SALDO FINAL';
    sh.getCell('A23').value = 'DETALLE DE MOVIMIENTOS'; sh.getCell('A23').font = { bold: true };
    for (const [col, label] of COLUMNS) {
      const c = sh.getCell(col + '24'); c.value = label;
      c.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF2E6B4F' } };
      c.alignment = { horizontal: 'center', wrapText: true };
      sh.getCell(col + '25').value = { formula: `SUM(${col}26:${col}400)`, result: 0 };
      sh.getCell(col + '25').numFmt = '#,##0.00';
      sh.getColumn(col).width = 14;
    }
    for (const [col, label] of [['N', 'Concepto'], ['O', 'Fecha']]) {
      const c = sh.getCell(col + '24'); c.value = label; c.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF2E6B4F' } };
    }
    sh.getColumn('N').width = 42; sh.getColumn('O').width = 12;
    sh.getRow(24).height = 30;
    sh.views = [{ state: 'frozen', ySplit: 24 }];
    const movs = movements(month);
    let row = 26, balance = opening;
    for (const m of movs) {
      const rule = Object.entries(LAST_YEAR_RULES).find(([k]) => m.text.startsWith(k));
      const col = rule ? rule[1] : (m.credit ? 'H' : 'M');
      sh.getCell(col + row).value = m.debit || m.credit!;
      sh.getCell('N' + row).value = m.text;
      sh.getCell('O' + row).value = new Date(Date.UTC(year, month - 1, m.day));
      for (const [c] of COLUMNS) sh.getCell(c + row).numFmt = '#,##0.00';
      sh.getCell('O' + row).numFmt = 'dd/mm/yyyy';
      sh.getCell('N' + row).border = { bottom: { style: 'hair', color: { argb: 'FFB7C9BD' } } };
      balance += (m.credit || 0) - (m.debit || 0);
      row++;
    }
    sh.getCell('L21').value = opening; sh.getCell('L22').value = Math.round(balance * 100) / 100;
    sh.getCell('L21').numFmt = sh.getCell('L22').numFmt = '#,##0.00';
    opening = balance;
  }
  return Buffer.from(await book.xlsx.writeBuffer());
}
