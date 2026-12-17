import express, { type Request, type Response, type NextFunction } from 'express';
import cookieParser from 'cookie-parser';
import multer from 'multer';
import path from 'node:path';
import fs from 'node:fs';
import { addMember, changePassword, loadUser, login, logout, requireEnabled, requireUser, signup } from './auth.js';
import { adminRoutes } from './admin.js';
import { HttpError } from './errors.js';
import { all, month, one, run } from './db.js';
import { plans, planById, isPlan } from '../shared/plans.js';
import { addFiles, answer, chat, createJob, deleteJob, download, listJobs, movements, setColumnSide, useStudioTemplate, view } from './jobs.js';
import { studioSpend } from './ai/index.js';
import { aiMode, ai, signupOpen, signupMode, contact } from './config.js';
import type { ClientView, Me, PublicConfig, UsageView } from '../shared/types.js';
import type { SessionUser } from './auth.js';

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 25 * 1024 * 1024, files: 60 } });
type Handler = (req: Request, res: Response) => unknown;
const route = (fn: Handler) => async (req: Request, res: Response, next: NextFunction) => {
  try { const out = await fn(req, res); if (out !== undefined && !res.headersSent) res.json(out); } catch (error) { next(error); }
};
// multer entrega los nombres en latin1.
const fixName = (name: string) => Buffer.from(name, 'latin1').toString('utf8');

function me(user: SessionUser): Me {
  const s = one<{ name: string; plan: string }>('SELECT name, plan FROM studios WHERE id = ?', user.studio_id)!;
  return {
    user: { id: user.id, name: user.name, email: user.email, role: user.role, admin: user.admin, mustChange: user.mustChange },
    studio: { id: user.studio_id, name: s.name, plan: planById(s.plan), enabled: user.enabled },
    usage: { statementsThisYear: statementsThisYear(user.studio_id), aiUsdThisMonth: studioSpend(user.studio_id) },
    acting: user.acting,
  };
}
const statementsThisYear = (studioId: string) =>
  one<{ n: number }>('SELECT COUNT(*) AS n FROM statement_usage WHERE studio_id = ? AND year = ?', studioId, String(new Date().getFullYear()))!.n;

