// Datos ficticios con la forma de un estudio que concilia "por categoría": títulos en dos filas, el concepto es una
// categoría propia ("Cobros por Ventas") y los importes del mismo día se suman en una fila. El resumen trae una
// columna REFERENCIA. Ningún dato real.
import ExcelJS from 'exceljs';
import { pdf } from './fixtures.js';

type Item = [number, string];
type L = { y: number; items: Item[] };

export const FICTICIA = { name: 'FICTICIA DEMO SRL', cuit: '30-71999777-1', short: 'FICTICIA' };
export const CUENTA = '3-341-0000012345-6';
const DIGITS = CUENTA.replace(/\D/g, '');
const pad = (n: number) => String(n).padStart(2, '0');
const lastDay = (y: number, m: number) => new Date(y, m, 0).getDate();
const money = (n: number) => {
  const [int, dec] = Math.abs(n).toFixed(2).split('.');
  return (n < 0 ? '-' : '') + int.replace(/\B(?=(\d{3})+(?!\d))/g, '.') + ',' + dec;
};
const MONTHS = ['ENERO', 'FEBRERO', 'MARZO', 'ABRIL', 'MAYO', 'JUNIO', 'JULIO', 'AGOSTO', 'SEPTIEMBRE', 'OCTUBRE', 'NOVIEMBRE', 'DICIEMBRE'];

export type Mov = { day: number; text: string; ref: string; debit?: number; credit?: number };
export const MOVS: Mov[] = [
  { day: 1, text: 'N/D INTER.ADEL.CC C/ACUERD', ref: '0', debit: 100000 },
  { day: 1, text: 'DEBITO FISCAL IVA BASICO', ref: '0', debit: 10500 },        // 10,5 % del interés
  { day: 1, text: 'N/D DBCR 25413 S/DB TASA GRAL', ref: '0', debit: 663 },
  { day: 2, text: 'TRANSF CLIENTE UNO 30711111118 FAC FACTURAS', ref: '83812885', credit: 200000 },
  { day: 2, text: 'TEF DATANET PR CLIENTE DOS SA 30722222229', ref: '3411925', credit: 50000 },
  { day: 2, text: 'N/D DBCR 25413 S/CR TASA GRAL', ref: '0', debit: 1500 },
  { day: 3, text: 'PAGO DE CHEQUE DE CAMARA', ref: '41', debit: 80000 },
  { day: 3, text: 'CHEQUE CANJE INTERNO', ref: '42', debit: 20000 },
  { day: 5, text: 'N/D MANTENIMIENTO MENSUAL PAQUETE', ref: '0', debit: 10000 },
  { day: 5, text: 'DEBITO FISCAL IVA BASICO', ref: '0', debit: 2100 },          // 21 % del mantenimiento
  { day: 5, text: 'RETENCION IVA PERCEPCION', ref: '0', debit: 300 },
  { day: 8, text: `TRANSF FICTICIA DEM ${FICTICIA.cuit.replace(/-/g, '')} VAR VARIOS`, ref: '0', credit: 30000 }, // de otra cuenta propia
  { day: 8, text: `TRF MO CCDO DIST T - ${FICTICIA.cuit.replace(/-/g, '')}`, ref: '0', debit: 15000 },            // "distinto titular"
  { day: 10, text: 'IMP. AFIP', ref: '0', debit: 40000 },
  { day: 12, text: 'TRANSF CLIENTE TRES 20333333334 VAR VARIOS', ref: '0', credit: 70000 },
];
export const OPENING = 500000;
export const CLOSING = MOVS.reduce((b, m) => b + (m.credit || 0) - (m.debit || 0), OPENING);

