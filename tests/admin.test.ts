// Administración: super admin, alta de estudios y usuarios, contraseña temporal y "entrar como estudio".
process.env.FOLIO_SIGNUP = 'closed';
import './helpers.js';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, Client } from './helpers.js';
import { pampaPdf, pampaMovements } from './fixtures.js';

let server: Awaited<ReturnType<typeof startServer>>;
before(async () => { server = await startServer(); });
after(async () => { await server.close(); });

const login = async (email: string, password: string) => { const c = new Client(server.base); await c.req('POST', '/api/login', { email, password }); return c; };

test('super admin: estudios, usuarios, contraseñas y entrar como estudio', async () => {
  const { ensureAdmin } = await import('../server/auth.js');
  const first = ensureAdmin('admin@folio.test', 'Admin Folio');
  assert.equal(first.created, true);
  assert.throws(() => ensureAdmin('admin@folio.test', 'x', 'corta'), /8 caracteres/);

  // Primer ingreso: tiene que elegir su contraseña antes de hacer cualquier cosa.
  const admin = await login('admin@folio.test', first.password!);
  let me = await admin.req('GET', '/api/me');
  assert.equal(me.user.admin, true);
  assert.equal(me.user.mustChange, true);
  await assert.rejects(admin.req('GET', '/api/admin/studios'), /propia contraseña/);
  await assert.rejects(admin.req('POST', '/api/password', { current: 'mal', next: 'otra-clave-1' }), /actual no coincide/);
  me = await admin.req('POST', '/api/password', { current: first.password, next: 'admin-clave-1' });
  assert.equal(me.user.mustChange, false);

  // Alta libre cerrada.
  await assert.rejects(new Client(server.base).req('POST', '/api/signup', { studioName: 'X', name: 'Y', email: 'y@x.test', password: 'clave-segura', plan: 'starter' }), /equipo de Folio/);
  assert.equal((await new Client(server.base).req('GET', '/api/config')).signupOpen, false);

  // Crear estudio con titular y sumar una usuaria.
  const created = await admin.req('POST', '/api/admin/studios', { name: 'Estudio Sur', plan: 'starter', owner: { name: 'Olga Titular', email: 'olga@sur.test' } });
  assert.equal(created.studio.name, 'Estudio Sur');
  assert.match(created.credentials.password, /^\w{4}-\w{4}-\w{4}$/);
  const studioId = created.studio.id;
  const member = await admin.req('POST', `/api/admin/studios/${studioId}/users`, { name: 'Mía Usuaria', email: 'mia@sur.test', role: 'member' });
  const users = await admin.req('GET', `/api/admin/studios/${studioId}/users`);
  assert.deepEqual(users.map((u: any) => [u.email, u.role, u.mustChange]), [['olga@sur.test', 'owner', true], ['mia@sur.test', 'member', true]]);
  const list = await admin.req('GET', '/api/admin/studios');
  assert.deepEqual(list.map((s: any) => s.name), ['Estudio Sur'], 'el estudio interno del admin no se lista');

  // La titular entra con la temporal, la cambia y trabaja.
  const olga = await login('olga@sur.test', created.credentials.password);
  await assert.rejects(olga.req('POST', '/api/jobs'), /propia contraseña/);
  await olga.req('POST', '/api/password', { current: created.credentials.password, next: 'olga-clave-1' });
  const job = await olga.req('POST', '/api/jobs');
  await olga.upload(job.id, [{ name: 'julio.pdf', buffer: pampaPdf(2026, 7, 1_000_000, pampaMovements(7)).buffer }]);
  await assert.rejects(olga.req('GET', '/api/admin/studios'), /administradores/);
  await assert.rejects(olga.req('PUT', '/api/studio/plan', { plan: 'grande' }), /escribinos/);

  // El admin entra como el estudio: ve sus cargas y lo que crea queda ahí.
  await admin.req('POST', '/api/admin/act', { studioId });
  me = await admin.req('GET', '/api/me');
  assert.equal(me.acting, true);
  assert.equal(me.studio.name, 'Estudio Sur');
  assert.equal((await admin.req('GET', '/api/jobs')).length, 1);
  await admin.req('POST', '/api/jobs');
  assert.equal((await olga.req('GET', '/api/jobs')).length, 2);
  await admin.req('POST', '/api/admin/act', { studioId: null });
  me = await admin.req('GET', '/api/me');
  assert.equal(me.acting, false);
  assert.equal((await admin.req('GET', '/api/jobs')).length, 0, 'su espacio de prueba está aparte');

  // Plan: lo cambia el admin.
  assert.equal((await admin.req('PUT', `/api/admin/studios/${studioId}`, { plan: 'estudio' })).plan, 'estudio');

  // Restablecer contraseña: cierra sesiones y vuelve a pedir cambio.
  const mia = await login('mia@sur.test', member.credentials.password);
  const reset = await admin.req('POST', `/api/admin/users/${users[1].id}/reset`, {});
  await assert.rejects(mia.req('GET', '/api/jobs'), /sesión terminó/);
  await assert.rejects(login('mia@sur.test', member.credentials.password), /no coinciden/);
  const mia2 = await login('mia@sur.test', reset.credentials.password);
  assert.equal((await mia2.req('GET', '/api/me')).user.mustChange, true);

  // La titular suma gente desde Equipo: también con contraseña temporal.
  const fromTeam = await olga.req('POST', '/api/team', { name: 'Leo', email: 'leo@sur.test' });
  assert.match(fromTeam.credentials.password, /^\w{4}-\w{4}-\w{4}$/);

  // Sacarle el tilde "Habilitado": puede entrar y ver, pero no procesar.
  await admin.req('PUT', `/api/admin/studios/${studioId}`, { active: false });
  const olga2 = await login('olga@sur.test', 'olga-clave-1');
  assert.equal((await olga2.req('GET', '/api/me')).studio.enabled, false);
  assert.equal((await olga2.req('GET', '/api/jobs')).length, 2);
  await assert.rejects(olga2.req('POST', '/api/jobs'), /no está habilitado/);
  await admin.req('PUT', `/api/admin/studios/${studioId}`, { active: true });
  await olga2.req('POST', '/api/jobs');

  // Recuperar el acceso del admin desde la consola.
  const again = ensureAdmin('admin@folio.test', 'Admin Folio');
  assert.equal(again.created, false);
  await assert.rejects(admin.req('GET', '/api/admin/studios'), /sesión terminó/);
  await login('admin@folio.test', again.password!);
  assert.throws(() => ensureAdmin('olga@sur.test', 'x'), /usuario de un estudio/);
});
