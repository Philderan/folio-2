// Planilla "por categoría" (forma de un caso real, datos ficticios): títulos en dos filas, el estudio escribe
// categorías propias y suma por día. Las expectativas salen de cómo lo cargaría la contadora, no de Folio.
import './helpers.js';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import { startServer, Client } from './helpers.js';
import { categoriaPdf, categoriaWorkbook, cortePdf, FICTICIA, CUENTA, OPENING, CLOSING } from './categoria-fixtures.js';
import type { JobView, MovementView } from '../shared/types.js';

let server: Awaited<ReturnType<typeof startServer>>;
before(async () => { server = await startServer(); });
after(async () => { await server.close(); });

const cellNumber = (v: ExcelJS.CellValue) => (typeof v === 'number' ? v : v && typeof v === 'object' && 'result' in v ? Number(v.result) : null);

test('planilla por categoría: dos filas de títulos, dudas por tipo, IVA 10,5 % y salida agrupada por día', async () => {
  const c = new Client(server.base);
  await c.req('POST', '/api/signup', { studioName: 'Estudio Categoría', name: 'Luz', email: 'luz@cat.test', password: 'clave-segura-1', plan: 'starter' });
  const created = await c.req<JobView>('POST', '/api/jobs');
  let job: JobView = await c.upload(created.id, [
    { name: 'resumen-junio.pdf', buffer: categoriaPdf(2026, 6) },
    { name: 'Planillas Banco 2025.xlsx', buffer: await categoriaWorkbook(2025) },
  ]);
  assert.deepEqual(job.messages.filter(m => m.kind === 'error').map(m => m.text), []);
  assert.equal(job.client?.name, FICTICIA.name);
  assert.equal(job.client?.cuit, FICTICIA.cuit);
  const g = job.groups[0];
  const s = g.template!.structure;
  assert.equal(s.headerRow, 24);
  assert.equal(s.subHeaderRow, 25);
  assert.equal(s.firstDataRow, 26);
  assert.equal(s.conceptMode, 'category');
  const labels = s.columns.map(x => x.label);
  assert.ok(labels.includes('ACREDITACIONES · COBRO VTAS') && labels.includes('Ley 25413 · IMP s/CRED') && labels.includes('DEBITACIONES · PAGOS'), labels.join(', '));
  assert.equal(new Set(labels).size, labels.length, 'títulos únicos');
  assert.equal(s.accountFormat, 'CC - Cta Nro {n}');
  assert.equal(s.clientText, FICTICIA.short);
  assert.equal(s.sheetName, '{MM} {CTA:4}');

  // La referencia del banco no es parte del concepto.
  const before = await c.req<MovementView[]>('GET', `/api/jobs/${job.id}/groups/${g.id}/movements`);
  assert.equal(before.length, 15);
  assert.ok(before.every(m => !/83812885|3411925/.test(m.description)), before.map(m => m.description).join(' | '));

  // Lo genérico se aplica solo; las transferencias de terceros se preguntan juntas.
  const byText = (rows: MovementView[], re: RegExp) => rows.filter(m => re.test(m.description));
  const col = (m: MovementView) => s.columns.find(x => x.label === String(m.column).split(' » ')[0])?.col;
  const [ivaReduced, ivaGeneral] = byText(before, /DEBITO FISCAL IVA/);
  assert.equal(col(ivaReduced), 'C', 'IVA al 10,5 % del interés');
  assert.equal(col(ivaGeneral), 'B', 'IVA al 21 % del mantenimiento');
  assert.equal(col(byText(before, /S\/DB/)[0]), 'E');
  assert.equal(col(byText(before, /S\/CR/)[0]), 'F');
  assert.equal(byText(before, /AFIP/)[0].column, 'DEBITACIONES · OTROS » Pago AFIP');
  const third = job.questions.find(q => /terceros/.test(q.text) && q.side === 'credit');
  assert.ok(third, job.questions.map(q => q.text).join(' | '));
  assert.equal(third.count, 3);
  assert.equal(third.suggestion?.column, 'ACREDITACIONES · COBRO VTAS » Cobros por Ventas');
  const own = job.questions.find(q => /FICTICIA DEM/.test(q.text));
  assert.equal(own?.suggestion?.column, 'ACREDITACIONES · OTROS » Transf. Mismo Tit. - BANCO OTRO', 'su propio CUIT: transferencia entre cuentas propias');
  const dist = job.questions.find(q => /DIST T/.test(q.text));
  assert.equal(dist?.side, 'debit');
  assert.ok(job.questions.length <= 5, job.questions.map(q => q.text).join(' | '));

  // Un texto puntual dentro de una duda agrupada se responde solo, por chat.
  job = await c.req('POST', `/api/jobs/${job.id}/chat`, { message: 'el cheque canje interno va a retiros' });
  const afterChat = await c.req<MovementView[]>('GET', `/api/jobs/${job.id}/groups/${g.id}/movements`);
  assert.equal(col(byText(afterChat, /CHEQUE CANJE/)[0]), 'L');
  assert.equal(byText(afterChat, /PAGO DE CHEQUE/)[0].source, 'pendiente');

  // La empleada acepta lo sugerido.
  job = await c.req('POST', `/api/jobs/${job.id}/answers`, { answers: job.questions.filter(q => q.suggestion).map(q => ({ questionId: q.id, column: q.suggestion!.column })) });
  assert.equal(job.status, 'ready', job.questions.map(q => q.text).join(' | '));

  const res = await c.req<Response>('GET', `/api/jobs/${job.id}/groups/${g.id}/download`, undefined, true);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await res.arrayBuffer());
  assert.deepEqual(wb.worksheets.map(w => w.name), [`06 ${CUENTA.slice(-4)}`]);
  const ws = wb.worksheets[0];
  assert.equal(ws.getCell('C1').value, FICTICIA.short);
  assert.equal(ws.getCell('C3').value, `CC - Cta Nro ${CUENTA.replace(/\D/g, '')}`);
  assert.equal(ws.getCell('G1').value, 'JUNIO 2026');
  assert.equal(ws.getCell('L21').value, OPENING);
  assert.equal(ws.getCell('L22').value, CLOSING);
  assert.equal(ws.getCell('H7').value, null, 'el tilde de revisión del mes del modelo no se copia');
  const b5 = ws.getCell('B5').value as { formula: string; result?: unknown };
  assert.equal(b5.formula, 'SUM(A26:A120)');
  assert.equal(b5.result, undefined, 'sin resultados viejos: Excel recalcula');
  const merges = (ws.model as unknown as { merges: string[] }).merges;
  assert.ok(merges.includes('E24:F24') && merges.includes('H24:J24'), merges.join(' '));

  // Una fila por día y categoría; importes sumados; nunca se compensan entradas con salidas.
  type Row = { date: string; concept: string; cells: Record<string, ExcelJS.CellValue>; note: string };
  const rows: Row[] = [];
  for (let r = 26; r <= ws.rowCount; r++) {
    const concept = ws.getCell('N' + r).value;
    if (!concept) continue;
    const cells: Record<string, ExcelJS.CellValue> = {};
    for (const x of 'ABCDEFGHIJKLM') if (ws.getCell(x + r).value !== null) cells[x] = ws.getCell(x + r).value;
    rows.push({ date: (ws.getCell('O' + r).value as Date).toISOString().slice(0, 10), concept: String(concept), cells, note: String(ws.getCell('N' + r).note || '') });
    assert.equal(ws.getCell('P' + r).value, null, 'sin notas del año pasado');
    assert.equal(ws.getCell('Q' + r).value, null, 'sin fórmulas del año pasado');
  }
  const find = (date: string, concept: string) => rows.find(r => r.date === date && r.concept === concept);
  const sales = find('2026-06-02', 'Cobros por Ventas')!;
  assert.deepEqual(sales.cells.H, { formula: '200000+50000', result: 250000 });
  assert.match(sales.note, /CLIENTE UNO/);
  assert.deepEqual(find('2026-06-01', 'Gastos Bancarios')!.cells, { A: 100000, C: 10500 });
  assert.deepEqual(find('2026-06-05', 'Gastos Bancarios')!.cells, { A: 10000, B: 2100, D: 300 });
  assert.deepEqual(find('2026-06-03', 'Pagos a Proveedores')!.cells, { K: 80000 });
  assert.deepEqual(find('2026-06-03', 'Retiro efectivo')!.cells, { L: 20000 });
  assert.deepEqual(find('2026-06-08', 'Pagos a Proveedores')!.cells, { K: 15000 });
  assert.ok(rows.every(r => !/TRANSF|TEF|CHEQUE|N\/D/.test(r.concept)), 'el concepto es la categoría del estudio: ' + rows.map(r => r.concept).join(', '));
  let credits = 0, debits = 0;
  for (const r of rows) for (const [x, v] of Object.entries(r.cells)) { const n = cellNumber(v)!; if ('HIJ'.includes(x)) credits += n; else debits += n; }
  assert.equal(Math.round((OPENING + credits - debits) * 100) / 100, CLOSING);
});