/** Resumen con FECHA, DESCRIPCION, REFERENCIA, DEBITOS, CREDITOS y SALDO; el banco figura al pie. */
export function categoriaPdf(year: number, month: number): Buffer {
  let y = 810;
  const lines: L[] = [];
  const line = (items: Item[], step = 12) => { lines.push({ y: (y -= step), items }); };
  const end = lastDay(year, month);
  line([[26, 'Resumen General'], [330, `Periodo del Extracto: 01/${pad(month)}/${year} al ${end}/${pad(month)}/${year}`]]);
  line([[72, 'Sr(es):'], [330, 'CIUDAD FICTICIA (1234)']]);
  line([[72, FICTICIA.name], [330, `C.U.I.T ${FICTICIA.cuit.replace(/-/g, '')}`]]);
  line([[29, `CUENTA CORRIENTE BANCARIA NRO.: ${CUENTA}`]], 18);
  line([[29, 'DETALLE DE MOVIMIENTO']]);
  line([[37, 'FECHA'], [138, 'DESCRIPCION'], [264, 'REFERENCIA'], [340, 'DEBITOS'], [419, 'CREDITOS'], [516, 'SALDO']]);
  let balance = OPENING;
  line([[96, 'SALDO ULTIMO EXTRACTO'], [516, money(balance)]]);
  for (const m of MOVS) {
    balance += (m.credit || 0) - (m.debit || 0);
    line([[33, `${pad(m.day)}/${pad(month)}/${String(year).slice(2)}`], [71, m.text], [264, m.ref], m.debit ? [340, money(m.debit)] : [419, money(m.credit!)], [516, money(balance)]]);
  }
  line([[96, `SALDO FINAL AL DIA ${end}/${pad(month)}/${year}`], [516, money(balance)]]);
  lines.push({ y: 30, items: [[26, 'Banco Macro S.A. - C.U.I.T. 30-50001008-4']] });
  return pdf([lines]);
}

// Títulos: fila 24 (grupos combinados) y fila 25 (columnas).
const TOP: [string, string][] = [['A', 'GASTOS BANC'], ['B', 'IVA GRAL'], ['C', 'IVA REDUC'], ['D', 'Percepción IVA'], ['E', 'Ley 25413'], ['F', 'Ley 25413'], ['G', 'SIRCREB'],
  ['H', 'ACREDITACIONES'], ['I', 'ACREDITACIONES'], ['J', 'ACREDITACIONES'], ['K', 'DEBITACIONES'], ['L', 'DEBITACIONES'], ['M', 'DEBITACIONES']];
const SUB: Record<string, string> = { E: 'IMP s/DEB', F: 'IMP s/CRED', H: 'COBRO VTAS', I: 'DEP. EFVO', J: 'OTROS', K: 'PAGOS', L: 'RETIROS', M: 'OTROS' };

/** Cómo cargó el estudio cada mes del año pasado: categoría y, por columna, los importes del día. */
const LAST_YEAR: { day: number; concept: string; cells: Record<string, number[]> }[] = [
  { day: 2, concept: 'Cobros por Ventas', cells: { H: [120000, 35000] } },
  { day: 2, concept: 'Gastos Bancarios', cells: { A: [9000], B: [1890], D: [270] } },
  { day: 2, concept: 'Ley 25413', cells: { E: [540], F: [930] } },
  { day: 4, concept: 'Pagos a Proveedores', cells: { K: [60000, 15000] } },
  { day: 6, concept: 'Transf. Mismo Tit. - BANCO OTRO', cells: { J: [25000] } },
  { day: 9, concept: 'Pago AFIP', cells: { M: [38000] } },
  { day: 11, concept: 'Retiro efectivo', cells: { L: [5000] } },
  { day: 15, concept: 'Cobros por Ventas', cells: { H: [64000] } },
];

