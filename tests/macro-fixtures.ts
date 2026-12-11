// Documentos ficticios con la forma del "Resumen General" de Macro y su planilla de conciliación
// (pesos con dos cuentas por mes en hojas "MM 1"/"MM 2", dólares en hojas "MM"). Ningún dato real.
import ExcelJS from 'exceljs';
import { pdf } from './fixtures.js';

type Item = [number, string];
type L = { y: number; items: Item[] };

export const DEMO = { name: 'EMPRESA FICTICIA DEMO S.A.S.', cuit: '30-71999888-4' };
export const MACRO_ACCOUNTS = [
  { number: '2-999999/9', kind: 'ESPECIAL EN DOLARES', currency: 'USD' as const },
  { number: '4-999999/9', kind: 'ESPECIAL EN PESOS', currency: 'ARS' as const },
  { number: '3-999999/9', kind: 'BANCARIA', currency: 'ARS' as const },
];
const CBU = '2850590940090418135201';
const pad = (n: number) => String(n).padStart(2, '0');
const lastDay = (y: number, m: number) => new Date(y, m, 0).getDate();
const money = (n: number) => {
  const [int, dec] = Math.abs(n).toFixed(2).split('.');
  return int.replace(/\B(?=(\d{3})+(?!\d))/g, '.') + ',' + dec + (n < 0 ? '-' : '');
};
const MONTHS = ['ENERO', 'FEBRERO', 'MARZO', 'ABRIL', 'MAYO', 'JUNIO', 'JULIO', 'AGOSTO', 'SEPTIEMBRE', 'OCTUBRE', 'NOVIEMBRE', 'DICIEMBRE'];

type Mov = { day: number; text: string; debit?: number; credit?: number };
const MOVS: Record<string, Mov[]> = {
  '3-999999/9': [
    { day: 2, text: 'TRANSF RECIBIDA DE LOPEZ HNOS 30708889991', credit: 150000 },
    { day: 2, text: 'IMPUESTO LEY 25413 S/CREDITOS', debit: 900 },
    { day: 3, text: 'TRANSF ENVIADA A PROVEEDORA NORTE 30699998881', debit: 87000 },
    { day: 3, text: 'IMPUESTO LEY 25413 S/DEBITOS', debit: 522 },
    { day: 5, text: 'COMISION MANTENIMIENTO CUENTA', debit: 12500 },
    { day: 5, text: 'IVA TASA GENERAL', debit: 2625 },
    { day: 9, text: 'SIRCREB REGIMEN RECAUDACION', debit: 1500 },
    { day: 12, text: 'DEPOSITO EN EFECTIVO', credit: 40000 },
    { day: 15, text: 'PAGO VEP AFIP 00123', debit: 33000 },
  ],
  '4-999999/9': [
    { day: 4, text: 'TRANSF ENTRE CUENTAS PROPIAS', credit: 20000 },
    { day: 4, text: 'IMPUESTO LEY 25413 S/CREDITOS', debit: 120 },
  ],
  '2-999999/9': [
    { day: 6, text: 'TRANSF RECIBIDA DEL EXTERIOR ACME INC', credit: 1500 },
    { day: 7, text: 'COMISION TRANSFERENCIA EXTERIOR', debit: 25 },
  ],
};

/** PDF con encabezado tipo Macro: "Sr(es):" con la sucursal a la derecha y el nombre del banco solo al pie. */
export function macroPdf(year: number, month: number): Buffer {
  let y = 810;
  const lines: L[] = [];
  const line = (items: Item[], step = 12) => { lines.push({ y: (y -= step), items }); };
  const end = lastDay(year, month);
  line([[26, 'Resumen General'], [330, `Periodo del Extracto: 01/${pad(month)}/${year} al ${end}/${pad(month)}/${year}`]]);
  line([[72, 'Sr(es):'], [330, 'ROSARIO (2000) SANTA FE']]);
  line([[72, DEMO.name], [330, 'SUC. 590 - ROSARIO CENTRO']]);
  line([[72, 'CALLE FICTICIA 1234 PISO 2']]);
  line([[72, 'ROSARIO (2000) SANTA FE'], [330, `C.U.I.T. ${DEMO.cuit}`]]);
  for (const acc of MACRO_ACCOUNTS) {
    let balance = acc.currency === 'USD' ? 5000 : 1_000_000;
    line([[29, `CUENTA CORRIENTE ${acc.kind} NRO.: ${acc.number}`]], 18);
    line([[29, 'Clave Bancaria Uniforme para Debito Directo: ' + CBU]]);
    line([[29, 'DETALLE DE MOVIMIENTO']]);
    line([[37, 'FECHA'], [138, 'DESCRIPCION'], [340, 'DEBITOS'], [419, 'CREDITOS'], [516, 'SALDO']]);
    const prevEnd = month === 1 ? `31/12/${year - 1}` : `${lastDay(year, month - 1)}/${pad(month - 1)}/${year}`;
    line([[96, `SALDO ULTIMO EXTRACTO AL ${prevEnd}`], [516, money(balance)]]);
    for (const m of MOVS[acc.number]) {
      balance += (m.credit || 0) - (m.debit || 0);
      line([[33, `${pad(m.day)}/${pad(month)}/${String(year).slice(2)}`], [71, m.text], m.debit ? [340, money(m.debit)] : [419, money(m.credit!)], [516, money(balance)]]);
    }
    line([[96, `SALDO FINAL AL DIA ${end}/${pad(month)}/${year}`], [516, money(balance)]]);
  }
  // El nombre del banco aparece solo al pie de la primera página, como en el resumen real.
  lines.push({ y: 30, items: [[26, 'Banco Macro S.A. - Av. Eduardo Madero 1182 - C.U.I.T. 30-50001008-4']] });
  return pdf([lines]);
}

