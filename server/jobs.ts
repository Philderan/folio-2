// Circuito de una carga: PDF → lectura → cliente → modelo → clasificación → dudas → Excel.
import fs from 'node:fs';
import path from 'node:path';
import { all, id, now, one, run, tx } from './db.js';
import { dataDir, aiMode, ai, retentionHours } from './config.js';
import { HttpError } from './errors.js';
import { readPdf } from './pdf/reader.js';
import ExcelJS from 'exceljs';
import { analyzeTemplate, inferSides, learnFromWorkbook, learnLayout, loadWorkbook, makeModel, findIdentityCells, accountsInWorkbook, headerWords, sheetNamePattern } from './excel/template.js';
import { buildWorkbook, monthLabel, sheetNameFor, type OutputSheet } from './excel/output.js';
import { useAI, jobCost, type AIContext } from './ai/index.js';
import { learnAnswer, learnEntries, learnTypeAnswer, rulesFor, suggestLocally, typeRuleKey } from './rules.js';
import { conceptKey, guessType, typeById, type ConceptType } from '../shared/concepts.js';
import { destLabel, destText, makeDest, validDest } from '../shared/dest.js';
import { planById } from '../shared/plans.js';
import type { SessionUser } from './auth.js';
import type {
  Currency, GroupView, JobListItem, JobStatus, JobView, MessageView, MovementView, QuestionView, Side, Suggestion, TemplateColumn, TemplateStructure,
} from '../shared/types.js';

/** rate: para líneas de IVA, proporción sobre el gasto anterior del mismo día (0,105 o 0,21). */
type Movement = { id: string; date: string; description: string; debit: number; credit: number; key: string; side: Side; rate?: number | null };
type Statement = {
  id: string; fileName: string; bankKey: string; bankName: string; accountId: string; accountNumber: string; currency: Currency;
  periodFrom: string; periodTo: string; opening: number | null; closing: number | null; difference: number | null; movements: Movement[]; count: number;
  /** Período impreso en el resumen (puede cerrar, por ejemplo, el 28): define qué días del mes están cubiertos. */
  coverFrom?: string | null; coverTo?: string | null;
};
type Group = { id: string; bankKey: string; bankName: string; currency: Currency; templateId: string | null; inherited: boolean; learnedRules: number };
type AiCacheItem = { column: string | null; type: string; confidence: number; reason: string };
type JobData = {
  statements: Statement[];
  groups: Group[];
  ai: Record<string, AiCacheItem>;      // groupId|key|side → sugerencia de la IA
  answers: Record<string, string>;      // groupId|key|side → columna elegida en esta carga
  pendingExcel: { file: string; name: string }[];
  purged?: boolean;
};
type JobRow = { id: string; studio_id: string; user_id: string; client_id: string | null; title: string; status: JobStatus; data: string; created: string; updated: string; downloaded: string | null };
type Upload = { originalname: string; buffer: Buffer };

const emptyData = (): JobData => ({ statements: [], groups: [], ai: {}, answers: {}, pendingExcel: [] });
const fmtMoney = (n: number) => n.toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const shortMonth = (period: string) => `${MONTHS[Number(period.slice(5, 7)) - 1]} ${period.slice(0, 4)}`;
const qid = (groupId: string, key: string, side: Side) => `${groupId}|${key}|${side}`;

function load(user: SessionUser, jobId: string): { row: JobRow; data: JobData } {
  const row = one<JobRow>('SELECT * FROM jobs WHERE id = ? AND studio_id = ?', jobId, user.studio_id);
  if (!row) throw new HttpError(404, 'No encontré esa carga.');
  const data = JSON.parse(row.data) as JobData;
  for (const st of data.statements) if (st.movements.some(m => m.rate === undefined)) setIvaRates(st.movements);
  return { row, data };
}

const IVA_LINE = /\bIVA\b/;
const NOT_FEE = /\bIVA\b|PERCEP|RETENC|25\.?413|SIRCREB|IIBB|BRUTOS/;
/** El banco imprime igual el IVA al 21 % y al 10,5 %: la proporción con el gasto anterior del mismo día dice cuál es. */
function setIvaRates(movements: Movement[]) {
  movements.forEach((m, i) => {
    m.rate = null;
    const text = m.description.toUpperCase();
    if (!m.debit || !IVA_LINE.test(text) || /PERCEP|RETENC/.test(text)) return;
    for (let j = i - 1; j >= 0 && movements[j].date === m.date; j--) {
      const prev = movements[j];
      if (!prev.debit || NOT_FEE.test(prev.description.toUpperCase())) continue;
      m.rate = Math.round(m.debit / prev.debit * 10000) / 10000;
      return;
    }
  });
}
/** Si el destino es una columna de IVA y la planilla separa tasas, elige la columna según la proporción. */
function ivaColumn(dest: string, rate: number | null | undefined, columns: TemplateColumn[]): string {
  if (!rate) return dest;
  const label = destLabel(dest);
  const isIva = (l: string) => /\bIVA\b/i.test(l) && !/PERC/i.test(l);
  if (!isIva(label)) return dest;
  const reduced = columns.find(c => isIva(c.label) && /REDUC|10[,.]?5/i.test(c.label));
  const general = columns.find(c => isIva(c.label) && /GRAL|GENERAL|\b21\b|BASIC/i.test(c.label));
  const target = rate > 0.095 && rate < 0.115 ? reduced : rate > 0.19 && rate < 0.23 ? general : undefined;
  return target && target.label !== label ? dest.replace(label, target.label) : dest;
}
function save(row: JobRow, data: JobData) {
  const status = computeStatus(row, data);
  run('UPDATE jobs SET data = ?, status = ?, title = ?, client_id = ?, updated = ? WHERE id = ?', JSON.stringify(data), status, row.title, row.client_id, now(), row.id);
  row.status = status;
}
function message(jobId: string, role: 'folio' | 'user', text: string, kind: MessageView['kind'] = 'text', files?: MessageView['files']) {
  run('INSERT INTO messages(id, job_id, role, kind, text, data, created) VALUES (?,?,?,?,?,?,?)', id(), jobId, role, kind, text, files ? JSON.stringify(files) : null, now());
}

export function createJob(user: SessionUser) {
  const jobId = id();
  run('INSERT INTO jobs(id, studio_id, user_id, client_id, title, status, data, created, updated) VALUES (?,?,?,?,?,?,?,?,?)',
    jobId, user.studio_id, user.id, null, 'Nueva carga', 'empty', JSON.stringify(emptyData()), now(), now());
  return jobId;
}

export function listJobs(user: SessionUser): JobListItem[] {
  return all<{ id: string; title: string; status: JobStatus; updated: string; name: string | null }>(
    `SELECT j.id, j.title, j.status, j.updated, c.name FROM jobs j LEFT JOIN clients c ON c.id = j.client_id
     WHERE j.studio_id = ? ORDER BY j.updated DESC LIMIT 60`, user.studio_id)
    .map(r => ({ id: r.id, title: r.title, status: r.status, updated: r.updated, clientName: r.name }));
}

export function deleteJob(user: SessionUser, jobId: string) {
  const { row, data } = load(user, jobId);
  for (const p of data.pendingExcel) fs.rmSync(p.file, { force: true });
  run('DELETE FROM jobs WHERE id = ?', row.id);
}