test('cortes de mes: lo del 29 y 30/06 que llega en el resumen de julio va a la hoja de junio', async () => {
  const c = new Client(server.base);
  await c.req('POST', '/api/signup', { studioName: 'Estudio Cortes', name: 'Iris', email: 'iris@cortes.test', password: 'clave-segura-1', plan: 'starter' });
  // El banco cierra el 28: junio llega repartido entre dos resúmenes.
  const june = cortePdf('29/05/2026', '28/06/2026', 100000, [['30/05/26', 'N/D MANTENIMIENTO MENSUAL PAQUETE', -1000], ['10/06/26', 'TRANSF CLIENTE UNO 30711111118 FAC', 50000], ['27/06/26', 'IMP. AFIP', -8000]]);
  const july = cortePdf('29/06/2026', '28/07/2026', june.closing, [['30/06/26', 'PAGO DE CHEQUE DE CAMARA', -7000], ['30/06/26', 'N/D MANTENIMIENTO MENSUAL PAQUETE', -1000], ['15/07/26', 'TRANSF CLIENTE UNO 30711111118 FAC', 20000]]);
  const created = await c.req<JobView>('POST', '/api/jobs');
  let job: JobView = await c.upload(created.id, [
    { name: 'resumen-junio.pdf', buffer: june.buffer }, { name: 'resumen-julio.pdf', buffer: july.buffer },
    { name: 'Planillas 2025.xlsx', buffer: await categoriaWorkbook(2025) },
  ]);
  const notice = job.messages.find(m => /Cortes de mes/.test(m.text))?.text || '';
  assert.match(notice, /jun 2026\*\* queda completo con 2 resúmenes/);
  assert.match(notice, /jul 2026\*\*: faltan del 29\/07 al 31\/07/);
  assert.match(notice, /may 2026\*\*: del 01\/05 al 28\/05 está en el resumen anterior/);
  // Un resumen que cierra el 28 cuenta como un mes, no como dos.
  assert.equal((await c.req<{ statementsThisYear: number }>('GET', '/api/usage')).statementsThisYear, 2);
  job = await c.req('POST', `/api/jobs/${job.id}/answers`, { answers: job.questions.filter(q => q.suggestion).map(q => ({ questionId: q.id, column: q.suggestion!.column })) });
  const res = await c.req<Response>('GET', `/api/jobs/${job.id}/groups/${job.groups[0].id}/download`, undefined, true);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await res.arrayBuffer());
  const tail = CUENTA.slice(-4);
  assert.deepEqual(wb.worksheets.map(w => w.name), [`05 ${tail}`, `06 ${tail}`, `07 ${tail}`]);
  const jun = wb.getWorksheet(`06 ${tail}`)!;
  const dates = [];
  for (let r = 26; r <= jun.rowCount; r++) if (jun.getCell('O' + r).value) dates.push((jun.getCell('O' + r).value as Date).toISOString().slice(0, 10));
  assert.ok(dates.includes('2026-06-30') && dates.includes('2026-06-10'), dates.join(', '));
  assert.equal(jun.getCell('L21').value, 99000, 'saldo al 31/05');
  assert.equal(jun.getCell('L22').value, 133000, 'saldo al 30/06, aunque el resumen de junio cierre el 28');
  assert.equal(jun.getCell('G1').note, undefined);
  assert.match(String(wb.getWorksheet(`07 ${tail}`)!.getCell('G1').note), /faltan los movimientos del 29\/07 al 31\/07/);
  assert.equal(wb.getWorksheet(`07 ${tail}`)!.getCell('L21').value, 133000);
});