export async function categoriaWorkbook(year: number): Promise<Buffer> {
  const book = new ExcelJS.Workbook();
  let balance = 300000;
  for (let month = 1; month <= 12; month++) {
    const sh = book.addWorksheet(`${pad(month)} ${CUENTA.slice(-4)}`);
    sh.mergeCells('A1:B1'); sh.getCell('A1').value = 'MACRO';
    sh.mergeCells('C1:F1'); sh.getCell('C1').value = FICTICIA.short;
    sh.mergeCells('G1:H1'); sh.getCell('G1').value = `${MONTHS[month - 1]} ${year}`;
    sh.mergeCells('C3:F3'); sh.getCell('C3').value = `CC - Cta Nro ${DIGITS}`;
    sh.getCell('A5').value = { formula: 'A24', result: 'GASTOS BANC' };
    sh.getCell('B5').value = { formula: 'SUM(A26:A120)', result: 12345 };
    sh.getCell('H7').value = 'ok';
    sh.getCell('J21').value = 'SALDO INICIAL'; sh.getCell('J22').value = 'SALDO FINAL';
    for (const [col, top] of TOP) {
      const c = sh.getCell(col + '24'); c.value = top; c.font = { bold: true }; c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD9EAD3' } };
      sh.getCell(col + '25').value = SUB[col] || top;
    }
    for (const r of ['A', 'B', 'C', 'D', 'G', 'N', 'O']) sh.mergeCells(`${r}24:${r}25`);
    sh.mergeCells('E24:F24'); sh.mergeCells('H24:J24'); sh.mergeCells('K24:M24');
    sh.getCell('N24').value = 'Concepto'; sh.getCell('O24').value = 'Fecha';
    sh.getCell('L21').value = balance;
    let r = 26;
    for (const row of LAST_YEAR) {
      for (const [col, amounts] of Object.entries(row.cells)) {
        const total = amounts.reduce((a, b) => a + b, 0);
        sh.getCell(col + r).value = amounts.length > 1 ? { formula: amounts.join('+'), result: total } : total;
        balance += (['H', 'I', 'J'].includes(col) ? 1 : -1) * total;
      }
      sh.getCell('N' + r).value = row.concept;
      sh.getCell('O' + r).value = new Date(Date.UTC(year, month - 1, row.day));
      if (row.concept.startsWith('Transf')) sh.getCell('P' + r).value = 'ya registrado';
      r++;
    }
    sh.getCell('Q27').value = { formula: 'H26+M30', result: 0 };
    sh.getCell('L22').value = balance;
    sh.getColumn('O').numFmt = 'dd/mm/yyyy';
  }
  return Buffer.from(await book.xlsx.writeBuffer());
}

/** Resumen con período a mitad de mes (por ejemplo, cierre el 28): movimientos como [dd/mm/aa, texto, importe con signo]. */
export function cortePdf(from: string, to: string, opening: number, movs: [string, string, number][]) {
  let y = 810;
  const lines: L[] = [];
  const line = (items: Item[], step = 12) => { lines.push({ y: (y -= step), items }); };
  line([[26, 'Resumen General'], [330, `Periodo del Extracto: ${from} al ${to}`]]);
  line([[72, 'Sr(es):'], [330, 'CIUDAD FICTICIA (1234)']]);
  line([[72, FICTICIA.name], [330, `C.U.I.T ${FICTICIA.cuit.replace(/-/g, '')}`]]);
  line([[29, `CUENTA CORRIENTE BANCARIA NRO.: ${CUENTA}`]], 18);
  line([[37, 'FECHA'], [138, 'DESCRIPCION'], [264, 'REFERENCIA'], [340, 'DEBITOS'], [419, 'CREDITOS'], [516, 'SALDO']]);
  let balance = opening;
  line([[96, 'SALDO ULTIMO EXTRACTO'], [516, money(balance)]]);
  for (const [date, text, amount] of movs) {
    balance += amount;
    line([[33, date], [71, text], [264, '0'], amount < 0 ? [340, money(-amount)] : [419, money(amount)], [516, money(balance)]]);
  }
  line([[96, `SALDO FINAL AL DIA ${to}`], [516, money(balance)]]);
  lines.push({ y: 30, items: [[26, 'Banco Macro S.A. - C.U.I.T. 30-50001008-4']] });
  return { buffer: pdf([lines]), closing: balance };
}
