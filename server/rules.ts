// Memoria en tres niveles: cliente → estudio → banco (tipos neutros compartidos).
import { all, now, one, run } from './db.js';
import { conceptKey, guessType, similarity, typeById } from '../shared/concepts.js';
import type { Side, Suggestion } from '../shared/types.js';
import { validDest } from '../shared/dest.js';
import type { LearnedEntry } from './excel/template.js';

export type Rule = { client_id: string; concept_key: string; side: Side; column_label: string; source: string; example: string; hits: number };

export function rulesFor(studioId: string, clientId: string): { client: Map<string, Rule>; studio: Map<string, Rule> } {
  const rows = all<Rule>('SELECT client_id, concept_key, side, column_label, source, example, hits FROM rules WHERE studio_id = ? AND client_id IN (?, ?)', studioId, clientId, '');
  const client = new Map<string, Rule>(), studio = new Map<string, Rule>();
  for (const r of rows) (r.client_id ? client : studio).set(`${r.concept_key}|${r.side}`, r);
  return { client, studio };
}

export function saveRule(studioId: string, clientId: string, key: string, side: Side, label: string, source: string, example: string) {
  run(`INSERT INTO rules(studio_id, client_id, concept_key, side, column_label, source, example, hits, updated) VALUES (?,?,?,?,?,?,?,1,?)
       ON CONFLICT(studio_id, client_id, concept_key, side) DO UPDATE SET column_label = excluded.column_label, source = excluded.source,
       example = excluded.example, hits = CASE WHEN rules.column_label = excluded.column_label THEN rules.hits + 1 ELSE 1 END, updated = excluded.updated`,
    studioId, clientId, key, side, label, source, example.slice(0, 120), now());
}

function bumpTypeMap(studioId: string, type: string, side: Side, label: string, by = 1) {
  run(`INSERT INTO type_map(studio_id, type, side, column_label, count) VALUES (?,?,?,?,?)
       ON CONFLICT(studio_id, type, side, column_label) DO UPDATE SET count = count + excluded.count`, studioId, type, side, label, by);
}

/** Lo que el estudio hizo el año pasado con este cliente queda como reglas del cliente. */
export function learnEntries(studioId: string, clientId: string, entries: LearnedEntry[]): number {
  const byConcept = new Map<string, LearnedEntry[]>();
  for (const e of entries) byConcept.set(`${e.key}|${e.side}`, [...(byConcept.get(`${e.key}|${e.side}`) || []), e]);
  let saved = 0;
  for (const options of byConcept.values()) {
    const total = options.reduce((s, o) => s + o.count, 0);
    const best = options.sort((a, b) => b.count - a.count)[0];
    if (best.count / total < 0.75) continue; // el estudio lo usó en columnas distintas: mejor preguntar
    saveRule(studioId, clientId, best.key, best.side, best.label, 'excel', best.text);
    const type = guessType(best.text, best.side);
    if (type.generic) {
      bumpTypeMap(studioId, type.id, best.side, best.label, 1);
      if (!one('SELECT 1 FROM rules WHERE studio_id = ? AND client_id = ? AND concept_key = ? AND side = ?', studioId, '', best.key, best.side)) {
        saveRule(studioId, '', best.key, best.side, best.label, 'excel', best.text);
      }
    }
    saved++;
  }
  return saved;
}

/** Una respuesta de la empleada: se guarda para el cliente y, si el concepto es genérico, para todo el estudio y el banco. */
export function learnAnswer(studioId: string, clientId: string, bankKey: string, text: string, side: Side, label: string, aiType?: string) {
  const key = conceptKey(text);
  saveRule(studioId, clientId, key, side, label, 'usuario', text);
  const type = (aiType && typeById(aiType)) || guessType(text, side);
  if (type.generic) {
    saveRule(studioId, '', key, side, label, 'usuario', text);
    bumpTypeMap(studioId, type.id, side, label);
    if (!/CUIT\d/.test(key)) {
      run(`INSERT INTO concept_types(bank_key, concept_key, type, updated) VALUES (?,?,?,?)
           ON CONFLICT(bank_key, concept_key) DO UPDATE SET type = excluded.type, updated = excluded.updated`, bankKey, key, type.id, now());
    }
  }
}

/** Regla por tipo para un cliente: por ejemplo, "las transferencias de terceros que recibe van a Cobros por Ventas". */
export const typeRuleKey = (typeId: string) => `@tipo:${typeId}`;
export function learnTypeAnswer(studioId: string, clientId: string, typeId: string, side: Side, dest: string, example: string) {
  saveRule(studioId, clientId, typeRuleKey(typeId), side, dest, 'usuario', example);
  if (typeById(typeId)?.generic) bumpTypeMap(studioId, typeId, side, dest);
}

/** Sugerencia sin IA: tipo neutro del banco + cómo lo usa el estudio, o un concepto parecido del cliente. */
export function suggestLocally(studioId: string, bankKey: string, key: string, text: string, side: Side, labels: Set<string>, clientRules: Map<string, Rule>): Suggestion | null {
  const shared = one<{ type: string }>('SELECT type FROM concept_types WHERE bank_key = ? AND concept_key = ?', bankKey, key);
  if (shared) {
    const map = all<{ column_label: string; count: number }>('SELECT column_label, count FROM type_map WHERE studio_id = ? AND type = ? AND side = ? ORDER BY count DESC', studioId, shared.type, side)
      .find(m => validDest(labels, m.column_label));
    if (map) return { column: map.column_label, source: 'tipo', confidence: 0.8, reason: `${typeById(shared.type)?.label || shared.type}: el estudio lo carga en ${map.column_label}` };
  }
  const guessed = guessType(text, side);
  if (guessed.generic) {
    const map = all<{ column_label: string; count: number }>('SELECT column_label, count FROM type_map WHERE studio_id = ? AND type = ? AND side = ? ORDER BY count DESC', studioId, guessed.id, side)
      .find(m => validDest(labels, m.column_label));
    if (map) return { column: map.column_label, source: 'tipo', confidence: 0.65, reason: `${guessed.label}: el estudio lo carga en ${map.column_label}` };
  }
  let best: { rule: Rule; score: number } | null = null;
  for (const rule of clientRules.values()) {
    if (rule.side !== side || rule.concept_key.startsWith('@') || !validDest(labels, rule.column_label)) continue;
    const score = similarity(key, rule.concept_key);
    if (score >= 0.6 && (!best || score > best.score)) best = { rule, score };
  }
  if (best) return { column: best.rule.column_label, source: 'parecido', confidence: Math.min(0.75, best.score), reason: `Parecido a "${best.rule.example}"` };
  return null;
}