const COLUMNS_ARS: [string, string][] = [
  ['A', 'GASTOS'], ['B', 'IVA'], ['C', 'PERCEPCION IVA'], ['D', 'LEY 25413 DEB'], ['E', 'LEY 25413 CRED'], ['F', 'SIRCREB'],
  ['G', 'IMPUESTOS AFIP'], ['H', 'Cobros'], ['I', 'Depósitos'], ['J', 'Transf. propias'], ['K', 'Pagos'], ['L', 'Retiros'], ['M', 'Otros'],
];
// Cómo lo concilió el estudio el año pasado.
const PLACE: Record<string, string> = {
  'TRANSF RECIBIDA DE LOPEZ HNOS 30708889991': 'H', 'IMPUESTO LEY 25413 S/CREDITOS': 'E', 'TRANSF ENVIADA A PROVEEDORA NORTE 30699998881': 'K',
  'IMPUESTO LEY 25413 S/DEBITOS': 'D', 'COMISION MANTENIMIENTO CUENTA': 'A', 'IVA TASA GENERAL': 'B', 'SIRCREB REGIMEN RECAUDACION': 'F',
  'DEPOSITO EN EFECTIVO': 'I', 'PAGO VEP AFIP 00123': 'G', 'TRANSF ENTRE CUENTAS PROPIAS': 'J',
  'TRANSF RECIBIDA DEL EXTERIOR ACME INC': 'H', 'COMISION TRANSFERENCIA EXTERIOR': 'A',
};

/** Planilla del año anterior: muchas hojas, fórmulas, combinaciones, área de impresión y una celda suelta en la última fila. */
export async function macroWorkbook(currency: 'ARS' | 'USD', year: number): Promise<Buffer> {
  const book = new ExcelJS.Workbook();
  const accounts = MACRO_ACCOUNTS.filter(a => a.currency === currency).sort((a, b) => a.number.localeCompare(b.number)).reverse();
  for (let month = 1; month <= 12; month++) {
    for (const [index, acc] of accounts.entries()) {
      const sh = book.addWorksheet(currency === 'USD' ? pad(month) : `${pad(month)} ${index + 1}`);
      sh.getCell('A1').value = 'Macro'; sh.getCell('C1').value = DEMO.name; sh.getCell('G1').value = `${MONTHS[month - 1]} ${year}`;
      sh.getCell('A2').value = 'Cuenta corriente';
      if (currency === 'ARS') { sh.mergeCells('C3:H3'); sh.getCell('C3').value = acc.number; }
      else { sh.getCell('D3').value = 'Cuenta'; sh.getCell('D4').value = acc.number; sh.getCell('F2').value = 'Control'; sh.getCell('F3').value = 777777; }
      sh.getCell('I2').value = `ASIENTOS ${currency}`; sh.getCell('I11').value = 'COBROS-PAGOS-RETIROS-DEPOSITOS';
      sh.getCell('A5').value = { formula: 'A24', result: 'GASTOS' }; sh.getCell('I4').value = { formula: 'A5', result: 'GASTOS' };
      for (let r = 6; r <= 18; r++) { sh.getCell('I' + r).value = COLUMNS_ARS[r - 6][1]; sh.getCell('J' + r).value = { formula: `${COLUMNS_ARS[r - 6][0]}25`, result: 0 }; }
      sh.getCell('J21').value = 'SALDO INICIAL'; sh.getCell('J22').value = 'SALDO FINAL';
      sh.getCell('B22').value = { formula: 'L21+SUM(H25:J25)-SUM(A25:G25)-SUM(K25:M25)-L22', result: 0 };
      const header = currency === 'USD' ? COLUMNS_ARS.map(([c, l]) => [c, l === 'Pagos' ? 'Pagos USD' : l]) : COLUMNS_ARS;
      for (const [col, label] of header) {
        const c = sh.getCell(col + '24'); c.value = label; c.font = { bold: true }; c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD9EAD3' } };
        sh.getCell(col + '25').value = { formula: `SUM(${col}26:${col}88)`, result: 0 };
        sh.getCell(col + '26').numFmt = '#,##0.00'; sh.getCell(col + '89').border = { bottom: { style: 'thin' } };
      }
      sh.getCell('N24').value = 'Concepto'; sh.getCell('O24').value = 'Fecha';
      let balance = currency === 'USD' ? 5000 : 1_000_000, r = 26;
      sh.getCell('L21').value = balance;
      for (const m of MOVS[acc.number]) {
        const amount = m.debit || m.credit!;
        balance += (m.credit || 0) - (m.debit || 0);
        sh.getCell(PLACE[m.text] + r).value = amount;
        sh.getCell('N' + r).value = m.text;
        sh.getCell('O' + r).value = new Date(Date.UTC(year, month - 1, m.day));
        r++;
      }
      sh.getCell('L22').value = balance;
      sh.getColumn('O').numFmt = 'dd/mm/yyyy'; sh.getColumn('N').width = 34;
      sh.views = [{ state: 'normal', zoomScale: 80 }];
      sh.pageSetup.printArea = 'A1:O89'; sh.pageSetup.printTitlesRow = '1:25';
      // Celda suelta al final de la hoja, como en la planilla real.
      sh.getCell('N1048576').value = 'REGION AJENA';
    }
  }
  return Buffer.from(await book.xlsx.writeBuffer());
}
