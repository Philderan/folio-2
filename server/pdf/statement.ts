import type { Line, Token } from './extract.js';
import { plain } from './extract.js';
import type { Currency } from '../../shared/types.js';

export type RawMovement = { date: string; description: string; debit: number; credit: number; balance: number | null; page: number };
export type RawAccount = { number: string; currency: Currency; label: string; opening: number | null; closing: number | null; movements: RawMovement[] };
export type ParsedStatement = { accounts: RawAccount[]; year: number; periodFrom: string | null; periodTo: string | null; warnings: string[] };

export type ReadingHints = {
  openingLabels?: string[];
  closingLabels?: string[];
  accountLabelWords?: string[];
  amountStyle?: 'es' | 'en';
};

const AMOUNT_ES = /^\(?-?\$?(\d{1,3}(\.\d{3})+|\d+),\d{2}-?\)?$/;
const AMOUNT_EN = /^\(?-?\$?(\d{1,3}(,\d{3})+|\d+)\.\d{2}-?\)?$/;
const DATE = /^(\d{1,2})[\/\-.](\d{1,2})(?:[\/\-.](\d{2}|\d{4}))?$/;
const CUIT = /\b(20|23|24|27|30|33|34)-?\d{8}-?\d\b/;

export function parseAmount(text: string, style: 'es' | 'en' = 'es'): number | null {
  const t = text.trim();
  if (!(style === 'es' ? AMOUNT_ES : AMOUNT_EN).test(t)) return null;
  const negative = t.startsWith('-') || t.endsWith('-') || t.startsWith('(') || t.startsWith('-$');
  const digits = t.replace(/[()$\-]/g, '');
  const value = style === 'es' ? Number(digits.replaceAll('.', '').replace(',', '.')) : Number(digits.replaceAll(',', ''));
  return Math.round(value * 100) / 100 * (negative ? -1 : 1);
}
const cents = (n: number) => Math.round(n * 100);

export function detectAmountStyle(lines: Line[]): 'es' | 'en' {
  let es = 0, en = 0;
  for (const l of lines) for (const t of l.tokens) { if (AMOUNT_ES.test(t.text)) es++; else if (AMOUNT_EN.test(t.text)) en++; }
  return en > es ? 'en' : 'es';
}

export function currencyOf(text: string): Currency | null {
  const t = plain(text);
  if (/DOLAR|U\$S|U\$D|\bUSD\b|\bUS\$/.test(t)) return 'USD';
  if (/PESOS|\$|\bARS\b/.test(t)) return 'ARS';
  return null;
}

const ACCOUNT_WORDS = /\b(CUENTA|CTA|CAJA DE AHORRO|C\.?C\.?|CC|CA)\b/;
const ACCOUNT_NUMBER = /^(?=.*\d)[\d][\d\-\/.]{3,}\d$/;
function accountIn(line: Line, hints: ReadingHints): string | null {
  const t = plain(line.text);
  const words = hints.accountLabelWords?.length ? hints.accountLabelWords : null;
  if (words ? !words.every(w => t.includes(w)) : !ACCOUNT_WORDS.test(t)) return null;
  if (/SALDO|TOTAL|CBU\s*\d{22}$/.test(t) && !/NRO|N°|NUMERO/.test(t)) return null;
  for (const token of line.tokens) {
    const v = token.text.replace(/[:,;]$/, '');
    if (!ACCOUNT_NUMBER.test(v)) continue;
    const digits = v.replace(/\D/g, '');
    if (digits.length === 22 || digits.length < 4 || CUIT.test(v) || DATE.test(v)) continue;
    if (AMOUNT_ES.test(v) || AMOUNT_EN.test(v)) continue;
    return v;
  }
  return null;
}

type Columns = { debit: number; credit: number; balance: number | null; reference: number | null };
function columnsIn(line: Line): Columns | null {
  const find = (re: RegExp) => line.tokens.find(t => re.test(plain(t.text)));
  const center = (t: Token) => t.x + t.w / 2;
  const date = find(/^FECHA$/);
  const debit = find(/^(DEBITOS?|DEBE|EGRESOS?|RETIROS?)$/);
  const credit = find(/^(CREDITOS?|HABER|INGRESOS?|DEPOSITOS?)$/);
  if (!date || !debit || !credit) return null;
  const balance = find(/^SALDOS?$/);
  // Columna de referencia o comprobante: no es parte del concepto.
  const reference = find(/^(REFERENCIA|REF\.?|COMPROBANTE|COMPROB\.?|NRO\.?\s*COMP\.?|DOCUMENTO)$/);
  return { debit: center(debit), credit: center(credit), balance: balance ? center(balance) : null, reference: reference && reference.x < Math.min(debit.x, credit.x) ? reference.x : null };
}

