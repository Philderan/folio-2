import { randomBytes, randomInt, scryptSync, timingSafeEqual } from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { one, run, id, now, tx, all, ADMIN_STUDIO } from './db.js';
import { isPlan, planById } from '../shared/plans.js';
import { HttpError } from './errors.js';
import { signupMode, signupOpen } from './config.js';

export type Role = 'owner' | 'member' | 'admin';
/**
 * Usuario de la sesión. Un administrador de Folio trabaja sobre su estudio interno o, si eligió
 * "Entrar como estudio", sobre ese estudio con permisos de titular (`acting`).
 */
export type SessionUser = { id: string; name: string; email: string; role: 'owner' | 'member'; studio_id: string; admin: boolean; acting: boolean; mustChange: boolean; enabled: boolean };
declare global { namespace Express { interface Request { user?: SessionUser; sessionToken?: string } } }

const COOKIE = 'folio_session';
export const hash = (password: string) => {
  const salt = randomBytes(16).toString('hex');
  return salt + ':' + scryptSync(password, salt, 32).toString('hex');
};
const verify = (password: string, stored: string) => {
  const [salt, key] = stored.split(':');
  const candidate = scryptSync(password, salt, 32);
  return timingSafeEqual(candidate, Buffer.from(key, 'hex'));
};
export const cleanEmail = (email: unknown) => String(email || '').trim().toLowerCase();
export const validEmail = (email: string) => /^\S+@\S+\.\S+$/.test(email);
export const checkPassword = (password: unknown) => {
  if (typeof password !== 'string' || password.length < 8) throw new HttpError(400, 'La contraseña debe tener al menos 8 caracteres.');
};
/** Contraseña temporal fácil de dictar: sin letras ni números que se confundan. */
export function tempPassword() {
  const chars = 'abcdefghjkmnpqrstuvwxyz23456789';
  const part = () => Array.from({ length: 4 }, () => chars[randomInt(chars.length)]).join('');
  return `${part()}-${part()}-${part()}`;
}

function startSession(res: Response, userId: string) {
  const token = randomBytes(32).toString('hex');
  const expires = new Date(Date.now() + 30 * 864e5).toISOString();
  run('INSERT INTO sessions(token, user_id, expires) VALUES (?,?,?)', token, userId, expires);
  run('UPDATE users SET last_login = ? WHERE id = ?', now(), userId);
  res.cookie(COOKIE, token, { httpOnly: true, sameSite: 'lax', expires: new Date(expires), secure: process.env.FOLIO_SECURE_COOKIE === '1' });
}

export function signup(res: Response, body: Record<string, unknown>) {
  if (!signupOpen) throw new HttpError(403, 'Por ahora el alta de estudios la hace el equipo de Folio. Escribinos para pedir acceso.');
  // Sin cobro en línea no se elige plan: arranca en Starter y el administrador lo cambia si hace falta.
  const plan = body.plan === undefined || body.plan === '' ? 'starter' : body.plan;
  const studioName = String(body.studioName || '').trim();
  const name = String(body.name || '').trim();
  const email = cleanEmail(body.email);
  if (!studioName || !name || !validEmail(email)) throw new HttpError(400, 'Completá el estudio, tu nombre y un correo válido.');
  checkPassword(body.password);
  if (!isPlan(plan)) throw new HttpError(400, 'Plan inválido.');
  if (one('SELECT id FROM users WHERE email = ?', email)) throw new HttpError(409, 'Ya existe una cuenta con ese correo. Ingresá con tu contraseña.');
  const userId = id();
  tx(() => {
    const studioId = id();
    run('INSERT INTO studios(id, name, plan, active, created) VALUES (?,?,?,?,?)', studioId, studioName, plan, signupMode === 'open' ? 1 : 0, now());
    run('INSERT INTO users(id, studio_id, name, email, password, role, created) VALUES (?,?,?,?,?,?,?)',
      userId, studioId, name, email, hash(String(body.password)), 'owner', now());
  });
  startSession(res, userId);
}

export function login(res: Response, body: Record<string, unknown>) {
  const user = one<{ id: string; password: string; studio_id: string; role: Role }>('SELECT id, password, studio_id, role FROM users WHERE email = ?', cleanEmail(body.email));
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
    const row = one<{ id: string; name: string; email: string; role: Role; studio_id: string; must_change: number; acting_studio_id: string | null; active: number }>(
      `SELECT u.id, u.name, u.email, u.role, u.studio_id, u.must_change, s.acting_studio_id, st.active FROM sessions s
       JOIN users u ON u.id = s.user_id JOIN studios st ON st.id = u.studio_id WHERE s.token = ? AND s.expires > ?`, token, now());
    if (row) {
      const admin = row.role === 'admin';
      const acting = admin && !!row.acting_studio_id && !!one('SELECT id FROM studios WHERE id = ?', row.acting_studio_id);
      req.user = {
        id: row.id, name: row.name, email: row.email, admin, acting, mustChange: !!row.must_change, enabled: admin || !!row.active,
        role: admin ? 'owner' : (row.role as 'owner' | 'member'),
        studio_id: acting ? row.acting_studio_id! : row.studio_id,
      };
      req.sessionToken = token;
    }
  }
  next();
}