/** Sube dos resúmenes de la misma cuenta y devuelve el aviso del chat y el Excel descargado. */
async function twoStatements(studio: string, first: ReturnType<typeof cortePdf>, second: ReturnType<typeof cortePdf>) {
  const c = new Client(server.base);
  await c.req('POST', '/api/signup', { studioName: `Estudio ${studio}`, name: 'Demo', email: `demo@${studio}.test`, password: 'clave-segura-1', plan: 'starter' });
  const created = await c.req<JobView>('POST', '/api/jobs');
  let job: JobView = await c.upload(created.id, [
    { name: 'primer-resumen.pdf', buffer: first.buffer }, { name: 'segundo-resumen.pdf', buffer: second.buffer },
    { name: 'Planillas 2025.xlsx', buffer: await categoriaWorkbook(2025) },
  ]);
  assert.deepEqual(job.messages.filter(m => m.kind === 'error').map(m => m.text), []);
  const notice = job.messages.find(m => /Cortes de mes/.test(m.text))?.text || '';
  if (job.questions.length) job = await c.req('POST', `/api/jobs/${job.id}/answers`, { answers: job.questions.filter(q => q.suggestion).map(q => ({ questionId: q.id, column: q.suggestion!.column })) });
  const res = await c.req<Response>('GET', `/api/jobs/${job.id}/groups/${job.groups[0].id}/download`, undefined, true);
  assert.equal(res.status, 200);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await res.arrayBuffer());
  const note = (month: string) => String(wb.getWorksheet(`${month} ${CUENTA.slice(-4)}`)?.getCell('G1').note ?? '');
  return { notice, wb, note };
}