const OPENING = /SALDO\s+(ANTERIOR|INICIAL|ULTIMO\s+EXTRACTO|AL\s+INICIO|DEL\s+PERIODO\s+ANTERIOR)/;
const CLOSING = /SALDO\s+(FINAL|ACTUAL|AL\b|AL\s+DIA|AL\s+CIERRE)/;
const matches = (text: string, labels: string[] | undefined, fallback: RegExp) =>
  (labels || []).some(l => l && text.includes(l)) || fallback.test(text);

function toIso(token: string, year: number, periodEndMonth: number | null): string | null {
  const m = DATE.exec(token);
  if (!m) return null;
  const d = Number(m[1]), mo = Number(m[2]);
  if (d < 1 || d > 31 || mo < 1 || mo > 12) return null;
  let y = m[3] ? Number(m[3].length === 2 ? '20' + m[3] : m[3]) : year;
  if (!m[3] && periodEndMonth && mo > periodEndMonth + 1) y = year - 1;
  return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** Lector genérico: funciona con la mayoría de los resúmenes que tienen fecha al inicio del renglón y saldos. */
export function parseStatement(lines: Line[], hints: ReadingHints = {}): ParsedStatement {
  const style = hints.amountStyle || detectAmountStyle(lines);
  const warnings: string[] = [];
  // Año y período: tomamos las fechas completas del encabezado (primeros renglones).
  const fullDates = lines.slice(0, 60).flatMap(l => l.tokens.map(t => t.text.replace(/[,;:]$/, '')))
    .map(t => DATE.exec(t)).filter((m): m is RegExpExecArray => !!m && !!m[3])
    .map(m => ({ y: Number(m[3].length === 2 ? '20' + m[3] : m[3]), m: Number(m[2]), d: Number(m[1]) }))
    .filter(d => d.m >= 1 && d.m <= 12);
  const last = fullDates.sort((a, b) => a.y - b.y || a.m - b.m || a.d - b.d).at(-1);
  const year = last?.y || new Date().getFullYear();
  const periodEndMonth = last?.m || null;

  const accounts: RawAccount[] = [];
  let current: RawAccount | null = null;
  let columns: Columns | null = null;
  let lastMovement: RawMovement | null = null;
  const ensure = () => {
    if (!current) { current = { number: '', currency: 'ARS', label: '', opening: null, closing: null, movements: [] }; accounts.push(current); }
    return current;
  };

  for (const line of lines) {
    const text = plain(line.text);
    const cols = columnsIn(line);
    if (cols) { columns = cols; lastMovement = null; continue; }

    const number = accountIn(line, hints);
    if (number) {
      const existing = accounts.find(a => a.number === number);
      if (existing) current = existing;
      else if (current && !current.number) { current.number = number; current.label = line.text; current.currency = currencyOf(line.text) || current.currency; }
      else { current = { number, currency: currencyOf(line.text) || 'ARS', label: line.text, opening: null, closing: null, movements: [] }; accounts.push(current); }
      lastMovement = null;
      continue;
    }

    const amounts = line.tokens
      .map(t => ({ t, v: parseAmount(t.text, style) }))
      .filter((a): a is { t: Token; v: number } => a.v !== null);

    if (/SALDO/.test(text) && amounts.length && !DATE.test(line.tokens[0]?.text || '')) {
      const value = amounts[amounts.length - 1].v;
      const account = ensure();
      if (matches(text, hints.openingLabels, OPENING)) { if (!account.movements.length && account.opening === null) account.opening = value; }
      else if (matches(text, hints.closingLabels, CLOSING)) account.closing = value;
      lastMovement = null;
      continue;
    }

    const first = line.tokens[0];
    const date = first ? toIso(first.text, year, periodEndMonth) : null;
    if (date && amounts.length) {
      const descEnd = columns?.reference != null ? columns.reference - 2 : Infinity;
      const descTokens = line.tokens.slice(1).filter(t => !amounts.some(a => a.t === t) && t.x < amounts[0].t.x && t.x < descEnd);
      const description = descTokens.map(t => t.text).join(' ').trim();
      if (/^SALDO\b/.test(plain(description))) {
        const account = ensure();
        if (/ANTERIOR|INICIAL/.test(plain(description)) && account.opening === null && !account.movements.length) account.opening = amounts.at(-1)!.v;
        else account.closing = amounts.at(-1)!.v;
        continue;
      }
      const account = ensure();
      let balance: number | null = null;
      let value: { t: Token; v: number } = amounts[0];
      let side: 'debit' | 'credit' | null = null;
      const center = (t: Token) => t.x + t.w / 2;
      if (columns) {
        const cols = columns;
        const nearest = (t: Token) => {
          const options: [string, number][] = [['debit', cols.debit], ['credit', cols.credit]];
          if (cols.balance !== null) options.push(['balance', cols.balance]);
          return options.sort((a, b) => Math.abs(center(t) - a[1]) - Math.abs(center(t) - b[1]))[0][0];
        };
        for (const a of amounts) {
          const kind = nearest(a.t);
          if (kind === 'balance') balance = a.v;
          else if (side === null) { side = kind as 'debit' | 'credit'; value = a; }
        }
      } else if (amounts.length >= 2) {
        balance = amounts.at(-1)!.v;
        value = amounts.at(-2)!;
      }
      const previous = account.movements.at(-1)?.balance ?? account.opening;
      if (balance !== null && previous !== null && previous !== undefined) {
        const delta = cents(balance) - cents(previous);
        if (Math.abs(Math.abs(delta) - Math.abs(cents(value.v))) <= 1) side = delta < 0 ? 'debit' : 'credit';
      }
      if (side === null) side = value.v < 0 ? 'debit' : 'credit';
      const amount = Math.abs(value.v);
      const movement: RawMovement = { date, description, debit: side === 'debit' ? amount : 0, credit: side === 'credit' ? amount : 0, balance, page: line.page };
      account.movements.push(movement);
      lastMovement = movement;
      continue;
    }

    // Renglón de continuación: descripción partida en dos líneas, sin fecha ni importes.
    if (lastMovement && !amounts.length && !date && line.text.length < 70 && !/TOTAL|TRANSPORTE|PAGINA|HOJA|SALDO/.test(text)) {
      lastMovement.description = (lastMovement.description + ' ' + line.text).trim();
      lastMovement = null;
      continue;
    }
    lastMovement = null;
  }

  for (const account of accounts) {
    const movements = account.movements;
    if (account.opening === null && movements[0]?.balance != null) {
      const first = movements[0];
      account.opening = Math.round((first.balance! - first.credit + first.debit) * 100) / 100;
    }
    if (account.closing === null && movements.at(-1)?.balance != null) account.closing = movements.at(-1)!.balance;
  }
  const dates = accounts.flatMap(a => a.movements.map(m => m.date)).sort();
  if (!dates.length) warnings.push('No encontré movimientos en el PDF.');
  // El período impreso ("Periodo del Extracto: 29/05/2026 al 28/06/2026") dice qué días cubre el resumen,
  // aunque el primer o el último día no tengan movimientos. Solo se usa si contiene a los movimientos.
  const printed = printedPeriod(lines);
  const fits = printed && (!dates.length || (printed.from <= dates[0] && dates.at(-1)! <= printed.to));
  return { accounts: accounts.filter(a => a.movements.length || a.number), year,
    periodFrom: fits ? printed.from : dates[0] || null, periodTo: fits ? printed.to : dates.at(-1) || null, warnings };
}

const FULL_DATE = String.raw`(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4}|\d{2})`;
function printedPeriod(lines: Line[]): { from: string; to: string } | null {
  const re = new RegExp(`${FULL_DATE}\\s*(?:AL|A|HASTA|-|–)\\s*${FULL_DATE}`, 'i');
  const iso = (d: string, m: string, y: string) => `${y.length === 2 ? '20' + y : y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  for (const line of lines.slice(0, 60)) {
    const match = re.exec(line.tokens.map(t => t.text).join(' '));
    if (!match) continue;
    const from = iso(match[1], match[2], match[3]), to = iso(match[4], match[5], match[6]);
    const span = (Date.parse(to) - Date.parse(from)) / 864e5;
    if (Number.isFinite(span) && span >= 0 && span <= 400) return { from, to };
  }
  return null;
}

export function balanceDifference(account: RawAccount): number | null {
  if (account.opening === null || account.closing === null) return null;
  const total = account.movements.reduce((s, m) => s + cents(m.credit) - cents(m.debit), cents(account.opening));
  return (total - cents(account.closing)) / 100;
}

export function findCuits(text: string): string[] {
  return [...text.matchAll(new RegExp(CUIT.source, 'g'))].map(m => m[0].replace(/\D/g, '')).map(d => `${d.slice(0, 2)}-${d.slice(2, 10)}-${d.slice(10)}`);
}
