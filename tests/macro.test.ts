// Caso real reproducido con datos ficticios: Macro con 3 cuentas (2 en pesos, 1 en dólares)
// y dos planillas del año anterior subidas junto con el PDF.
import './helpers.js';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import { startServer, Client } from './helpers.js';
import { macroPdf, macroWorkbook, DEMO } from './macro-fixtures.js';

let server: Awaited<ReturnType<typeof startServer>>;
before(async () => { server = await startServer(); });
after(async () => { await server.close(); });

test('Macro: PDF + planilla en pesos + planilla en dólares en una sola subida', async () => {
  const c = new Client(server.base);
  await c.req('POST', '/api/signup', { studioName: 'Estudio Macro', name: 'Ana', email: 'ana@macro.test', password: 'clave-segura-1', plan: 'starter' });
  const job = await c.req('POST', '/api/jobs');
  const started = Date.now();
  const view = await c.upload(job.id, [
    { name: 'resumen-macro-2026-07.pdf', buffer: macroPdf(2026, 7) },
    { name: 'Planillas Banco Macro DEMO - 2025.xlsx', buffer: await macroWorkbook('ARS', 2025) },
    { name: 'Planillas Banco Macro DEMO - 2025 (2).xlsx', buffer: await macroWorkbook('USD', 2025) },
  ]);
  const seconds = (Date.now() - started) / 1000;
  assert.ok(seconds < 20, `tardó ${seconds}s`);
  const errors = view.messages.filter((m: any) => m.kind === 'error').map((m: any) => m.text);
  assert.deepEqual(errors, []);
  assert.equal(view.groups.length, 2);
  const ars = view.groups.find((g: any) => g.currency === 'ARS');
  const usd = view.groups.find((g: any) => g.currency === 'USD');
  assert.equal(ars.bankName, 'Banco Macro');
  assert.ok(ars.template && usd.template, 'cada moneda con su modelo');
  assert.doesNotMatch(ars.template.name, /\(2\)/);
  assert.match(usd.template.name, /\(2\)/);
  const client = (await c.req('GET', '/api/clients'))[0];
  assert.equal(client.name, DEMO.name);
  assert.equal(client.cuit, DEMO.cuit);

  // Todo estaba en el Excel del año pasado: no quedan dudas. El lado de cada columna sale de los saldos.
  assert.deepEqual(view.questions.map((q: any) => q.text), []);
  assert.equal(view.status, 'ready');
  const sides = Object.fromEntries(ars.template.structure.columns.map((c: any) => [c.label, c.side]));
  assert.equal(sides['Transf. propias'], 'credit');
  assert.equal(sides['GASTOS'], 'debit');

  const res = await c.req<Response>('GET', `/api/jobs/${job.id}/groups/${ars.id}/download`, undefined, true);
  assert.equal(res.status, 200);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await res.arrayBuffer());
  assert.equal(wb.worksheets.length, 2, wb.worksheets.map(w => w.name).join(', '));
  const main = wb.worksheets.find(w => w.getCell('C3').text === '3-999999/9')!;
  assert.ok(main, 'el número de cuenta va en la celda del modelo');
  assert.match(main.getCell('G1').text, /JULIO 2026/);
  assert.equal(main.getCell('L21').value, 1_000_000);
  assert.equal(main.getCell('H26').value, 150000);
  assert.ok(main.rowCount < 5000, `filas: ${main.rowCount}`);
});

test('Macro: primero el PDF, después las dos planillas (por tarjeta y por el clip)', async () => {
  for (const viaCard of [true, false]) {
    const c = new Client(server.base);
    await c.req('POST', '/api/signup', { studioName: 'Estudio ' + viaCard, name: 'Eva', email: `eva${viaCard}@macro.test`, password: 'clave-segura-1', plan: 'starter' });
    const job = await c.req('POST', '/api/jobs');
    let view = await c.upload(job.id, [{ name: 'resumen.pdf', buffer: macroPdf(2026, 8) }]);
    assert.equal(view.status, 'needs_template');
    const ars = view.groups.find((g: any) => g.currency === 'ARS'), usd = view.groups.find((g: any) => g.currency === 'USD');
    // Los nombres no dicen la moneda: Folio la reconoce por los números de cuenta del Excel.
    const files = [{ name: 'Planilla B.xlsx', buffer: await macroWorkbook('USD', 2025) }, { name: 'Planilla A.xlsx', buffer: await macroWorkbook('ARS', 2025) }];
    if (viaCard) {
      await c.upload(job.id, [files[1]], ars.id);
      view = await c.upload(job.id, [files[0]], usd.id);
    } else view = await c.upload(job.id, files);
    assert.deepEqual(view.messages.filter((m: any) => m.kind === 'error').map((m: any) => m.text), []);
    assert.equal(view.groups.find((g: any) => g.currency === 'ARS').template.name, 'Planilla A.xlsx');
    assert.equal(view.groups.find((g: any) => g.currency === 'USD').template.name, 'Planilla B.xlsx');
    assert.notEqual(view.status, 'needs_template');
  }
});