const fee = (date: string): [string, string, number] => [date, 'N/D MANTENIMIENTO MENSUAL PAQUETE', -1000];

test('cortes de mes: faltan días entre dos resúmenes pero los saldos empalman', async () => {
  const first = cortePdf('01/06/2026', '10/06/2026', 100000, [fee('10/06/26')]);
  const second = cortePdf('20/06/2026', '30/06/2026', first.closing, [fee('22/06/26')]);
  const { notice, note, wb } = await twoStatements('hueco', first, second);
  assert.match(notice, /jun 2026\*\*: faltan del 11\/06 al 19\/06, entre los resúmenes cargados\. Los saldos empalman/);
  assert.doesNotMatch(notice, /queda completo|no empalma|resumen anterior|próximo resumen/);
  assert.match(note('06'), /del 11\/06 al 19\/06 \(entre los resúmenes cargados; los saldos empalman\)/);
  const jun = wb.getWorksheet(`06 ${CUENTA.slice(-4)}`)!;
  assert.equal(jun.getCell('L21').value, 100000);
  assert.equal(jun.getCell('L22').value, 98000);
});

test('cortes de mes: sin días faltantes, un saldo que no empalma se avisa con la diferencia', async () => {
  const first = cortePdf('01/06/2026', '15/06/2026', 100000, [fee('10/06/26')]);
  const second = cortePdf('16/06/2026', '30/06/2026', first.closing + 1500, [fee('22/06/26')]);
  const { notice, note } = await twoStatements('salto', first, second);
  const jump = /el resumen del 16\/06 abre en \$ 100\.500,00 y el anterior cerró en \$ 99\.000,00: diferencia \$ 1\.500,00/;
  assert.match(notice, jump);
  assert.doesNotMatch(notice, /queda completo|faltan/);
  assert.match(note('06'), jump);
  assert.doesNotMatch(note('06'), /Hoja incompleta/);
});

test('cortes de mes: un hueco que cruza de mes queda entre los resúmenes cargados', async () => {
  const first = cortePdf('01/06/2026', '10/06/2026', 100000, [fee('10/06/26')]);
  const second = cortePdf('20/07/2026', '31/07/2026', first.closing, [fee('22/07/26')]);
  const { notice, note } = await twoStatements('cruce', first, second);
  assert.match(notice, /jun 2026\*\*: faltan del 11\/06 al 30\/06 \(el hueco va del 11\/06 al 19\/07\), entre los resúmenes cargados\. Los saldos empalman/);
  assert.match(notice, /jul 2026\*\*: faltan del 01\/07 al 19\/07 \(el hueco va del 11\/06 al 19\/07\), entre los resúmenes cargados/);
  assert.doesNotMatch(notice, /resumen anterior|próximo resumen|queda completo/);
  assert.match(note('06'), /del 11\/06 al 30\/06.*entre los resúmenes cargados; los saldos empalman/);
  assert.match(note('07'), /del 01\/07 al 19\/07.*entre los resúmenes cargados; los saldos empalman/);
});
