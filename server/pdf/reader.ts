// Lectura completa de un PDF: reconoce el formato del banco (conocimiento compartido entre estudios),
// lee los movimientos con el lector genérico y solo consulta a la IA cuando el banco es nuevo.
import { extractLines, plain, segmentedText, type Line } from './extract.js';
import { parseStatement, balanceDifference, findCuits, detectAmountStyle, type RawMovement } from './statement.js';
import { all, now, one, run } from '../db.js';
import { useAI, type AIContext } from '../ai/index.js';
import type { Currency } from '../../shared/types.js';

export type BankProfile = {
  bankKey: string;
  bankName: string;
  detect: string[];
  holder: { label: string; mode: 'same' | 'next' } | null;
  bankCuits: string[];
  accountLabelWords: string[] | null;
  openingLabels: string[];
  closingLabels: string[];
  amountStyle: 'es' | 'en';
};

export type ReadAccount = { number: string; currency: Currency; opening: number | null; closing: number | null; difference: number | null; movements: RawMovement[] };
export type ReadStatement = {
  fileName: string;
  bankKey: string;
  bankName: string;
  holderName: string;
  holderCuit: string | null;
  accounts: ReadAccount[];
  periodFrom: string | null;
  periodTo: string | null;
  learnedBank: boolean;
  warnings: string[];
};