// ---------- Archivos ----------

export async function addFiles(user: SessionUser, jobId: string, files: Upload[], targetGroupId?: string): Promise<JobView> {
  const { row, data } = load(user, jobId);
  if (data.purged) throw new HttpError(400, 'Esta carga ya se cerró y sus movimientos se borraron. Abrí una nueva carga.');
  if (!files.length) throw new HttpError(400, 'No recibí archivos.');
  const ctx: AIContext = { studioId: user.studio_id, jobId, notes: [] };
  const kind = (n: string) => (/\.pdf$/i.test(n) ? 'pdf' : /\.xlsx$/i.test(n) ? 'xlsx' : 'other') as 'pdf' | 'xlsx' | 'other';
  message(jobId, 'user', '', 'files', files.map(f => ({ name: f.originalname, kind: kind(f.originalname) })));

  const pdfs = files.filter(f => kind(f.originalname) === 'pdf');
  const excels = files.filter(f => kind(f.originalname) === 'xlsx');
  for (const f of files.filter(f => kind(f.originalname) === 'other')) {
    message(jobId, 'folio', `No puedo usar **${f.originalname}**: subí los resúmenes en PDF y el modelo en Excel (.xlsx). Si tu Excel es .xls, abrilo y guardalo como .xlsx.`, 'error');
  }

  for (const f of pdfs) {
    try { await addPdf(user, row, data, f, ctx); }
    catch (error) { message(jobId, 'folio', `**${f.originalname}**: ${(error as Error).message}`, 'error'); }
  }
  if (pdfs.length) { const note = cutoffNote(data); if (note) message(jobId, 'folio', note); }
  for (const f of excels) {
    try { await addExcel(user, row, data, f.originalname, f.buffer, ctx, targetGroupId); }
    catch (error) { message(jobId, 'folio', `**${f.originalname}**: ${(error as Error).message}`, 'error'); }
  }
  // Excel subido antes que el PDF: lo usamos apenas aparece el banco.
  if (data.pendingExcel.length && data.groups.some(g => !g.templateId)) {
    for (const p of [...data.pendingExcel]) {
      data.pendingExcel = data.pendingExcel.filter(x => x !== p);
      try { await addExcel(user, row, data, p.name, fs.readFileSync(p.file), ctx); } catch (error) { message(jobId, 'folio', `**${p.name}**: ${(error as Error).message}`, 'error'); }
      fs.rmSync(p.file, { force: true });
    }
  }
  await classify(user, row, data, ctx);
  for (const note of new Set(ctx.notes)) message(jobId, 'folio', note);
  save(row, data);
  nextStepMessage(row, data, user);
  return view(user, jobId);
}

async function addPdf(user: SessionUser, row: JobRow, data: JobData, file: Upload, ctx: AIContext) {
  const read = await readPdf(file.originalname, file.buffer, ctx);
  if (!read.accounts.some(a => a.movements.length) && !read.accounts.length) throw new Error('No encontré cuentas ni movimientos en el PDF.');

  // Cliente: por CUIT o por nombre. Si es nuevo, se crea solo.
  let client = read.holderCuit ? one<{ id: string; name: string; cuit: string | null }>('SELECT id, name, cuit FROM clients WHERE studio_id = ? AND cuit = ?', user.studio_id, read.holderCuit) : undefined;
  client ||= one('SELECT id, name, cuit FROM clients WHERE studio_id = ? AND upper(name) = upper(?)', user.studio_id, read.holderName);
  if (row.client_id && client && client.id !== row.client_id) {
    const current = one<{ name: string }>('SELECT name FROM clients WHERE id = ?', row.client_id)!;
    throw new Error(`es de ${client.name}, pero esta carga es de ${current.name}. Subilo en una carga nueva.`);
  }
  if (row.client_id && !client) {
    const current = one<{ name: string }>('SELECT name FROM clients WHERE id = ?', row.client_id)!;
    throw new Error(`es de ${read.holderName}, pero esta carga es de ${current.name}. Subilo en una carga nueva.`);
  }
  let isNewClient = false;
  if (!client) {
    client = { id: id(), name: read.holderName, cuit: read.holderCuit };
    run('INSERT INTO clients(id, studio_id, name, cuit, created) VALUES (?,?,?,?,?)', client.id, user.studio_id, client.name, client.cuit, now());
    isNewClient = true;
  }
  row.client_id = client.id;

  const plan = planById(one<{ plan: string }>('SELECT plan FROM studios WHERE id = ?', user.studio_id)!.plan);
  const lines: string[] = [];
  for (const account of read.accounts) {
    let acc = one<{ id: string }>('SELECT id FROM accounts WHERE studio_id = ? AND bank_key = ? AND number = ?', user.studio_id, read.bankKey, account.number);
    if (!acc) {
      acc = { id: id() };
      run('INSERT INTO accounts(id, studio_id, client_id, bank_key, bank_name, number, currency, created) VALUES (?,?,?,?,?,?,?,?)',
        acc.id, user.studio_id, client.id, read.bankKey, read.bankName, account.number, account.currency, now());
    }
    const periodFrom = account.movements[0]?.date || read.periodFrom || '';
    const periodTo = account.movements.at(-1)?.date || read.periodTo || '';
    if (data.statements.some(s => s.accountId === acc!.id && s.periodFrom === periodFrom && s.periodTo === periodTo && s.count === account.movements.length)) {
      lines.push(`Cta. ${account.number}: ese período ya estaba cargado, no lo sumé de nuevo.`);
      continue;
    }
    // Cupo del plan: cada cuenta y mes cuenta una vez por año. Un resumen que cierra el 28 cuenta por el mes
    // que cubre en su mayor parte, no por los días sueltos del mes anterior.
    const coverFrom = read.periodFrom || periodFrom, coverTo = read.periodTo || periodTo;
    const months = coverFrom && coverTo ? billedMonths(coverFrom, coverTo) : [...new Set(account.movements.map(m => m.date.slice(0, 7)))];
    if (!months.length && periodFrom) months.push(periodFrom.slice(0, 7));
    tx(() => {
      const year = String(new Date().getFullYear());
      const used = one<{ n: number }>('SELECT COUNT(*) AS n FROM statement_usage WHERE studio_id = ? AND year = ?', user.studio_id, year)!.n;
      const fresh = months.filter(m => !one('SELECT 1 FROM statement_usage WHERE studio_id = ? AND account_id = ? AND period = ?', user.studio_id, acc!.id, m));
      if (used + fresh.length > plan.statementsPerYear) throw new HttpError(402, `tu plan ${plan.name} incluye ${plan.statementsPerYear} resúmenes por año y ya usaste ${used}. Pasate a un plan mayor para seguir.`);
      for (const m of fresh) run('INSERT INTO statement_usage(studio_id, account_id, period, year, month, created) VALUES (?,?,?,?,?,?)', user.studio_id, acc!.id, m, year, m, now());
    });
    const movements: Movement[] = account.movements.map(m => {
      const side: Side = m.debit > 0 ? 'debit' : 'credit';
      return { id: id(), date: m.date, description: m.description, debit: m.debit, credit: m.credit, key: conceptKey(m.description), side };
    });
    setIvaRates(movements);
    data.statements.push({
      id: id(), fileName: file.originalname, bankKey: read.bankKey, bankName: read.bankName, accountId: acc.id, accountNumber: account.number,
      currency: account.currency, periodFrom, periodTo, opening: account.opening, closing: account.closing, difference: account.difference, movements, count: movements.length,
      coverFrom: coverFrom || null, coverTo: coverTo || null,
    });
    if (!data.groups.some(g => g.bankKey === read.bankKey && g.currency === account.currency)) {
      const template = one<{ id: string }>('SELECT id FROM templates WHERE studio_id = ? AND client_id = ? AND bank_key = ? AND currency = ? ORDER BY created DESC',
        user.studio_id, client.id, read.bankKey, account.currency);
      data.groups.push({ id: id(), bankKey: read.bankKey, bankName: read.bankName, currency: account.currency, templateId: template?.id || null, inherited: false, learnedRules: 0 });
    }
    const check = account.difference === null ? 'no encontré los saldos para controlar' : Math.abs(account.difference) < 0.01 ? 'los saldos cierran ✓' : `**los saldos no cierran por $ ${fmtMoney(account.difference)}**, revisá el PDF`;
    lines.push(`**${read.bankName}** · Cta. ${account.number} (${account.currency === 'USD' ? 'dólares' : 'pesos'}) · ${months.map(shortMonth).join(', ') || 'sin movimientos'} · ${movements.length} movimientos · ${check}.`);
  }
  const extras: string[] = [];
  if (read.learnedBank) extras.push(`Es la primera vez que veo un resumen de **${read.bankName}**: aprendí a leerlo y desde ahora lo reconozco sin costo.`);
  if (isNewClient) extras.push(`**${client.name}**${client.cuit ? ` (CUIT ${client.cuit})` : ''} es un cliente nuevo: lo agregué a tu lista.`);
  message(row.id, 'folio', [`Leí **${file.originalname}**:`, ...lines.map(l => '- ' + l), ...extras].join('\n'));
  updateTitle(row, data);
}

