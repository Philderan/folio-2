// Registro desde la web con habilitación manual (modo por defecto): el estudio entra pero no procesa
// hasta que el administrador le pone el tilde "Habilitado".
process.env.FOLIO_SIGNUP = 'approval';
import './helpers.js';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, Client } from './helpers.js';
import { pampaPdf, pampaMovements } from './fixtures.js';

let server: Awaited<ReturnType<typeof startServer>>;
before(async () => { server = await startServer(); });
after(async () => { await server.close(); });

test('registro: entra enseguida, procesa recién cuando el administrador lo habilita', async () => {
  assert.equal((await new Client(server.base).req('GET', '/api/config')).signupOpen, true);

  // Registro simple: estudio, nombre, correo y contraseña (sin plan).
  const eva = new Client(server.base);
  await eva.req('POST', '/api/signup', { studioName: 'Estudio Norte', name: 'Eva', email: 'eva@norte.test', password: 'clave-segura-1' });
  let me = await eva.req('GET', '/api/me');
  assert.equal(me.studio.name, 'Estudio Norte');
  assert.equal(me.studio.enabled, false);
  assert.equal(me.studio.plan.id, 'starter');
  assert.deepEqual(await eva.req('GET', '/api/jobs'), []);
  await assert.rejects(eva.req('POST', '/api/jobs'), /no está habilitado/);
  await assert.rejects(eva.req('PUT', '/api/studio/plan', { plan: 'grande' }), /escribinos/);

  // Puede salir y volver a entrar.
  const again = new Client(server.base);
  await again.req('POST', '/api/login', { email: 'eva@norte.test', password: 'clave-segura-1' });

  // El administrador lo ve primero, como pendiente, y lo habilita.
  const { ensureAdmin } = await import('../server/auth.js');
  ensureAdmin('admin@folio.test', 'Admin', 'admin-clave-1');
  const admin = new Client(server.base);
  await admin.req('POST', '/api/login', { email: 'admin@folio.test', password: 'admin-clave-1' });
  await admin.req('POST', '/api/admin/studios', { name: 'Estudio Viejo', plan: 'starter', owner: { name: 'Ana', email: 'ana@viejo.test' } });
  const list = await admin.req('GET', '/api/admin/studios');
  assert.deepEqual(list.map((s: any) => [s.name, s.active]), [['Estudio Norte', false], ['Estudio Viejo', true]], 'pendientes primero; los que crea el admin ya están habilitados');
  await admin.req('PUT', `/api/admin/studios/${list[0].id}`, { active: true });

  me = await again.req('GET', '/api/me');
  assert.equal(me.studio.enabled, true);
  const job = await again.req('POST', '/api/jobs');
  const view = await again.upload(job.id, [{ name: 'julio.pdf', buffer: pampaPdf(2026, 7, 1_000_000, pampaMovements(7)).buffer }]);
  assert.equal(view.statements.length, 1);
});