export const slug = (s: string) => plain(s).replace(/[^A-Z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase();
const head = (lines: Line[]) => lines.filter(l => l.page === 1).slice(0, 45);
const firstPage = (lines: Line[]) => lines.filter(l => l.page === 1);
const firstSegment = (s: string) => s.split(' | ')[0].trim();
/** Encabezado para leer banco y titular: primeros renglones con columnas marcadas y el pie de la primera página. */
export const headerText = (lines: Line[]) => {
  const page = firstPage(lines);
  const top = page.slice(0, 45);
  const foot = page.slice(45).slice(-6);
  return [...top, ...foot].map(l => segmentedText(l)).join('\n');
};
const ACCOUNT_WORDS = ['CUENTA', 'CTA', 'NRO', 'CORRIENTE', 'CAJA', 'AHORRO', 'CC', 'CA', 'ESPECIAL'];

export function detectProfile(lines: Line[]): BankProfile | null {
  const text = plain(firstPage(lines).map(l => l.text).join('\n'));
  const profiles = all<{ profile: string }>('SELECT profile FROM bank_profiles').map(r => JSON.parse(r.profile) as BankProfile);
  const candidates = profiles.filter(p => p.detect.length && p.detect.every(d => text.includes(d)));
  return candidates.sort((a, b) => b.detect.join(' ').length - a.detect.join(' ').length)[0] || null;
}

function applyHolder(profile: BankProfile, lines: Line[]): { name: string; cuit: string | null } | null {
  if (!profile.holder) return null;
  const top = head(lines);
  const index = top.findIndex(l => plain(segmentedText(l)).includes(profile.holder!.label));
  if (index < 0) return null;
  let name = '';
  if (profile.holder.mode === 'same') {
    const t = segmentedText(top[index]);
    const at = plain(t).indexOf(profile.holder.label);
    name = firstSegment(t.slice(at + profile.holder.label.length).replace(/^[\s:.-]+/, ''));
  } else name = top[index + 1] ? firstSegment(segmentedText(top[index + 1])) : '';
  name = name.replace(/^[\s:.-]+/, '').replace(/\b(CUIT|C\.U\.I\.T\.?)\b.*$/i, '').replace(/\b(20|23|24|27|30|33|34)-?\d{8}-?\d\b.*$/, '').trim();
  if (name.length < 3) return null;
  const cuits = findCuits(top.map(l => l.text).join('\n')).filter(c => !profile.bankCuits.includes(c));
  return { name, cuit: cuits[0] || null };
}

function learnProfile(lines: Line[], header: { bankName: string; holderName: string; holderCuit: string | null; accounts: { number: string }[] }): BankProfile {
  const top = head(lines);
  const text = plain(firstPage(lines).map(l => l.text).join('\n'));
  const bank = plain(header.bankName);
  const detect = text.includes(bank) ? [bank] : bank.split(/\s+/).filter(w => w.length > 3 && w !== 'BANCO' && text.includes(w));
  let holder: BankProfile['holder'] = null;
  const holderName = plain(header.holderName);
  const index = top.findIndex(l => plain(l.text).includes(holderName));
  if (index >= 0) {
    const segment = plain(segmentedText(top[index])).split(' | ').find(x => x.includes(holderName)) || '';
    const before = segment.split(holderName)[0].trim();
    const previous = index > 0 ? plain(firstSegment(segmentedText(top[index - 1]))) : '';
    if (before.length >= 3) holder = { label: before, mode: 'same' };
    else if (previous && previous.length <= 40) holder = { label: previous, mode: 'next' };
  }
  const bankCuits = findCuits(top.map(l => l.text).join('\n')).filter(c => c !== header.holderCuit);
  let accountLabelWords: string[] | null = null;
  const number = header.accounts[0]?.number;
  const accountLine = number ? lines.find(l => l.text.includes(number)) : null;
  if (accountLine) {
    const words = plain(accountLine.text.split(number!)[0]).split(/[^A-Z]+/).filter(w => ACCOUNT_WORDS.includes(w));
    if (words.length) accountLabelWords = [...new Set(words)].slice(0, 2);
  }
  const saldoLines = lines.filter(l => /SALDO/.test(plain(l.text)) && /\d,\d{2}|\d\.\d{2}/.test(l.text))
    .map(l => plain(l.text).replace(/[\d.,\/\-$]+/g, ' ').replace(/\s+/g, ' ').trim());
  return {
    bankKey: slug(header.bankName), bankName: header.bankName, detect, holder, bankCuits, accountLabelWords,
    openingLabels: saldoLines.slice(0, 1), closingLabels: saldoLines.slice(-1), amountStyle: detectAmountStyle(lines),
  };
}

export async function readPdf(fileName: string, buffer: Buffer, ctx: AIContext): Promise<ReadStatement> {
  const lines = await extractLines(buffer);
  let profile = detectProfile(lines);
  let learnedBank = false;
  let holder = profile ? applyHolder(profile, lines) : null;
  let aiAccounts: { number: string; currency: Currency }[] = [];
  if (!profile || !holder) {
    const header = await useAI(ctx, 'leer formato de banco', engine => engine.header({ text: headerText(lines) }));
    const learned = learnProfile(lines, header);
    learnedBank = !profile;
    profile = profile && profile.bankKey === learned.bankKey ? { ...profile, holder: learned.holder || profile.holder, bankCuits: learned.bankCuits } : learned;
    holder = { name: header.holderName, cuit: header.holderCuit };
    aiAccounts = header.accounts;
  }
  run(`INSERT INTO bank_profiles(bank_key, bank_name, profile, uses, updated) VALUES (?,?,?,1,?)
       ON CONFLICT(bank_key) DO UPDATE SET profile = excluded.profile, uses = uses + 1, updated = excluded.updated`,
    profile.bankKey, profile.bankName, JSON.stringify(profile), now());

  const parsed = parseStatement(lines, {
    amountStyle: profile.amountStyle, openingLabels: profile.openingLabels, closingLabels: profile.closingLabels,
    accountLabelWords: profile.accountLabelWords || undefined,
  });
  const accounts: ReadAccount[] = parsed.accounts.map((a, i) => {
    const fromAi = aiAccounts.find(x => x.number === a.number) || (!a.number ? aiAccounts[i] : undefined);
    return { number: a.number || fromAi?.number || 'Cuenta ' + (i + 1), currency: fromAi?.currency || a.currency, opening: a.opening, closing: a.closing, difference: balanceDifference(a), movements: a.movements };
  });
  return {
    fileName, bankKey: profile.bankKey, bankName: profile.bankName, holderName: holder.name, holderCuit: holder.cuit,
    accounts, periodFrom: parsed.periodFrom, periodTo: parsed.periodTo, learnedBank, warnings: parsed.warnings,
  };
}

export const knownBanks = () => one<{ n: number }>('SELECT COUNT(*) AS n FROM bank_profiles')!.n;
