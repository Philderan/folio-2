import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { one, run, id, now, tx, all } from './db.js';
import { isPlan, planById } from '../shared/plans.js';
import { HttpError } from './errors.js';

export type SessionUser = { id: string; name: string; email: string; role: 'owner' | 'member'; studio_id: string };
declare global { namespace Express { interface Request { user?: SessionUser } } }

const COOKIE = 'folio_session';
const hash = (password: string) => {
  const salt = randomBytes(16).toString('hex');
  return salt + ':' + scryptSync(password, salt, 32).toString('hex');
};
const verify = (password: string, stored: string) => {
  const [salt, key] = stored.split(':');
  const candidate = scryptSync(password, salt, 32);
  return timingSafeEqual(candidate, Buffer.from(key, 'hex'));
};
const cleanEmail = (email: unknown) => String(email || '').trim().toLowerCase();
const checkPassword = (password: unknown) => {
  if (typeof password !== 'string' || password.length < 8) throw new HttpError(400, 'La contraseña debe tener al menos 8 caracteres.');
};

function startSession(res: Response, userId: string) {
  const token = randomBytes(32).toString('hex');
  const expires = new Date(Date.now() + 30 * 864e5).toISOString();
  run('INSERT INTO sessions(token, user_id, expires) VALUES (?,?,?)', token, userId, expires);
  res.cookie(COOKIE, token, { httpOnly: true, sameSite: 'lax', expires: new Date(expires) });
}

export function signup(res: Response, body: Record<string, unknown>) {
  const studioName = String(body.studioName || '').trim();
  const name = String(body.name || '').trim();
  const email = cleanEmail(body.email);
  if (!studioName || !name || !/^\S+@\S+\.\S+$/.test(email)) throw new HttpError(400, 'Completá el estudio, tu nombre y un correo válido.');
  checkPassword(body.password);
  if (!isPlan(body.plan)) throw new HttpError(400, 'Elegí un plan.');
  if (one('SELECT id FROM users WHERE email = ?', email)) throw new HttpError(409, 'Ya existe una cuenta con ese correo. Ingresá con tu contraseña.');
  const userId = id();
  tx(() => {
    const studioId = id();
    run('INSERT INTO studios(id, name, plan, created) VALUES (?,?,?,?)', studioId, studioName, body.plan, now());
    run('INSERT INTO users(id, studio_id, name, email, password, role, created) VALUES (?,?,?,?,?,?,?)',
      userId, studioId, name, email, hash(String(body.password)), 'owner', now());
  });
  startSession(res, userId);
}

export function login(res: Response, body: Record<string, unknown>) {
  const user = one<{ id: string; password: string }>('SELECT id, password FROM users WHERE email = ?', cleanEmail(body.email));
  if (!user || !verify(String(body.password || ''), user.password)) throw new HttpError(401, 'El correo o la contraseña no coinciden.');
  startSession(res, user.id);
}

export function logout(req: Request, res: Response) {
  const token = req.cookies?.[COOKIE];
  if (token) run('DELETE FROM sessions WHERE token = ?', token);
  res.clearCookie(COOKIE);
}

export function loadUser(req: Request, _res: Response, next: NextFunction) {
  const token = req.cookies?.[COOKIE];
  if (token) {
    req.user = one<SessionUser>(`SELECT u.id, u.name, u.email, u.role, u.studio_id FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token = ? AND s.expires > ?`, token, now());
  }
  next();
}

export function requireUser(req: Request) {
  if (!req.user) throw new HttpError(401, 'Tu sesión terminó. Ingresá de nuevo.');
  return req.user;
}

export function addMember(owner: SessionUser, body: Record<string, unknown>) {
  if (owner.role !== 'owner') throw new HttpError(403, 'Solo la persona titular del estudio puede sumar usuarios.');
  const studio = one<{ plan: string }>('SELECT plan FROM studios WHERE id = ?', owner.studio_id)!;
  const plan = planById(studio.plan);
  const count = all('SELECT id FROM users WHERE studio_id = ?', owner.studio_id).length;
  if (plan.users !== null && count >= plan.users) throw new HttpError(402, `Tu plan ${plan.name} incluye ${plan.users} usuarios. Cambiá de plan para sumar más.`);
  const name = String(body.name || '').trim();
  const email = cleanEmail(body.email);
  if (!name || !/^\S+@\S+\.\S+$/.test(email)) throw new HttpError(400, 'Completá el nombre y un correo válido.');
  checkPassword(body.password);
  if (one('SELECT id FROM users WHERE email = ?', email)) throw new HttpError(409, 'Ese correo ya tiene una cuenta.');
  run('INSERT INTO users(id, studio_id, name, email, password, role, created) VALUES (?,?,?,?,?,?,?)',
    id(), owner.studio_id, name, email, hash(String(body.password)), 'member', now());
}
