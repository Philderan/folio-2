import type { Plan, PlanId } from './types.js';

export const plans: Plan[] = [
  { id: 'starter', name: 'Starter', priceUsd: 100, statementsPerYear: 2000, users: 3, aiBudgetUsd: 25 },
  { id: 'estudio', name: 'Estudio', priceUsd: 220, statementsPerYear: 6000, users: 10, aiBudgetUsd: 60, highlight: true },
  { id: 'grande', name: 'Grande', priceUsd: 450, statementsPerYear: 15000, users: null, aiBudgetUsd: 140 },
];
export const planById = (id: string): Plan => plans.find(p => p.id === id) || plans[0];
export const isPlan = (id: unknown): id is PlanId => plans.some(p => p.id === id);