export function requireUser(req: Request) {
  if (!req.user) throw new HttpError(401, 'Tu sesión terminó. Ingresá de nuevo.');
  if (req.user.mustChange) throw new HttpError(403, 'Antes de seguir, elegí tu propia contraseña.');
  return req.user;
}

/** Para procesar (subir, contestar, descargar) el estudio tiene que estar habilitado por el administrador. */
export function requireEnabled(req: Request) {
  const user = requireUser(req);
  if (!user.enabled) throw new HttpError(403, 'Tu estudio todavía no está habilitado para procesar resúmenes. Cuando el equipo de Folio lo habilite vas a poder subir PDF y Excel.');
  return user;
}

export function requireAdmin(req: Request) {
  const user = requireUser(req);
  if (!user.admin) throw new HttpError(403, 'Solo para administradores de Folio.');
  return user;
}

export function changePassword(req: Request, body: Record<string, unknown>) {
  const user = req.user;
  if (!user) throw new HttpError(401, 'Tu sesión terminó. Ingresá de nuevo.');
  const stored = one<{ password: string }>('SELECT password FROM users WHERE id = ?', user.id)!;
  if (!verify(String(body.current || ''), stored.password)) throw new HttpError(400, 'La contraseña actual no coincide.');
  checkPassword(body.next);
  if (body.next === body.current) throw new HttpError(400, 'Elegí una contraseña distinta de la actual.');
  run('UPDATE users SET password = ?, must_change = 0 WHERE id = ?', hash(String(body.next)), user.id);
  // Cierra las otras sesiones abiertas con la contraseña anterior.
  run('DELETE FROM sessions WHERE user_id = ? AND token <> ?', user.id, req.sessionToken || '');
}

/** Crea un usuario en un estudio. Si no se indica contraseña, genera una temporal. Siempre se cambia al primer ingreso. */
export function createUser(studioId: string, body: Record<string, unknown>, role: 'owner' | 'member', opts: { enforcePlan?: boolean } = {}) {
  const name = String(body.name || '').trim();
  const email = cleanEmail(body.email);
  if (!name || !validEmail(email)) throw new HttpError(400, 'Completá el nombre y un correo válido.');
  if (one('SELECT id FROM users WHERE email = ?', email)) throw new HttpError(409, 'Ese correo ya tiene una cuenta.');
  if (opts.enforcePlan) {
    const plan = planById(one<{ plan: string }>('SELECT plan FROM studios WHERE id = ?', studioId)!.plan);
    const count = all('SELECT id FROM users WHERE studio_id = ?', studioId).length;
    if (plan.users !== null && count >= plan.users) throw new HttpError(402, `El plan ${plan.name} incluye ${plan.users} usuarios. Hay que cambiar de plan para sumar más.`);
  }
  const given = typeof body.password === 'string' && body.password ? body.password : '';
  if (given) checkPassword(given);
  const password = given || tempPassword();
  const userId = id();
  run('INSERT INTO users(id, studio_id, name, email, password, role, must_change, created) VALUES (?,?,?,?,?,?,?,?)',
    userId, studioId, name, email, hash(password), role, 1, now());
  return { id: userId, email, password };
}

export function addMember(owner: SessionUser, body: Record<string, unknown>) {
  if (owner.role !== 'owner') throw new HttpError(403, 'Solo la persona titular del estudio puede sumar usuarios.');
  return createUser(owner.studio_id, body, 'member', { enforcePlan: !owner.admin });
}

export function resetPassword(userId: string) {
  const password = tempPassword();
  run('UPDATE users SET password = ?, must_change = 1 WHERE id = ?', hash(password), userId);
  run('DELETE FROM sessions WHERE user_id = ?', userId);
  return password;
}

/** Alta o recuperación de un administrador de Folio (desde la consola del servidor o desde FOLIO_ADMIN_*). */
export function ensureAdmin(email: string, name: string, password?: string, opts: { keepExisting?: boolean } = {}): { password: string | null; created: boolean } {
  const clean = cleanEmail(email);
  if (!validEmail(clean)) throw new Error('Correo inválido.');
  if (password) checkPassword(password);
  if (!one('SELECT id FROM studios WHERE id = ?', ADMIN_STUDIO)) {
    run('INSERT INTO studios(id, name, plan, created) VALUES (?,?,?,?)', ADMIN_STUDIO, 'Folio · pruebas del administrador', 'grande', now());
  }
  const existing = one<{ id: string; role: Role }>('SELECT id, role FROM users WHERE email = ?', clean);
  if (existing && existing.role !== 'admin') throw new Error('Ese correo ya es usuario de un estudio. Usá otro correo para el administrador.');
  if (existing && opts.keepExisting) return { password: null, created: false };
  const chosen = password || tempPassword();
  if (existing) {
    run('UPDATE users SET password = ?, must_change = ? WHERE id = ?', hash(chosen), password ? 0 : 1, existing.id);
    run('DELETE FROM sessions WHERE user_id = ?', existing.id);
    return { password: chosen, created: false };
  }
  run('INSERT INTO users(id, studio_id, name, email, password, role, must_change, created) VALUES (?,?,?,?,?,?,?,?)',
    id(), ADMIN_STUDIO, name || 'Administración', clean, hash(chosen), 'admin', password ? 0 : 1, now());
  return { password: chosen, created: true };
}

export function setActingStudio(token: string, studioId: string | null) {
  run('UPDATE sessions SET acting_studio_id = ? WHERE token = ?', studioId, token);
}
