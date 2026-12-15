import './helpers.js';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import { startServer, Client } from './helpers.js';
import { pampaPdf, pampaMovements, litoralPdf, lastYearWorkbook, ACME, RIVERA } from './fixtures.js';
import type { JobView, UsageView } from '../shared/types.js';

let server: Awaited<ReturnType<typeof startServer>>;
let api: Client;
before(async () => { server = await startServer(); api = new Client(server.base); });
after(async () => { await server.close(); });

const lastFolio = (job: JobView) => job.messages.filter(m => m.role === 'folio').map(m => m.text).join('\n');

test('caso completo: estudio nuevo, primer mes, dudas, Excel, resto del año y segundo cliente', async () => {
  // 1. Compra: el estudio elige plan y crea su cuenta.
  await api.req('POST', '/api/signup', { studioName: 'Estudio Demo', name: 'Ana', email: 'ana@demo.test', password: 'clave-segura', plan: 'starter' });
  const me = await api.req('GET', '/api/me');
  assert.equal(me.studio.plan.id, 'starter');

  // 2. Primera carga: un PDF de julio de un cliente nuevo.
  let job: JobView = await api.req('POST', '/api/jobs');
  const july = pampaPdf(2026, 7, 1_000_000, pampaMovements(7, true));
  job = await api.upload(job.id, [{ name: 'pampa-julio.pdf', buffer: july.buffer }]);
  assert.equal(job.status, 'needs_template');
  assert.equal(job.client?.name, ACME.name);
  assert.equal(job.client?.cuit, ACME.cuit);
  assert.equal(job.statements[0].movements, 16);
  assert.equal(job.statements[0].difference, 0);
  assert.match(lastFolio(job), /primera vez que veo un resumen de \*\*Banco Pampa/);
  assert.match(lastFolio(job), /cliente nuevo/);
  assert.match(lastFolio(job), /subí el Excel del año pasado/);

  // 3. Sube el Excel del año pasado: Folio aprende y solo pregunta lo nuevo.
  job = await api.upload(job.id, [{ name: 'ACME Pampa 2025.xlsx', buffer: await lastYearWorkbook(2025) }]);
  assert.equal(job.status, 'questions');
  const g = job.groups[0];
  assert.equal(g.template?.structure.descCol, 'N');
  assert.equal(g.template?.learnedRules, 13);
  const texts = job.questions.map(q => q.text).join(' | ');
  assert.equal(job.questions.length, 3, texts);
  assert.match(texts, /POSNET/); assert.match(texts, /RIVERA SOFTWARE/); assert.match(texts, /SEGURO/);
  const posnet = job.questions.find(q => /POSNET/.test(q.text))!;
  assert.equal(posnet.suggestion?.column, 'Cobros');
  const rivera = job.questions.find(q => /RIVERA/.test(q.text))!;
  assert.equal(rivera.hard, true, 'las transferencias de terceros piden confirmación');

  // 4. Una duda por chat y el resto con la tarjeta.
  job = await api.req('POST', `/api/jobs/${job.id}/chat`, { message: 'las transferencias de rivera son cobros' });
  assert.equal(job.questions.length, 2);
  assert.match(lastFolio(job), /Cobros/);
  job = await api.req('POST', `/api/jobs/${job.id}/answers`, { answers: job.questions.map(q => ({ questionId: q.id, column: q.suggestion?.column || 'Otros pagos' })) });
  assert.equal(job.status, 'ready');

  // 5. Descarga: diseño del modelo, columnas correctas y saldos.
  const res = await api.req<Response>('GET', `/api/jobs/${job.id}/groups/${g.id}/download`, undefined, true);
  assert.equal(res.status, 200);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await res.arrayBuffer());
  // Las hojas del modelo se llaman "Enero", "Febrero"…: la salida sigue esa costumbre.
  assert.deepEqual(wb.worksheets.map(w => w.name), ['Julio']);
  const ws = wb.worksheets[0];
  assert.equal(ws.getCell('G1').value, 'JULIO 2026');
  assert.equal(ws.getCell('L21').value, 1_000_000);
  assert.equal(ws.getCell('L22').value, july.closing);
  assert.equal(ws.getCell('A24').value, 'Gastos Bancarios');
  assert.deepEqual((ws.getCell('A24').fill as ExcelJS.FillPattern).fgColor, { argb: 'FF2E6B4F' });
  const rows: Record<string, string> = {};
  for (let r = 26; r < 26 + 16; r++) {
    const desc = String(ws.getCell('N' + r).value);
    const col = 'ABCDEFGHIJKLM'.split('').find(c => typeof ws.getCell(c + r).value === 'number');
    rows[desc.slice(0, 24)] = col!;
  }
  assert.equal(rows['TRANSF RECIBIDA DE LOPEZ'], 'H');
  assert.equal(rows['IMPUESTO LEY 25413 S/CRE'], 'F');
  assert.equal(rows['COMISION MANTENIMIENTO C'], 'A');
  assert.equal(rows['LIQUIDACION POSNET VISA '], 'H');
  assert.equal(rows['TRANSF RECIBIDA DE RIVER'], 'H');

  // 6. El resto del año: el mismo cliente se reconoce y ya no hay dudas.
  let opening = july.closing;
  const files = [];
  for (const m of [8, 9, 10, 11]) { const p = pampaPdf(2026, m, opening, pampaMovements(m, m === 10)); opening = p.closing; files.push({ name: `pampa-${m}.pdf`, buffer: p.buffer }); }
  let year: JobView = await api.req('POST', '/api/jobs');
  year = await api.upload(year.id, files);
  assert.equal(year.client?.name, ACME.name);
  assert.equal(year.status, 'ready', year.questions.map(q => q.text).join(', '));
  assert.equal(year.groups[0].template?.id, g.template?.id);
  assert.deepEqual(year.groups[0].months, ['2026-08', '2026-09', '2026-10', '2026-11']);
  const res2 = await api.req<Response>('GET', `/api/jobs/${year.id}/groups/${year.groups[0].id}/download`, undefined, true);
  const wb2 = new ExcelJS.Workbook();
  await wb2.xlsx.load(await res2.arrayBuffer());
  assert.deepEqual(wb2.worksheets.map(w => w.name), ['Agosto', 'Septiembre', 'Octubre', 'Noviembre']);
  assert.equal(wb2.getWorksheet('Septiembre')!.getCell('L21').value, wb2.getWorksheet('Agosto')!.getCell('L22').value);

  // 7. Un PDF de otro cliente dentro de la misma carga se rechaza con un mensaje claro.
  const other = litoralPdf(2026, 7, 500_000, pampaMovements(7));
  year = await api.upload(year.id, [{ name: 'rivera.pdf', buffer: other.buffer }]);
  assert.match(lastFolio(year), /es de RIVERA Y ASOCIADOS S\.R\.L\., pero esta carga es de ACME/);

  // 8. Segundo cliente, otro banco, sin Excel propio: usa el formato del estudio y lo genérico ya se sabe.
  let second: JobView = await api.req('POST', '/api/jobs');
  second = await api.upload(second.id, [{ name: 'rivera-julio.pdf', buffer: other.buffer }]);
  assert.equal(second.status, 'needs_template');
  assert.equal(second.client?.name, RIVERA.name);
  assert.equal(second.studioTemplates.length, 1);
  second = await api.req('POST', `/api/jobs/${second.id}/groups/${second.groups[0].id}/template`, { templateId: second.studioTemplates[0].id });
  const left = second.questions.map(q => q.text);
  assert.ok(left.every(t => /TRANSF|HABERES|VEP|^Transferencias/.test(t)), 'solo quedan conceptos propios del cliente: ' + left.join(', '));
  assert.ok(second.questions.find(q => /25413/.test(q.text)) === undefined, 'impuestos ya aprendidos a nivel estudio');

  // 9. Consumo y cupo del plan.
  const usage: UsageView = await api.req('GET', '/api/usage');
  assert.equal(usage.statementsThisYear, 6);
  assert.ok(usage.byOperation.some(o => o.operation === 'leer formato de banco' && o.calls === 2), JSON.stringify(usage.byOperation));
  assert.equal(usage.aiMode, 'local');
});

test('el Excel puede subirse antes que el PDF y una contraseña corta se rechaza', async () => {
  const b = new Client(server.base);
  await assert.rejects(b.req('POST', '/api/signup', { studioName: 'X', name: 'Y', email: 'y@x.test', password: 'corta', plan: 'starter' }), /8 caracteres/);
  await b.req('POST', '/api/signup', { studioName: 'Estudio B', name: 'Bea', email: 'bea@b.test', password: 'clave-segura', plan: 'estudio' });
  let job: JobView = await b.req('POST', '/api/jobs');
  job = await b.upload(job.id, [{ name: 'modelo.xlsx', buffer: await lastYearWorkbook(2025) }]);
  assert.equal(job.status, 'empty');
  job = await b.upload(job.id, [{ name: 'julio.pdf', buffer: pampaPdf(2026, 7, 10, pampaMovements(7)).buffer }]);
  assert.equal(job.status, 'ready', job.questions.map(q => q.text).join(','));
  // El estudio B no ve nada del estudio A.
  const clients = await b.req('GET', '/api/clients');
  assert.equal(clients.length, 1);
  const jobs = await b.req('GET', '/api/jobs');
  assert.equal(jobs.length, 1);
});