export function createApp() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());
  app.use(loadUser);

  app.get('/api/plans', route(() => plans));
  app.post('/api/signup', route((req, res) => { signup(res, req.body); return { ok: true }; }));
  app.post('/api/login', route((req, res) => { login(res, req.body); return { ok: true }; }));
  app.post('/api/logout', route((req, res) => { logout(req, res); return { ok: true }; }));
  app.get('/api/me', route(req => (req.user ? me(req.user) : { user: null })));
  app.get('/api/config', route((): PublicConfig => ({ signupOpen, contact })));
  app.post('/api/password', route(req => { changePassword(req, req.body || {}); return me({ ...req.user!, mustChange: false }); }));
  adminRoutes(app, route);

  app.get('/api/team', route(req => {
    const user = requireUser(req);
    return all('SELECT id, name, email, role, created FROM users WHERE studio_id = ? ORDER BY created', user.studio_id);
  }));
  app.post('/api/team', route(req => ({ credentials: addMember(requireUser(req), req.body || {}) })));
  app.put('/api/studio/plan', route(req => {
    const user = requireUser(req);
    if (user.role !== 'owner') throw new HttpError(403, 'Solo la persona titular puede cambiar el plan.');
    if (signupMode !== 'open' && !user.admin) throw new HttpError(403, 'Para cambiar de plan escribinos: lo activamos nosotros mientras no haya cobro en línea.');
    if (!isPlan(req.body?.plan)) throw new HttpError(400, 'Plan inválido.');
    run('UPDATE studios SET plan = ? WHERE id = ?', req.body.plan, user.studio_id);
    return me(user);
  }));

  app.get('/api/usage', route(req => {
    const user = requireUser(req);
    const studio = one<{ plan: string }>('SELECT plan FROM studios WHERE id = ?', user.studio_id)!;
    const m = month();
    const byOperation = all<{ operation: string; calls: number; inputTokens: number; outputTokens: number; costUsd: number }>(
      `SELECT operation, COUNT(*) AS calls, SUM(input_tokens) AS inputTokens, SUM(output_tokens) AS outputTokens, SUM(cost_usd) AS costUsd
       FROM ai_usage WHERE studio_id = ? AND month = ? GROUP BY operation ORDER BY costUsd DESC`, user.studio_id, m);
    const statementsThisMonth = one<{ n: number }>('SELECT COUNT(*) AS n FROM statement_usage WHERE studio_id = ? AND substr(created, 1, 7) = ?', user.studio_id, m)!.n;
    const total = byOperation.reduce((s, o) => s + o.costUsd, 0);
    const result: UsageView = {
      month: m, plan: planById(studio.plan), statementsThisYear: statementsThisYear(user.studio_id), aiUsdThisMonth: total,
      aiMode: aiMode(), model: aiMode() === 'openai' ? ai.model : 'motor local',
      prices: { inputPerMillion: ai.inputPerMillion, outputPerMillion: ai.outputPerMillion },
      byOperation, statementsThisMonth, costPerStatement: statementsThisMonth ? total / statementsThisMonth : null,
    };
    return result;
  }));

  app.get('/api/clients', route(req => {
    const user = requireUser(req);
    const clients = all<{ id: string; name: string; cuit: string | null }>('SELECT id, name, cuit FROM clients WHERE studio_id = ? ORDER BY name', user.studio_id);
    return clients.map((c): ClientView => ({
      ...c,
      accounts: all<{ bankName: string; number: string; currency: 'ARS' | 'USD' }>('SELECT bank_name AS bankName, number, currency FROM accounts WHERE client_id = ? ORDER BY bank_name', c.id),
      templates: all<{ id: string; name: string; bankName: string; currency: 'ARS' | 'USD' }>('SELECT id, name, bank_name AS bankName, currency FROM templates WHERE client_id = ? ORDER BY created DESC', c.id),
      rules: one<{ n: number }>('SELECT COUNT(*) AS n FROM rules WHERE studio_id = ? AND client_id = ?', user.studio_id, c.id)!.n,
      lastJob: one<{ id: string; updated: string }>('SELECT id, updated FROM jobs WHERE client_id = ? ORDER BY updated DESC', c.id) || null,
    }));
  }));

  app.get('/api/jobs', route(req => listJobs(requireUser(req))));
  app.post('/api/jobs', route(req => { const user = requireEnabled(req); return view(user, createJob(user)); }));
  app.get('/api/jobs/:id', route(req => view(requireUser(req), String(req.params.id))));
  app.delete('/api/jobs/:id', route(req => { deleteJob(requireUser(req), String(req.params.id)); return { ok: true }; }));
  app.post('/api/jobs/:id/files', upload.array('files'), route(req => {
    const files = ((req.files as Express.Multer.File[]) || []).map(f => ({ originalname: fixName(f.originalname), buffer: f.buffer }));
    return addFiles(requireEnabled(req), String(req.params.id), files, req.query.groupId ? String(req.query.groupId) : undefined);
  }));
  app.post('/api/jobs/:id/answers', route(req => answer(requireEnabled(req), String(req.params.id), Array.isArray(req.body?.answers) ? req.body.answers : [])));
  app.post('/api/jobs/:id/chat', route(req => chat(requireEnabled(req), String(req.params.id), String(req.body?.message || ''))));
  app.post('/api/jobs/:id/groups/:groupId/template', route(req => useStudioTemplate(requireEnabled(req), String(req.params.id), String(req.params.groupId), String(req.body?.templateId || ''))));
  app.put('/api/jobs/:id/groups/:groupId/columns/:col', route(req => setColumnSide(requireEnabled(req), String(req.params.id), String(req.params.groupId), String(req.params.col), req.body?.side === 'credit' ? 'credit' : 'debit')));
  app.get('/api/jobs/:id/groups/:groupId/movements', route(req => movements(requireUser(req), String(req.params.id), String(req.params.groupId))));
  app.get('/api/jobs/:id/groups/:groupId/download', route(async (req, res) => {
    const file = await download(requireEnabled(req), String(req.params.id), String(req.params.groupId));
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}`);
    res.end(file.buffer);
  }));

  app.use('/api', (_req, _res, next) => next(new HttpError(404, 'Ruta inexistente.')));

  const dist = path.resolve('dist');
  if (fs.existsSync(dist)) {
    app.use(express.static(dist));
    app.get(/^(?!\/api).*/, (_req, res) => res.sendFile(path.join(dist, 'index.html')));
  }

  app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (error instanceof HttpError) return res.status(error.status).json({ error: error.message });
    if (error instanceof multer.MulterError) return res.status(400).json({ error: error.code === 'LIMIT_FILE_SIZE' ? 'Cada archivo puede pesar hasta 25 MB.' : 'No pude recibir los archivos.' });
    console.error(error);
    res.status(500).json({ error: 'Algo salió mal en el servidor. Probá de nuevo.' });
  });
  return app;
}