// ---------- Cortes de mes ----------
// Los movimientos van a la hoja del mes de su fecha, no del resumen: si el banco cierra el 28/06, lo del 29 y 30/06
// llega en el resumen de julio pero va a la hoja de junio.

const day = (d: string) => Date.parse(d + 'T00:00:00Z');
const addDays = (d: string, n: number) => new Date(day(d) + n * 864e5).toISOString().slice(0, 10);
const monthEnd = (m: string) => { const [y, mo] = m.split('-').map(Number); return new Date(Date.UTC(y, mo, 0)).toISOString().slice(0, 10); };
const dm = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
const coverOf = (s: Statement) => ({ from: s.coverFrom || s.periodFrom, to: s.coverTo || s.periodTo });

/** Meses que factura un resumen: los que cubre al menos 15 días (o, si es corto, el que más cubre). */
function billedMonths(from: string, to: string): string[] {
  const days = new Map<string, number>();
  for (let d = from; d <= to && days.size < 40; d = addDays(d, 1)) days.set(d.slice(0, 7), (days.get(d.slice(0, 7)) || 0) + 1);
  const full = [...days].filter(([, n]) => n >= 15).map(([m]) => m);
  return full.length ? full : [...days].sort((a, b) => b[1] - a[1]).slice(0, 1).map(([m]) => m);
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const closingOf = (s: Statement) => s.closing ?? (s.opening === null ? null : round2(s.movements.reduce((t, m) => t + m.credit - m.debit, s.opening)));

/** Unión entre dos resúmenes seguidos de una cuenta: días sin cubrir entre ellos y si el saldo empalma. */
type Link = { from: string; to: string; gap: { from: string; to: string } | null; closing: number | null; opening: number | null; diff: number | null };

function linksOf(list: Statement[]): Link[] {
  const sorted = list.filter(s => coverOf(s).from && coverOf(s).to).sort((a, b) => coverOf(a).from.localeCompare(coverOf(b).from));
  return sorted.slice(1).map((next, i) => {
    const prev = sorted[i];
    const gapFrom = addDays(coverOf(prev).to, 1), gapTo = addDays(coverOf(next).from, -1);
    const closing = closingOf(prev);
    return {
      from: coverOf(prev).to, to: coverOf(next).from, gap: gapFrom <= gapTo ? { from: gapFrom, to: gapTo } : null,
      closing, opening: next.opening, diff: closing === null || next.opening === null ? null : round2(next.opening - closing),
    };
  });
}

const jumps = (l: Link) => l.diff !== null && Math.abs(l.diff) >= 0.005;
const jumpText = (l: Link) => `el resumen del ${dm(l.to)} abre en $ ${fmtMoney(l.opening!)} y el anterior cerró en $ ${fmtMoney(l.closing!)}: diferencia $ ${fmtMoney(l.diff!)}`;

/**
 * Días de un mes que no cubre ningún resumen de la cuenta: "antes" del primer resumen cargado, "después" del último
 * o "entre" dos resúmenes cargados (con la unión, para saber si el saldo empalma). jump: saldo que no empalma entre
 * dos resúmenes sin días faltantes; se informa en el mes en que abre el segundo.
 */
function monthGaps(month: string, list: Statement[]) {
  type Range = readonly [string, string];
  const out = { before: null as Range | null, after: null as Range | null, inside: [] as { from: string; to: string; link: Link }[], jumps: [] as Link[] };
  const covers = list.map(coverOf).filter(c => c.from && c.to);
  const first = `${month}-01`, last = monthEnd(month);
  const covered = (d: string) => covers.some(c => c.from <= d && d <= c.to);
  const runs: { from: string; to: string }[] = [];
  for (let d = first; d <= last; d = addDays(d, 1)) {
    if (covered(d)) continue;
    const run = runs.at(-1);
    if (run && run.to === addDays(d, -1)) run.to = d; else runs.push({ from: d, to: d });
  }
  // Sin resúmenes con período, o un mes sin ningún día cubierto: no hay nada que avisar.
  if (!covers.length || (runs.length === 1 && runs[0].from === first && runs[0].to === last)) return out;
  const links = linksOf(list);
  const firstFrom = covers.map(c => c.from).sort()[0], lastTo = covers.map(c => c.to).sort().at(-1)!;
  for (const r of runs) {
    const link = links.find(l => l.gap && l.gap.from <= r.from && r.from <= l.gap.to);
    if (r.to < firstFrom) out.before = [r.from, r.to];
    else if (r.from > lastTo) out.after = [r.from, r.to];
    else if (link) out.inside.push({ ...r, link });
  }
  out.jumps = links.filter(l => !l.gap && jumps(l) && l.to.startsWith(month));
  return out;
}

/** Texto sobre el saldo de un hueco entre dos resúmenes cargados. */
function linkVerdict(l: Link): string {
  if (l.diff === null) return 'No pude comparar los saldos entre esos resúmenes.';
  if (!jumps(l)) return `Los saldos empalman (el anterior cierra en $ ${fmtMoney(l.closing!)} y el siguiente abre igual), así que esos días no movieron la cuenta o se compensaron.`;
  return `Además el saldo no empalma: ${jumpText(l)}. Falta un resumen o hay movimientos sin informar; si lo tenés, subilo acá.`;
}

const gapRange = (r: { from: string; to: string; link: Link }) =>
  `del ${dm(r.from)} al ${dm(r.to)}${r.link.gap && (r.link.gap.from !== r.from || r.link.gap.to !== r.to) ? ` (el hueco va del ${dm(r.link.gap.from)} al ${dm(r.link.gap.to)})` : ''}`;

/** Aviso en el chat cuando un resumen no coincide con el mes calendario o los resúmenes no empalman. */
function cutoffNote(data: JobData): string | null {
  const lines: string[] = [];
  const byAccount = new Map<string, Statement[]>();
  for (const s of data.statements) byAccount.set(s.accountId, [...(byAccount.get(s.accountId) || []), s]);
  for (const list of byAccount.values()) {
    const months = [...new Set(list.flatMap(s => s.movements.map(m => m.date.slice(0, 7))))].sort();
    for (const month of months) {
      const { before, after, inside, jumps: jumped } = monthGaps(month, list);
      const head = `Cta. ${list[0].accountNumber} · **${shortMonth(month)}**`;
      const sources = list.filter(s => s.movements.some(m => m.date.startsWith(month))).length;
      if (!before && !after && !inside.length && !jumped.length) { if (sources > 1) lines.push(`${head} queda completo con ${sources} resúmenes ✓`); continue; }
      if (before) lines.push(`${head}: del ${dm(before[0])} al ${dm(before[1])} está en el resumen anterior. Si ese mes ya lo entregaste, estos movimientos hay que sumarlos a esa hoja; si no, subí acá el resumen anterior y lo completo.`);
      for (const r of inside) lines.push(`${head}: faltan ${gapRange(r)}, entre los resúmenes cargados. ${linkVerdict(r.link)}`);
      for (const l of jumped) lines.push(`${head}: el saldo no empalma entre resúmenes: ${jumpText(l)}. Revisá si falta un resumen o si el PDF está incompleto; la hoja no va a cuadrar por esa diferencia.`);
      if (after) lines.push(`${head}: faltan del ${dm(after[0])} al ${dm(after[1])}, que vienen en el próximo resumen. Si lo subís en esta carga, completo la hoja.`);
    }
  }
  return lines.length ? ['**Cortes de mes.** Cada movimiento va a la hoja del mes de su fecha, aunque llegue en otro resumen:', ...lines.map(l => '- ' + l)].join('\n') : null;
}

/** Nota para la hoja de un mes al que le faltan días o cuyos resúmenes no empalman. */
function sheetWarning(month: string, list: Statement[]): string | undefined {
  const { before, after, inside, jumps: jumped } = monthGaps(month, list);
  const missing = [
    before && `del ${dm(before[0])} al ${dm(before[1])} (están en el resumen anterior)`,
    ...inside.map(r => `${gapRange(r)} (entre los resúmenes cargados; ${r.link.diff === null ? 'no se pudo comparar el saldo' : jumps(r.link) ? `el saldo no empalma por $ ${fmtMoney(r.link.diff)}` : 'los saldos empalman'})`),
    after && `del ${dm(after[0])} al ${dm(after[1])} (vienen en el próximo resumen)`,
  ].filter(Boolean);
  const text = [
    missing.length ? `Hoja incompleta: faltan los movimientos ${missing.join(' y ')}. Los saldos son los de los días cubiertos.` : '',
    ...jumped.map(l => `El saldo no empalma entre resúmenes: ${jumpText(l)}. La hoja no cuadra por esa diferencia.`),
  ].filter(Boolean).join(' ');
  return text || undefined;
}

function updateTitle(row: JobRow, data: JobData) {
  const client = row.client_id ? one<{ name: string }>('SELECT name FROM clients WHERE id = ?', row.client_id) : null;
  const banks = [...new Set(data.statements.map(s => s.bankName))].join(', ');
  const months = [...new Set(data.statements.flatMap(s => s.movements.map(m => m.date.slice(0, 7))))].sort();
  const period = months.length ? (months.length === 1 ? shortMonth(months[0]) : `${shortMonth(months[0])} – ${shortMonth(months.at(-1)!)}`) : '';
  row.title = [client?.name, banks, period].filter(Boolean).join(' · ') || 'Nueva carga';
}

/**
 * A qué salida (banco + moneda) corresponde un Excel: primero por los números de cuenta que tiene escritos,
 * después por pistas de moneda en el nombre del archivo o en los títulos, y si no, la primera que falta.
 */
function pickGroup(data: JobData, wb: ExcelJS.Workbook, fileName: string): Group {
  const waiting = data.groups.filter(g => !g.templateId);
  const pool = waiting.length ? waiting : data.groups;
  const accountsOf = (g: Group) => statementsOf(data, g).map(s => s.accountNumber);
  const found = accountsInWorkbook(wb, pool.flatMap(accountsOf));
  const byAccount = pool.filter(g => accountsOf(g).some(a => found.has(a)));
  if (byAccount.length) return byAccount[0];
  const words = (fileName + ' ' + headerWords(wb)).toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const usd = /DOLAR|U\$S|U\$D|\bUSD\b|\bUS\$/.test(words);
  const ars = /\bPESOS\b|\bARS\b/.test(words);
  if (usd !== ars) return pool.find(g => (g.currency === 'USD') === usd) || pool[0];
  return pool[0];
}

async function addExcel(user: SessionUser, row: JobRow, data: JobData, name: string, buffer: Buffer, ctx: AIContext, targetGroupId?: string) {
  if (!data.groups.length) {
    const file = path.join(dataDir, 'templates', `pending-${id()}.xlsx`);
    fs.writeFileSync(file, buffer);
    data.pendingExcel.push({ file, name });
    message(row.id, 'folio', `Guardé **${name}**. Ahora subí el PDF del banco para saber a qué cuenta corresponde.`);
    return;
  }
  const wb = await loadWorkbook(buffer);
  let group = targetGroupId ? data.groups.find(g => g.id === targetGroupId) : undefined;
  if (!group) group = pickGroup(data, wb, name);
  const structure = await analyzeTemplate(wb, name, ctx);
  const clientName = one<{ name: string }>('SELECT name FROM clients WHERE id = ?', row.client_id)?.name || '';
  const allAccounts = data.statements.map(st => st.accountNumber);
  Object.assign(structure, findIdentityCells(wb, structure, clientName, allAccounts));
  structure.sheetName = sheetNamePattern(wb, allAccounts);
  inferSides(wb, structure);
  learnLayout(wb, structure);
  const learned = learnFromWorkbook(wb, structure);
  const learnedRules = learnEntries(user.studio_id, row.client_id!, learned);
  const model = await makeModel(await loadWorkbook(buffer), structure);
  const templateId = id();
  const file = path.join(dataDir, 'templates', `${templateId}.xlsx`);
  fs.writeFileSync(file, model);
  run('INSERT INTO templates(id, studio_id, client_id, bank_key, bank_name, currency, name, file, structure, created) VALUES (?,?,?,?,?,?,?,?,?,?)',
    templateId, user.studio_id, row.client_id, group.bankKey, group.bankName, group.currency, name, file, JSON.stringify(structure), now());
  group.templateId = templateId;
  group.inherited = false;
  group.learnedRules = learnedRules;
  const debit = structure.columns.filter(c => c.side === 'debit').map(c => c.label);
  const credit = structure.columns.filter(c => c.side === 'credit').map(c => c.label);
  const categories = structure.columns.flatMap(c => (c.concepts || []).filter(x => x.count >= 3).slice(0, 2).map(x => x.text)).filter((t, i, l) => l.indexOf(t) === i);
  const rows = structure.subHeaderRow ? `filas ${structure.headerRow} y ${structure.subHeaderRow}` : `fila ${structure.headerRow}`;
  message(row.id, 'folio', [
    `Tomé **${name}** como modelo para ${group.bankName} (${group.currency === 'USD' ? 'dólares' : 'pesos'}), hoja "${structure.sheet}": títulos en ${rows}, concepto en ${structure.descCol} y fecha en ${structure.dateCol}.`,
    `- **Salidas de dinero:** ${debit.join(', ') || '—'}`,
    `- **Entradas de dinero:** ${credit.join(', ') || '—'}`,
    structure.conceptMode === 'category'
      ? `Ustedes cargan **por categoría** y agrupan por día: en el concepto escribo sus categorías (${categories.slice(0, 6).join(', ')}${categories.length > 6 ? '…' : ''}) y sumo los importes del mismo día. En cada fila dejo una nota con los movimientos del banco. Si alguna columna está del lado equivocado, tocala en la tarjeta de abajo.`
      : learned.length ? `Del año anterior aprendí **${learnedRules} conceptos** de este cliente. Si alguna columna está del lado equivocado, tocala en la tarjeta de abajo.` : 'El Excel no tenía movimientos cargados: voy a preguntarte más la primera vez.',
  ].join('\n'));
}

export async function useStudioTemplate(user: SessionUser, jobId: string, groupId: string, templateId: string): Promise<JobView> {
  const { row, data } = load(user, jobId);
  const group = data.groups.find(g => g.id === groupId);
  const template = one<{ id: string; name: string }>('SELECT id, name FROM templates WHERE id = ? AND studio_id = ?', templateId, user.studio_id);
  if (!group || !template) throw new HttpError(404, 'No encontré ese modelo.');
  group.templateId = template.id;
  group.inherited = true;
  message(jobId, 'user', `Usar el formato de "${template.name}"`);
  message(jobId, 'folio', `Uso el diseño de **${template.name}** para ${group.bankName}. Como no tengo el año anterior de este cliente, voy a preguntarte más conceptos esta primera vez.`);
  const ctx: AIContext = { studioId: user.studio_id, jobId, notes: [] };
  await classify(user, row, data, ctx);
  for (const note of new Set(ctx.notes)) message(jobId, 'folio', note);
  save(row, data);
  nextStepMessage(row, data, user);
  return view(user, jobId);
}

export async function setColumnSide(user: SessionUser, jobId: string, groupId: string, col: string, side: Side): Promise<JobView> {
  const { row, data } = load(user, jobId);
  const group = data.groups.find(g => g.id === groupId);
  if (!group?.templateId) throw new HttpError(404, 'No encontré el modelo.');
  const t = one<{ structure: string }>('SELECT structure FROM templates WHERE id = ?', group.templateId)!;
  const structure = JSON.parse(t.structure) as TemplateStructure;
  const column = structure.columns.find(c => c.col === col);
  if (!column) throw new HttpError(404, 'No encontré esa columna.');
  column.side = side;
  run('UPDATE templates SET structure = ? WHERE id = ?', JSON.stringify(structure), group.templateId);
  const ctx: AIContext = { studioId: user.studio_id, jobId, notes: [] };
  await classify(user, row, data, ctx);
  save(row, data);
  return view(user, jobId);
}

// ---------- Clasificación ----------

function templateOf(templateId: string) {
  const t = one<{ id: string; name: string; file: string; structure: string }>('SELECT id, name, file, structure FROM templates WHERE id = ?', templateId);
  return t ? { ...t, structure: JSON.parse(t.structure) as TemplateStructure } : null;
}
const statementsOf = (data: JobData, g: Group) => data.statements.filter(s => s.bankKey === g.bankKey && s.currency === g.currency);

type Classified = { column: string | null; source: MovementView['source']; suggestion: Suggestion | null; hard: boolean; type: ConceptType };
type Ctx = { columns: TemplateColumn[]; labels: Set<string>; rules: ReturnType<typeof rulesFor>; studioId: string; ownCuit: string | null };

function contextFor(studioId: string, clientId: string, structure: TemplateStructure | null | undefined, rules?: ReturnType<typeof rulesFor>): Ctx {
  const client = one<{ cuit: string | null }>('SELECT cuit FROM clients WHERE id = ?', clientId);
  const columns = structure?.columns || [];
  return { columns, labels: new Set(columns.map(c => c.label)), rules: rules || rulesFor(studioId, clientId), studioId, ownCuit: client?.cuit || null };
}

/** Tipo neutro del movimiento: el que dijo la IA o, sin IA, las palabras clave (con el CUIT del titular). */
function typeOf(data: JobData, g: Group, m: Movement, ownCuit: string | null): ConceptType {
  const cached = data.ai[qid(g.id, m.key, m.side)];
  return (cached && typeById(cached.type)) || guessType(m.description, m.side, ownCuit);
}

/** Completa el concepto del estudio cuando el destino es solo una columna de una planilla por categoría. */
function withConcept(columns: TemplateColumn[], dest: string, type: ConceptType): string {
  if (dest.includes(' » ')) return dest;
  const column = columns.find(c => c.label === dest);
  if (!column?.concepts?.length) return dest;
  const strip = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
  return makeDest(dest, (column.concepts.find(x => type.columns.test(strip(x.text))) || column.concepts[0]).text);
}

/**
 * Orden de la memoria: respuesta de esta carga → regla del cliente para ese texto → regla del cliente para el tipo
 * (por ejemplo "transferencias recibidas") → regla del estudio → sugerencias. Un tipo de destino inequívoco (impuestos,
 * gastos, IVA) con una sola columna posible en la planilla se aplica solo; el resto queda como duda.
 */
function classifyMovement(data: JobData, g: Group, m: Movement, c: Ctx): Classified {
  const type = typeOf(data, g, m, c.ownCuit);
  const done = (column: string, source: MovementView['source']): Classified => ({ column: ivaColumn(column, m.rate, c.columns), source, suggestion: null, hard: false, type });
  const answer = data.answers[qid(g.id, m.key, m.side)];
  if (validDest(c.labels, answer)) return done(answer, 'respuesta');
  const ruleKey = `${m.key}|${m.side}`;
  const clientRule = c.rules.client.get(ruleKey);
  if (validDest(c.labels, clientRule?.column_label)) return done(clientRule!.column_label, 'cliente');
  const typeAnswer = data.answers[qid(g.id, typeRuleKey(type.id), m.side)];
  if (validDest(c.labels, typeAnswer)) return done(typeAnswer, 'respuesta');
  const typeRule = c.rules.client.get(`${typeRuleKey(type.id)}|${m.side}`);
  if (validDest(c.labels, typeRule?.column_label)) return done(typeRule!.column_label, 'cliente');
  const studioRule = c.rules.studio.get(ruleKey);
  if (validDest(c.labels, studioRule?.column_label)) return done(studioRule!.column_label, 'estudio');
  let suggestion = suggestLocally(c.studioId, g.bankKey, m.key, m.description, m.side, c.labels, c.rules.client);
  const cached = data.ai[qid(g.id, m.key, m.side)];
  if ((!suggestion || suggestion.confidence < (cached?.confidence ?? 0)) && validDest(c.labels, cached?.column)) {
    suggestion = { column: cached.column!, source: 'ia', confidence: cached.confidence, reason: cached.reason };
  }
  if (suggestion) suggestion = { ...suggestion, column: ivaColumn(withConcept(c.columns, suggestion.column, type), m.rate, c.columns) };
  if (suggestion && type.auto && suggestion.confidence >= 0.85) return { column: suggestion.column, source: suggestion.source, suggestion: null, hard: false, type };
  const hard = !type.generic || !suggestion || suggestion.confidence < 0.5;
  return { column: null, source: 'pendiente', suggestion, hard, type };
}

async function classify(user: SessionUser, row: JobRow, data: JobData, ctx: AIContext) {
  if (!row.client_id) return;
  const rules = rulesFor(user.studio_id, row.client_id);
  for (const g of data.groups) {
    if (!g.templateId) continue;
    const template = templateOf(g.templateId);
    if (!template) continue;
    const c = contextFor(user.studio_id, row.client_id, template.structure, rules);
    const ask = new Map<string, Movement>();
    for (const s of statementsOf(data, g)) for (const m of s.movements) {
      const k = qid(g.id, m.key, m.side);
      if (data.ai[k]) continue;
      const result = classifyMovement(data, g, m, c);
      if (result.source === 'pendiente' && !result.suggestion) ask.set(k, m);
    }
    if (!ask.size) continue;
    const examples = [...rules.client.values(), ...rules.studio.values()].filter(r => !r.concept_key.startsWith('@') && validDest(c.labels, r.column_label) && r.example)
      .slice(0, 50).map(r => ({ text: r.example, side: r.side, column: r.column_label }));
    const entries = [...ask.entries()];
    const counts = new Map<string, number>();
    for (const s of statementsOf(data, g)) for (const m of s.movements) { const k = qid(g.id, m.key, m.side); counts.set(k, (counts.get(k) || 0) + 1); }
    const batches: (typeof entries)[] = [];
    for (let i = 0; i < entries.length; i += 60) batches.push(entries.slice(i, i + 60));
    // Los lotes van en paralelo para no hacer esperar a la empleada (ni al proxy del servidor).
    await Promise.all(batches.map(async batch => {
      const result = await useAI(ctx, 'sugerir columnas', engine => engine.classify({
        bankName: g.bankName,
        columns: template.structure.columns,
        concepts: batch.map(([k, m], n) => ({ id: String(n), text: m.description, side: m.side, count: counts.get(k) || 1, example: `${m.date} $ ${fmtMoney(m.debit || m.credit)}` })),
        examples,
        ownCuit: c.ownCuit,
      }));
      for (const item of result.items) {
        const entry = batch[Number(item.id)];
        if (!entry) continue;
        const type = typeById(item.type) || guessType(entry[1].description, entry[1].side, c.ownCuit);
        const column = validDest(c.labels, item.column) ? withConcept(c.columns, item.column, type) : null;
        data.ai[entry[0]] = { column, type: type.id, confidence: Math.max(0, Math.min(1, item.confidence)), reason: item.reason };
      }
    }));
  }
}

/**
 * Dudas: los movimientos pendientes del mismo tipo (por ejemplo, transferencias de terceros) se preguntan juntos
 * y la respuesta queda como regla del cliente para ese tipo. Las excepciones se corrigen en "Ver movimientos".
 */
function questionsOf(user: SessionUser, row: JobRow, data: JobData): QuestionView[] {
  if (!row.client_id) return [];
  const rules = rulesFor(user.studio_id, row.client_id);
  const out: QuestionView[] = [];
  for (const g of data.groups) {
    if (!g.templateId) continue;
    const template = templateOf(g.templateId);
    if (!template) continue;
    const c = contextFor(user.studio_id, row.client_id, template.structure, rules);
    const pending: { m: Movement; r: Classified }[] = [];
    for (const s of statementsOf(data, g)) for (const m of s.movements) {
      const r = classifyMovement(data, g, m, c);
      if (r.source === 'pendiente') pending.push({ m, r });
    }
    const byType = new Map<string, { m: Movement; r: Classified }[]>();
    for (const p of pending) byType.set(`${p.r.type.id}|${p.m.side}`, [...(byType.get(`${p.r.type.id}|${p.m.side}`) || []), p]);
    for (const list of byType.values()) {
      const keys = [...new Set(list.map(p => p.m.key))];
      const bulk = keys.length >= 2;
      const map = new Map<string, QuestionView>();
      for (const { m, r } of list) {
        const key = bulk ? typeRuleKey(r.type.id) : m.key;
        const k = qid(g.id, key, m.side);
        const q = map.get(k) || { id: k, key, side: m.side, groupId: g.id, text: bulk ? questionText(r.type, m.side, keys.length) : m.description,
          count: 0, total: 0, examples: [], suggestion: null, hard: false, answer: null, samples: bulk ? [] : undefined };
        q.count++;
        q.total = Math.round((q.total + m.debit + m.credit) * 100) / 100;
        if (q.examples.length < 3) q.examples.push({ date: m.date, amount: m.debit || m.credit });
        if (q.samples && q.samples.length < 8 && !q.samples.includes(m.description)) q.samples.push(m.description);
        q.hard ||= r.hard;
        map.set(k, q);
      }
      for (const q of map.values()) {
        // La sugerencia más repetida entre sus movimientos.
        const votes = new Map<string, { s: Suggestion; n: number }>();
        for (const { r, m } of list) if (r.suggestion && (!bulk ? m.key === q.key : true)) {
          const v = votes.get(r.suggestion.column) || { s: r.suggestion, n: 0 };
          v.n++;
          votes.set(r.suggestion.column, v);
        }
        q.suggestion = [...votes.values()].sort((a, b) => b.n - a.n)[0]?.s || null;
        out.push(q);
      }
    }
  }
  return out.sort((a, b) => Number(a.hard) - Number(b.hard) || b.total - a.total);
}

function questionText(type: ConceptType, side: Side, kinds: number) {
  const label = type.id === 'transferencia_recibida' ? 'Transferencias y acreditaciones de terceros'
    : type.id === 'transferencia_enviada' ? 'Transferencias, débitos y pagos a terceros'
    : type.id === 'transferencia_propia' ? `Transferencias entre cuentas propias (${side === 'credit' ? 'entradas' : 'salidas'})`
    : type.label;
  return `${label} · ${kinds} conceptos distintos`;
}

function computeStatus(row: JobRow, data: JobData): JobStatus {
  if (!data.statements.length) return 'empty';
  if (data.groups.some(g => !g.templateId)) return 'needs_template';
  const user = { studio_id: row.studio_id } as SessionUser;
  return questionsOf(user, row, data).length ? 'questions' : 'ready';
}

function nextStepMessage(row: JobRow, data: JobData, user: SessionUser) {
  const status = computeStatus(row, data);
  const client = row.client_id ? one<{ name: string }>('SELECT name FROM clients WHERE id = ?', row.client_id) : null;
  if (status === 'needs_template') {
    const g = data.groups.find(x => !x.templateId)!;
    const studioTemplates = one<{ n: number }>('SELECT COUNT(*) AS n FROM templates WHERE studio_id = ?', user.studio_id)!.n;
    message(row.id, 'folio', `Para armar el Excel de **${client?.name}** en ${g.bankName} (${g.currency === 'USD' ? 'dólares' : 'pesos'}) necesito el modelo: **subí el Excel del año pasado** de este cliente y banco. Así aprendo cómo lo cargan ustedes.${studioTemplates ? ' Si no lo tenés, puedo usar el formato de otro cliente del estudio.' : ''}`);
  } else if (status === 'questions') {
    const qs = questionsOf(user, row, data);
    const movs = qs.reduce((s, q) => s + q.count, 0);
    const total = data.statements.reduce((s, st) => s + st.movements.length, 0);
    message(row.id, 'folio', `Clasifiqué **${total - movs} de ${total}** movimientos con lo que ya sé. Me quedan **${qs.length} ${qs.length === 1 ? 'duda' : 'dudas'}** (${movs} movimientos). Elegí la columna de cada una o escribime, por ejemplo: *"las transferencias de Gómez son cobros"*.`);
  } else if (status === 'ready') {
    message(row.id, 'folio', 'Listo: todos los movimientos tienen columna. Revisá el resumen y descargá el Excel.');
  }
}

// ---------- Respuestas y chat ----------

export function answer(user: SessionUser, jobId: string, answers: { questionId: string; column: string }[]): JobView {
  const { row, data } = load(user, jobId);
  if (!row.client_id) throw new HttpError(400, 'Primero subí un PDF.');
  const applied = applyAnswers(user, row, data, answers);
  if (applied) message(jobId, 'folio', `Guardé ${applied === 1 ? '1 respuesta' : `${applied} respuestas`}. Queda aprendido para las próximas cargas de este cliente; los conceptos genéricos (impuestos, comisiones), para todo el estudio.`);
  save(row, data);
  if (row.status === 'ready') message(jobId, 'folio', 'Listo: todos los movimientos tienen columna. Descargá el Excel.');
  return view(user, jobId);
}

function applyAnswers(user: SessionUser, row: JobRow, data: JobData, answers: { questionId: string; column: string }[]) {
  let applied = 0;
  for (const a of answers) {
    const [groupId, key, side] = a.questionId.split('|') as [string, string, Side];
    const g = data.groups.find(x => x.id === groupId);
    const template = g?.templateId ? templateOf(g.templateId) : null;
    if (!g || !template || !validDest(new Set(template.structure.columns.map(c => c.label)), a.column)) continue;
    if (key.startsWith('@tipo:')) {
      const typeId = key.slice('@tipo:'.length);
      if (!typeById(typeId)) continue;
      const c = contextFor(user.studio_id, row.client_id!, template.structure);
      const sample = statementsOf(data, g).flatMap(s => s.movements).find(m => m.side === side && typeOf(data, g, m, c.ownCuit).id === typeId);
      data.answers[a.questionId] = a.column;
      learnTypeAnswer(user.studio_id, row.client_id!, typeId, side, a.column, sample?.description || typeById(typeId)!.label);
      applied++;
      continue;
    }
    const sample = statementsOf(data, g).flatMap(s => s.movements).find(m => m.key === key && m.side === side);
    if (!sample) continue;
    data.answers[a.questionId] = a.column;
    learnAnswer(user.studio_id, row.client_id!, g.bankKey, sample.description, side, a.column, data.ai[a.questionId]?.type);
    applied++;
  }
  return applied;
}

export async function chat(user: SessionUser, jobId: string, text: string): Promise<JobView> {
  const { row, data } = load(user, jobId);
  const content = text.trim().slice(0, 2000);
  if (!content) throw new HttpError(400, 'Escribí un mensaje.');
  message(jobId, 'user', content);
  const questions = questionsOf(user, row, data);
  if (!questions.length) {
    message(jobId, 'folio', data.statements.length ? 'No tengo dudas pendientes en esta carga. Si querés cambiar la columna de un concepto, abrí "Ver movimientos" y elegí otra.' : 'Arrastrá los PDF del banco (y el Excel del año pasado si es un cliente nuevo) para empezar.');
    save(row, data);
    return view(user, jobId);
  }
  const ctx: AIContext = { studioId: user.studio_id, jobId, notes: [] };
  const columns = data.groups.filter(g => g.templateId).flatMap(g => templateOf(g.templateId!)!.structure.columns)
    .filter((c, i, list) => list.findIndex(x => x.label === c.label) === i);
  const client = one<{ name: string }>('SELECT name FROM clients WHERE id = ?', row.client_id!)!;
  // Las dudas agrupadas también se ofrecen texto por texto: "lo de VISA va a pagos" responde solo ese concepto.
  const targets = questions.flatMap(q => [
    { id: q.id, text: q.text, side: q.side, suggestion: q.suggestion?.column || null },
    ...(q.samples || []).map(sample => ({ id: qid(q.groupId, conceptKey(sample), q.side), text: sample, side: q.side, suggestion: q.suggestion?.column || null })),
  ]);
  const short = targets.map((q, i) => ({ id: String(i), text: q.text, side: q.side, suggestion: q.suggestion }));
  const result = await useAI(ctx, 'chat de revisión', engine => engine.chat({ message: content, clientName: client.name, columns, questions: short }));
  const answers = result.assignments.flatMap(a => a.questionIds.map(i => ({ questionId: targets[Number(i)]?.id, column: a.column }))).filter(a => a.questionId);
  const applied = applyAnswers(user, row, data, answers);
  message(jobId, 'folio', result.reply + (applied && !result.reply.includes('✓') ? ` ✓ (${applied} ${applied === 1 ? 'concepto' : 'conceptos'})` : ''));
  for (const note of new Set(ctx.notes)) message(jobId, 'folio', note);
  save(row, data);
  if (row.status === 'ready') message(jobId, 'folio', 'Listo: todos los movimientos tienen columna. Descargá el Excel.');
  return view(user, jobId);
}

// ---------- Vista, movimientos y descarga ----------

export function view(user: SessionUser, jobId: string): JobView {
  const { row, data } = load(user, jobId);
  const client = row.client_id ? one<{ id: string; name: string; cuit: string | null }>('SELECT id, name, cuit FROM clients WHERE id = ?', row.client_id)! : null;
  const rules = client ? rulesFor(user.studio_id, client.id) : null;
  const groups: GroupView[] = data.groups.map(g => {
    const template = g.templateId ? templateOf(g.templateId) : null;
    const sts = statementsOf(data, g);
    const c = template && client && rules ? contextFor(user.studio_id, client.id, template.structure, rules) : null;
    let classified = 0, total = 0;
    for (const s of sts) for (const m of s.movements) {
      total++;
      if (c && classifyMovement(data, g, m, c).column) classified++;
    }
    const months = [...new Set(sts.flatMap(s => s.movements.map(m => m.date.slice(0, 7))))].sort();
    return {
      id: g.id, bankKey: g.bankKey, bankName: g.bankName, currency: g.currency,
      accounts: [...new Set(sts.map(s => s.accountNumber))], months,
      template: template ? { id: template.id, name: template.name, structure: template.structure, learnedRules: g.learnedRules, inherited: g.inherited } : null,
      movements: data.purged ? sts.reduce((s, x) => s + x.count, 0) : total, classified, pending: total - classified,
      balancesOk: sts.every(s => s.difference !== null && Math.abs(s.difference) < 0.01),
      fileName: fileNameOf(client?.name || 'Cliente', g, months),
    };
  });
  const messages = all<{ id: string; role: 'folio' | 'user'; kind: MessageView['kind']; text: string; data: string | null; created: string }>(
    'SELECT id, role, kind, text, data, created FROM messages WHERE job_id = ? ORDER BY created, rowid', jobId)
    .map(m => ({ id: m.id, role: m.role, kind: m.kind, text: m.text, files: m.data ? JSON.parse(m.data) : undefined, created: m.created }));
  const studioTemplates = all<{ id: string; name: string; client: string | null; bank_name: string; currency: Currency }>(
    `SELECT t.id, t.name, c.name AS client, t.bank_name, t.currency FROM templates t LEFT JOIN clients c ON c.id = t.client_id
     WHERE t.studio_id = ? ORDER BY t.created DESC LIMIT 20`, user.studio_id)
    .map(t => ({ id: t.id, name: t.name, clientName: t.client, bankName: t.bank_name, currency: t.currency }));
  return {
    id: row.id, title: row.title, status: row.status, client,
    statements: data.statements.map(s => ({
      id: s.id, fileName: s.fileName, bankName: s.bankName, accountNumber: s.accountNumber, currency: s.currency, periodFrom: s.periodFrom, periodTo: s.periodTo,
      months: [...new Set(s.movements.map(m => m.date.slice(0, 7)))], movements: s.count, opening: s.opening, closing: s.closing, difference: s.difference,
    })),
    groups, questions: data.purged ? [] : questionsOf(user, row, data), messages, studioTemplates,
    ai: { mode: aiMode(), model: aiMode() === 'openai' ? ai.model : 'motor local', jobCostUsd: jobCost(jobId) },
    created: row.created, updated: row.updated,
  };
}

const fileNameOf = (client: string, g: Group, months: string[]) => {
  const years = [...new Set(months.map(m => m.slice(0, 4)))].join('-');
  return `${client} - ${g.bankName} - ${g.currency === 'USD' ? 'Dólares' : 'Pesos'}${years ? ' - ' + years : ''}.xlsx`.replace(/[\\/:*?"<>|]/g, '');
};

export function movements(user: SessionUser, jobId: string, groupId: string): MovementView[] {
  const { row, data } = load(user, jobId);
  const g = data.groups.find(x => x.id === groupId);
  if (!g || !row.client_id) throw new HttpError(404, 'No encontré esa salida.');
  const template = g.templateId ? templateOf(g.templateId) : null;
  const ctx = contextFor(user.studio_id, row.client_id, template?.structure);
  return statementsOf(data, g).flatMap(s => s.movements.map(m => {
    const c = classifyMovement(data, g, m, ctx);
    return { date: m.date, description: m.description, debit: m.debit, credit: m.credit, account: s.accountNumber, column: c.column ?? c.suggestion?.column ?? null, source: c.source, questionId: qid(g.id, m.key, m.side) };
  })).sort((a, b) => a.account.localeCompare(b.account) || a.date.localeCompare(b.date));
}

export async function download(user: SessionUser, jobId: string, groupId: string): Promise<{ name: string; buffer: Buffer }> {
  const { row, data } = load(user, jobId);
  if (data.purged) throw new HttpError(410, 'Los movimientos de esta carga ya se borraron. Volvé a subir los PDF.');
  const g = data.groups.find(x => x.id === groupId);
  if (!g?.templateId || !row.client_id) throw new HttpError(400, 'Falta el Excel modelo de esta salida.');
  const template = templateOf(g.templateId)!;
  const client = one<{ name: string }>('SELECT name FROM clients WHERE id = ?', row.client_id)!;
  const ctx = contextFor(user.studio_id, row.client_id, template.structure);
  const pattern = template.structure.sheetName;
  const sheets: OutputSheet[] = [];
  const byAccount = new Map<string, Statement[]>();
  for (const s of statementsOf(data, g)) byAccount.set(s.accountNumber, [...(byAccount.get(s.accountNumber) || []), s]);
  const multi = byAccount.size > 1;
  for (const [account, list] of byAccount) {
    // Una hoja por cuenta y mes calendario, juntando los resumenes que aportan días a ese mes.
    list.sort((a, b) => (coverOf(a).from || '').localeCompare(coverOf(b).from || ''));
    const buckets = new Map<string, { opening: number | null; closing: number | null; rows: Movement[] }>();
    for (const s of list) {
      let running = s.opening;
      for (const m of s.movements) {
        const month = m.date.slice(0, 7);
        const b = buckets.get(month) || { opening: running, closing: running, rows: [] };
        b.rows.push(m);
        running = running === null ? null : Math.round((running + m.credit - m.debit) * 100) / 100;
        b.closing = running;
        buckets.set(month, b);
      }
      // Una cuenta sin movimientos igual lleva su hoja con los saldos del período.
      const quiet = (coverOf(s).to || '').slice(0, 7);
      if (!s.movements.length && quiet && !buckets.has(quiet)) buckets.set(quiet, { opening: s.opening, closing: s.closing ?? s.opening, rows: [] });
    }
    for (const [period, bucket] of [...buckets].sort((x, y) => x[0].localeCompare(y[0]))) {
      const label = monthLabel(period);
      const fallback = (multi ? `${label} ${account}` : label).replace(/^(\w)(\w*)/, (_m, a: string, b: string) => a + b.toLowerCase());
      sheets.push({
        name: pattern ? sheetNameFor(pattern, period, account) : fallback,
        period, account, opening: bucket.opening, closing: bucket.closing,
        missing: sheetWarning(period, list),
        rows: bucket.rows.map(m => {
          const c = classifyMovement(data, g, m, ctx);
          const column = c.column ?? c.suggestion?.column ?? null;
          return { date: m.date, description: m.description, amount: m.debit || m.credit, column, pending: !c.column,
            note: c.column ? undefined : `Sin confirmar en Folio${c.suggestion ? `: sugerido ${destText(c.suggestion.column)}` : ''}.` };
        }),
      });
    }
  }
  if (pattern) sheets.sort((a, b) => a.period.localeCompare(b.period) || a.name.localeCompare(b.name));
  const model = fs.readFileSync(template.file);
  const buffer = await buildWorkbook(model, template.structure, sheets, client.name);
  run('UPDATE jobs SET downloaded = ? WHERE id = ?', now(), jobId);
  const months = [...new Set(sheets.map(s => s.period))];
  return { name: fileNameOf(client.name, g, months), buffer };
}

/** Privacidad: después de descargar, los movimientos se borran pasado el plazo. Quedan reglas y modelos. */
export function purgeOldJobs() {
  const limit = new Date(Date.now() - retentionHours * 3600e3).toISOString();
  for (const row of all<JobRow>('SELECT * FROM jobs WHERE downloaded IS NOT NULL AND downloaded < ?', limit)) {
    const data = JSON.parse(row.data) as JobData;
    if (data.purged) continue;
    for (const s of data.statements) s.movements = [];
    data.ai = {}; data.answers = {}; data.purged = true;
    run('UPDATE jobs SET data = ? WHERE id = ?', JSON.stringify(data), row.id);
  }
}
