import { aiMode, costOf, ai } from '../config.js';
import { all, id, month, now, one, run } from '../db.js';
import { planById } from '../../shared/plans.js';
import { localEngine } from './local.js';
import { openaiEngine } from './openai.js';
import type { AIEngine, AIResult } from './types.js';

export type AIContext = { studioId: string | null; jobId: string | null; notes: string[] };

export function studioSpend(studioId: string, m = month()) {
  return one<{ total: number }>("SELECT COALESCE(SUM(cost_usd),0) AS total FROM ai_usage WHERE studio_id = ? AND month = ? AND mode = 'openai'", studioId, m)!.total;
}

function engineFor(ctx: AIContext): AIEngine {
  if (aiMode() !== 'openai') return localEngine;
  if (ctx.studioId) {
    const studio = one<{ plan: string }>('SELECT plan FROM studios WHERE id = ?', ctx.studioId);
    if (studio && studioSpend(ctx.studioId) >= planById(studio.plan).aiBudgetUsd) {
      ctx.notes.push('Este mes se alcanzó el tope de IA del plan: usé el motor local.');
      return localEngine;
    }
  }
  return openaiEngine;
}

/** Ejecuta una operación de IA, registra tokens y costo, y cae al motor local si la IA falla. */
export async function useAI<T>(ctx: AIContext, operation: string, fn: (engine: AIEngine) => Promise<AIResult<T>>): Promise<T> {
  let engine = engineFor(ctx);
  let output: AIResult<T>;
  try {
    output = await fn(engine);
  } catch (error) {
    if (engine.mode === 'local') throw error;
    console.error(`[ia] ${operation}:`, (error as Error).message);
    ctx.notes.push('La IA no respondió; seguí con el motor local.');
    engine = localEngine;
    output = await fn(engine);
  }
  run('INSERT INTO ai_usage(id, studio_id, job_id, operation, mode, model, input_tokens, output_tokens, cost_usd, month, created) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
    id(), ctx.studioId, ctx.jobId, operation, engine.mode, engine.mode === 'openai' ? ai.model : 'local', output.usage.input, output.usage.output,
    costOf(output.usage.input, output.usage.output), month(), now());
  return output.result;
}

export function jobCost(jobId: string) {
  return all<{ cost: number }>('SELECT cost_usd AS cost FROM ai_usage WHERE job_id = ?', jobId).reduce((s, r) => s + r.cost, 0);
}
