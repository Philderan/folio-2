import './env.js';
import path from 'node:path';
import fs from 'node:fs';

export const dataDir = path.resolve(process.env.FOLIO_DATA_DIR || './data');
fs.mkdirSync(path.join(dataDir, 'templates'), { recursive: true });

export const port = Number(process.env.PORT || 3000);
export const retentionHours = Number(process.env.FOLIO_RETENTION_HOURS || 72);

export const ai = {
  key: process.env.OPENAI_API_KEY || '',
  model: process.env.OPENAI_MODEL || 'gpt-5.4-mini-2026-03-17',
  inputPerMillion: Number(process.env.OPENAI_INPUT_USD_PER_MILLION || 0.75),
  outputPerMillion: Number(process.env.OPENAI_OUTPUT_USD_PER_MILLION || 4.5),
  forceLocal: process.env.FOLIO_AI === 'local',
};
export const aiMode = (): 'openai' | 'local' => (ai.key && !ai.forceLocal ? 'openai' : 'local');
export const costOf = (input: number, output: number) =>
  (input * ai.inputPerMillion + output * ai.outputPerMillion) / 1_000_000;

/**
 * Alta de estudios desde la web ("Registrarte"):
 * - approval (por defecto): cualquiera crea su estudio y entra, pero no procesa hasta que el administrador lo habilita;
 * - open: queda habilitado al registrarse (pruebas y desarrollo);
 * - closed: sin registro; los estudios los crea el administrador.
 */
export const signupMode: 'approval' | 'open' | 'closed' =
  process.env.FOLIO_SIGNUP === 'open' || process.env.FOLIO_SIGNUP === 'closed' ? process.env.FOLIO_SIGNUP : 'approval';
export const signupOpen = signupMode !== 'closed';
/** Contacto que se muestra para pedir acceso (correo o enlace de WhatsApp). */
export const contact = process.env.FOLIO_CONTACT || '';
