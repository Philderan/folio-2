// Panel del administrador de Folio: estudios, usuarios y "entrar como estudio" para probar.
import type { Express, Request } from 'express';
import { all, id, now, one, run, tx, month, ADMIN_STUDIO } from './db.js';
import { createUser, requireAdmin, resetPassword, setActingStudio } from './auth.js';
import { HttpError } from './errors.js';
import { isPlan } from '../shared/plans.js';
import type { AdminStudio, AdminUser, Credentials } from '../shared/types.js';

type Route = (fn: (req: Request) => unknown) => (req: Request, res: import('express').Response, next: import('express').NextFunction) => void;

function studioRow(studioId: string): AdminStudio {
  const s = one<{ id: string; name: string; plan: string; active: number; created: string }>('SELECT id, name, plan, active, created FROM studios WHERE id = ?', studioId);
  if (!s || s.id === ADMIN_STUDIO) throw new HttpError(404, 'No encontré ese estudio.');
  const count = (sql: string, ...p: unknown[]) => one<{ n: number }>(sql, ...p)!.n;
  return {
    id: s.id, name: s.name, plan: s.plan as AdminStudio['plan'], active: !!s.active, created: s.created,
    users: count('SELECT COUNT(*) AS n FROM users WHERE studio_id = ?', s.id),
    clients: count('SELECT COUNT(*) AS n FROM clients WHERE studio_id = ?', s.id),
    statementsThisYear: count('SELECT COUNT(*) AS n FROM statement_usage WHERE studio_id = ? AND year = ?', s.id, String(new Date().getFullYear())),
    aiUsdThisMonth: one<{ n: number | null }>('SELECT SUM(cost_usd) AS n FROM ai_usage WHERE studio_id = ? AND month = ?', s.id, month())!.n || 0,
    lastActivity: one<{ t: string | null }>('SELECT MAX(updated) AS t FROM jobs WHERE studio_id = ?', s.id)!.t,
  };
}

export function adminRoutes(app: Express, route: Route) {
  app.get('/api/admin/studios', route(req => {
    requireAdmin(req);
    return all<{ id: string }>('SELECT id FROM studios WHERE id <> ? ORDER BY created DESC', ADMIN_STUDIO).map(s => studioRow(s.id));
  }));

  app.post('/api/admin/studios', route(req => {
    requireAdmin(req);
    const name = String(req.body?.name || '').trim();
    if (!name) throw new HttpError(400, 'Poné el nombre del estudio.');
    if (!isPlan(req.body?.plan)) throw new HttpError(400, 'Elegí un plan.');
    const studioId = id();
    const owner = tx(() => {
      run('INSERT INTO studios(id, name, plan, created) VALUES (?,?,?,?)', studioId, name, req.body.plan, now());
      return createUser(studioId, req.body?.owner || {}, 'owner');
    });
    const credentials: Credentials = { email: owner.email, password: owner.password };
    return { studio: studioRow(studioId), credentials };
  }));

  app.put('/api/admin/studios/:id', route(req => {
    requireAdmin(req);
    const studio = studioRow(String(req.params.id));
    if (req.body?.plan !== undefined) {
      if (!isPlan(req.body.plan)) throw new HttpError(400, 'Plan inválido.');
      run('UPDATE studios SET plan = ? WHERE id = ?', req.body.plan, studio.id);
    }
    if (typeof req.body?.name === 'string' && req.body.name.trim()) run('UPDATE studios SET name = ? WHERE id = ?', req.body.name.trim(), studio.id);
    if (typeof req.body?.active === 'boolean') {
      run('UPDATE studios SET active = ? WHERE id = ?', req.body.active ? 1 : 0, studio.id);
      if (!req.body.active) run('DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE studio_id = ?)', studio.id);
    }
    return studioRow(studio.id);
  }));

  app.get('/api/admin/studios/:id/users', route(req => {
    requireAdmin(req);
    const studio = studioRow(String(req.params.id));
    return all<{ id: string; name: string; email: string; role: 'owner' | 'member'; must_change: number; last_login: string | null; created: string }>(
      'SELECT id, name, email, role, must_change, last_login, created FROM users WHERE studio_id = ? ORDER BY created', studio.id)
      .map((u): AdminUser => ({ id: u.id, name: u.name, email: u.email, role: u.role, mustChange: !!u.must_change, lastLogin: u.last_login, created: u.created }));
  }));

  app.post('/api/admin/studios/:id/users', route(req => {
    requireAdmin(req);
    const studio = studioRow(String(req.params.id));
    const role = req.body?.role === 'owner' ? 'owner' : 'member';
    const user = createUser(studio.id, req.body || {}, role);
    const credentials: Credentials = { email: user.email, password: user.password };
    return { credentials };
  }));

  app.post('/api/admin/users/:id/reset', route(req => {
    requireAdmin(req);
    const user = one<{ id: string; email: string; role: string }>('SELECT id, email, role FROM users WHERE id = ?', String(req.params.id));
    if (!user || user.role === 'admin') throw new HttpError(404, 'No encontré ese usuario.');
    const credentials: Credentials = { email: user.email, password: resetPassword(user.id) };
    return { credentials };
  }));

  app.delete('/api/admin/users/:id', route(req => {
    requireAdmin(req);
    const user = one<{ id: string; studio_id: string; role: string }>('SELECT id, studio_id, role FROM users WHERE id = ?', String(req.params.id));
    if (!user || user.role === 'admin') throw new HttpError(404, 'No encontré ese usuario.');
    if (user.role === 'owner' && one<{ n: number }>("SELECT COUNT(*) AS n FROM users WHERE studio_id = ? AND role = 'owner'", user.studio_id)!.n <= 1) {
      throw new HttpError(400, 'Es la única persona titular del estudio. Sumá otra titular antes de darla de baja.');
    }
    // Sus cargas quedan en el estudio; solo se quita el acceso.
    run('UPDATE jobs SET user_id = ? WHERE user_id = ?', 'baja', user.id);
    run('DELETE FROM users WHERE id = ?', user.id);
    return { ok: true };
  }));

  // "Entrar como" un estudio para probar con sus datos; "salir" vuelve al panel.
  app.post('/api/admin/act', route(req => {
    requireAdmin(req);
    const studioId = req.body?.studioId ? studioRow(String(req.body.studioId)).id : null;
    setActingStudio(req.sessionToken!, studioId);
    return { ok: true };
  }));
}
