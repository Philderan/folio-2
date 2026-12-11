import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { dataDir } from './config.js';

export const db = new DatabaseSync(process.env.FOLIO_DB === ':memory:' ? ':memory:' : path.join(dataDir, 'folio.sqlite'));
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');

db.exec(`
CREATE TABLE IF NOT EXISTS studios (id TEXT PRIMARY KEY, name TEXT NOT NULL, plan TEXT NOT NULL, created TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, studio_id TEXT NOT NULL REFERENCES studios(id), name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE, password TEXT NOT NULL, role TEXT NOT NULL, created TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS clients (id TEXT PRIMARY KEY, studio_id TEXT NOT NULL, name TEXT NOT NULL, cuit TEXT, created TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS accounts (id TEXT PRIMARY KEY, studio_id TEXT NOT NULL, client_id TEXT NOT NULL, bank_key TEXT NOT NULL,
  bank_name TEXT NOT NULL, number TEXT NOT NULL, currency TEXT NOT NULL, created TEXT NOT NULL, UNIQUE(studio_id, bank_key, number));
CREATE TABLE IF NOT EXISTS templates (id TEXT PRIMARY KEY, studio_id TEXT NOT NULL, client_id TEXT, bank_key TEXT NOT NULL,
  bank_name TEXT NOT NULL, currency TEXT NOT NULL, name TEXT NOT NULL, file TEXT NOT NULL, structure TEXT NOT NULL, created TEXT NOT NULL);
-- Conocimiento compartido entre estudios: cómo se lee cada banco y qué tipo de concepto es cada texto genérico.
CREATE TABLE IF NOT EXISTS bank_profiles (bank_key TEXT PRIMARY KEY, bank_name TEXT NOT NULL, profile TEXT NOT NULL, uses INTEGER NOT NULL DEFAULT 0, updated TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS concept_types (bank_key TEXT NOT NULL, concept_key TEXT NOT NULL, type TEXT NOT NULL, updated TEXT NOT NULL,
  PRIMARY KEY (bank_key, concept_key));
-- Conocimiento de cada estudio. client_id = '' significa regla de todo el estudio.
CREATE TABLE IF NOT EXISTS rules (studio_id TEXT NOT NULL, client_id TEXT NOT NULL, concept_key TEXT NOT NULL, side TEXT NOT NULL,
  column_label TEXT NOT NULL, source TEXT NOT NULL, example TEXT NOT NULL DEFAULT '', hits INTEGER NOT NULL DEFAULT 1, updated TEXT NOT NULL,
  PRIMARY KEY (studio_id, client_id, concept_key, side));
CREATE TABLE IF NOT EXISTS type_map (studio_id TEXT NOT NULL, type TEXT NOT NULL, side TEXT NOT NULL, column_label TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 1, PRIMARY KEY (studio_id, type, side, column_label));
CREATE TABLE IF NOT EXISTS jobs (id TEXT PRIMARY KEY, studio_id TEXT NOT NULL, user_id TEXT NOT NULL, client_id TEXT, title TEXT NOT NULL,
  status TEXT NOT NULL, data TEXT NOT NULL, created TEXT NOT NULL, updated TEXT NOT NULL, downloaded TEXT);
CREATE TABLE IF NOT EXISTS messages (id TEXT PRIMARY KEY, job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE, role TEXT NOT NULL,
  kind TEXT NOT NULL, text TEXT NOT NULL, data TEXT, created TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS ai_usage (id TEXT PRIMARY KEY, studio_id TEXT, job_id TEXT, operation TEXT NOT NULL, mode TEXT NOT NULL,
  model TEXT NOT NULL, input_tokens INTEGER NOT NULL, output_tokens INTEGER NOT NULL, cost_usd REAL NOT NULL, month TEXT NOT NULL, created TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS statement_usage (studio_id TEXT NOT NULL, account_id TEXT NOT NULL, period TEXT NOT NULL, year TEXT NOT NULL,
  month TEXT NOT NULL, created TEXT NOT NULL, PRIMARY KEY (studio_id, account_id, period));
`);

// Migraciones simples para bases ya creadas.
function addColumn(table: string, column: string, definition: string) {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  if (!columns.some(c => c.name === column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
}
addColumn('users', 'must_change', 'INTEGER NOT NULL DEFAULT 0');
addColumn('users', 'last_login', 'TEXT');
addColumn('sessions', 'acting_studio_id', 'TEXT');
addColumn('studios', 'active', 'INTEGER NOT NULL DEFAULT 1');

/** Estudio interno de los administradores de Folio (no se lista ni se cobra; sirve de espacio de prueba). */
export const ADMIN_STUDIO = 'folio-admin';

export const id = () => randomUUID();
export const now = () => new Date().toISOString();
export const month = (date = new Date()) => date.toISOString().slice(0, 7);

type Row = Record<string, unknown>;
export const one = <T = Row>(sql: string, ...params: unknown[]) =>
  db.prepare(sql).get(...(params as never[])) as T | undefined;
export const all = <T = Row>(sql: string, ...params: unknown[]) =>
  db.prepare(sql).all(...(params as never[])) as T[];
export const run = (sql: string, ...params: unknown[]) => db.prepare(sql).run(...(params as never[]));
export function tx<T>(fn: () => T): T {
  db.exec('BEGIN');
  try { const result = fn(); db.exec('COMMIT'); return result; } catch (error) { db.exec('ROLLBACK'); throw error; }
}
