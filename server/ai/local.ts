// Motor local: heurísticas sin costo. Se usa sin clave de OpenAI, al agotar el presupuesto
// mensual del estudio o si la IA no responde. Estima los tokens que habría usado la IA real
// para que el panel de consumo sirva para presupuestar.
import type { AIEngine, ChatInput, ClassifyInput, HeaderInput, TemplateInput, Usage } from './types.js';
import { guessType, conceptKey, similarity, type ConceptType } from '../../shared/concepts.js';
import { destText, makeDest } from '../../shared/dest.js';
import type { Side, TemplateColumn, TemplateStructure } from '../../shared/types.js';
import { currencyOf, findCuits } from '../pdf/statement.js';

const strip = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase();
const estimate = (input: unknown, output: unknown): Usage => ({
  input: Math.ceil(JSON.stringify(input).length / 3.5) + 600,
  output: Math.ceil(JSON.stringify(output).length / 3.5) + 150,
});

/**
 * Destino para un tipo de concepto: primero la columna cuyo título lo nombra; si la planilla es por categoría,
 * también las categorías que el estudio escribió el año pasado en cada columna. Confianza alta solo si no hay dudas.
 */
export function pickColumn(columns: TemplateColumn[], type: ConceptType, side: Side): { column: string | null; confidence: number } {
  const sameSide = columns.filter(c => c.side === side);
  const conceptIn = (c: TemplateColumn) => {
    const list = c.concepts || [];
    return (list.find(x => type.columns.test(strip(x.text))) || list[0])?.text || null;
  };
  const dest = (c: TemplateColumn) => makeDest(c.label, conceptIn(c));
  if (type.id !== 'otros') {
    const base = type.generic ? 0.7 : 0.45;
    for (const re of [type.prefer, type.columns]) {
      if (!re) continue;
      const hits = sameSide.filter(c => re.test(strip(c.label)));
      if (hits.length) return { column: dest(hits[0]), confidence: hits.length === 1 && type.generic ? 0.9 : base };
    }
    // Planilla por categoría: la columna donde el estudio más usó una categoría que corresponde al tipo.
    const used = sameSide.flatMap(c => (c.concepts || []).filter(x => type.columns.test(strip(x.text))).map(x => ({ c, x })))
      .sort((a, b) => b.x.count - a.x.count);
    if (used.length) {
      const [best, second] = used;
      const clear = !second || best.x.count >= 4 * second.x.count;
      return { column: makeDest(best.c.label, best.x.text), confidence: clear && type.generic ? 0.85 : base };
    }
  }
  const fallback = sameSide.find(c => /OTROS|VARIOS/.test(strip(c.label)))
    || sameSide.find(c => (side === 'credit' ? /COBRO|VENTA/ : /PAGO/).test(strip(c.label)))
    || sameSide[0];
  return { column: fallback ? dest(fallback) : null, confidence: 0.25 };
}

export function guessSide(label: string): Side {
  const t = strip(label);
  if (/25\.?413|LEY|IMP|PERCEP|SIRCREB|IIBB|IVA|GASTO|COMIS|PAGO|RETIRO|EXTRAC|HABERES|SUELDO|DEBITO|EGRESO|PROVEED|SERVIC/.test(t)) return 'debit';
  if (/COBRO|VENTA|DEPOSIT|INGRESO|ACREDIT|RESCATE|CREDITO|RECIBID|CLIENTE/.test(t)) return 'credit';
  return 'debit';
}

const MONTH = /^(ENERO|FEBRERO|MARZO|ABRIL|MAYO|JUNIO|JULIO|AGOSTO|SEPTIEMBRE|SETIEMBRE|OCTUBRE|NOVIEMBRE|DICIEMBRE)\b/;

type Cell = { col: string; row: number; value: string; numeric: boolean };
function parseGrid(grid: string): Cell[] {
  const cells: Cell[] = [];
  for (const line of grid.split('\n')) {
    const m = /^R(\d+):\s*(.*)$/.exec(line);
    if (!m) continue;
    for (const part of m[2].split(' | ')) {
      const c = /^([A-Z]+)=(.*)$/.exec(part);
      if (c) cells.push({ col: c[1], row: Number(m[1]), value: c[2], numeric: /^-?\d+(\.\d+)?$/.test(c[2]) });
    }
  }
  return cells;
}

export function analyzeGrid(sheet: string, grid: string): TemplateStructure | null {
  const cells = parseGrid(grid);
  const rows = [...new Set(cells.map(c => c.row))].sort((a, b) => a - b);
  for (const row of rows) {
    const inRow = cells.filter(c => c.row === row && !c.numeric);
    const date = inRow.find(c => /^FECHA$/.test(strip(c.value)));
    const desc = inRow.find(c => /CONCEPTO|DESCRIPCION|DETALLE/.test(strip(c.value)));
    if (!date || !desc) continue;
    const columns = inRow.filter(c => c !== date && c !== desc && c.value.trim() && !/SALDO|TOTAL|REFERENCIA|COMPROBANTE/.test(strip(c.value)))
      .map(c => ({ col: c.col, label: c.value.trim(), side: guessSide(c.value) }));
    if (!columns.length) continue;
    const above = cells.filter(c => c.row < row);
    const valueRightOf = (label: RegExp) => {
      const hit = above.find(c => label.test(strip(c.value)));
      if (!hit) return null;
      const right = above.filter(c => c.row === hit.row && c.col.localeCompare(hit.col) > 0 && (c.col.length === hit.col.length)).sort((a, b) => a.col.localeCompare(b.col));
      const target = right.find(c => c.numeric) || right[0];
      return target ? target.col + String(hit.row) : null;
    };
    const opening = valueRightOf(/SALDO (INICIAL|ANTERIOR)/);
    const closing = valueRightOf(/SALDO FINAL|SALDO AL CIERRE/);
    const period = above.find(c => MONTH.test(strip(c.value)));
    let firstDataRow = row + 1;
    const dataRows = rows.filter(r => r > row && cells.some(c => c.row === r && c.col === desc.col && c.value.trim()));
    if (dataRows.length) firstDataRow = dataRows[0];
    return {
      sheet, headerRow: row, firstDataRow, dateCol: date.col, descCol: desc.col, columns,
      openingCell: opening,
      closingCell: closing,
      periodCell: period ? period.col + period.row : null,
      clientCell: null,
    };
  }
  return null;
}

// Bancos argentinos conocidos: el nombre suele estar en el logo (imagen) y aparecer como texto solo al pie.
const BANKS: [RegExp, string][] = [
  [/\bMACRO\b/, 'Banco Macro'], [/GALICIA/, 'Banco Galicia'], [/SANTANDER/, 'Banco Santander'], [/\bBBVA\b|FRANCES/, 'BBVA'],
  [/NACION ARGENTINA|BANCO NACION|\bBNA\b/, 'Banco Nación'], [/PROVINCIA DE BUENOS AIRES|BANCO PROVINCIA/, 'Banco Provincia'],
  [/\bICBC\b/, 'ICBC'], [/CREDICOOP/, 'Banco Credicoop'], [/PATAGONIA/, 'Banco Patagonia'], [/SUPERVIELLE/, 'Banco Supervielle'],
  [/HIPOTECARIO/, 'Banco Hipotecario'], [/BANCO CIUDAD|CIUDAD DE BUENOS AIRES/, 'Banco Ciudad'], [/BANCO DE SANTA FE|NUEVO BANCO DE SANTA FE/, 'Banco de Santa Fe'],
  [/BANCO DE ENTRE RIOS|NUEVO BANCO DE ENTRE RIOS/, 'Banco de Entre Ríos'], [/BANCO DE CORDOBA|BANCOR\b/, 'Bancor'], [/COMAFI/, 'Banco Comafi'],
  [/\bHSBC\b/, 'HSBC'], [/\bITAU\b/, 'Banco Itaú'], [/BRUBANK/, 'Brubank'], [/BANCO DEL SOL/, 'Banco del Sol'], [/COLUMBIA/, 'Banco Columbia'],
];

function bankNameOf(up: string[]): string {
  // Los renglones de movimientos (empiezan con fecha) pueden nombrar otros bancos.
  const candidates = up.filter(l => !/^\d{1,2}[\/\-.]\d{1,2}/.test(l));
  for (const [re, name] of BANKS) if (candidates.some(l => re.test(l))) return name;
  const line = candidates.find(l => /\bBANCO\s+[A-Z]/.test(l));
  if (!line) return 'Banco sin identificar';
  const raw = /\bBANCO\s+(DE\s+LA\s+|DEL\s+|DE\s+)?[A-Z]+/.exec(line)![0];
  return raw.replace(/\b\w+/g, w => w[0] + w.slice(1).toLowerCase());
}

export const localEngine: AIEngine = {
  mode: 'local',
  model: 'motor local',
  async header({ text }: HeaderInput) {
    const lines = text.split('\n').map(l => l.trim()).filter(Boolean);
    const up = lines.map(strip);
    const bankName = bankNameOf(up);
    let holderName = '';
    for (let i = 0; i < up.length; i++) {
      const m = /^(SR\(?ES\)?|SRES|SENOR(?:ES)?|TITULAR(?:ES)?|RAZON SOCIAL|CLIENTE)\s*[:.]?\s*(.*)$/.exec(up[i]);
      if (!m) continue;
      // Lo que está a la derecha en otra columna (sucursal, domicilio) no es el titular.
      const rest = lines[i].slice(lines[i].length - m[2].length).trim();
      const sameLine = rest.startsWith('|') ? '' : rest.split(' | ')[0];
      const candidate = sameLine.trim() || (lines[i + 1] || '').split(' | ')[0];
      holderName = candidate.replace(/\b(CUIT|C\.U\.I\.T).*$/i, '').replace(/^[\s:.|-]+/, '').trim();
      if (holderName) break;
    }
    // CUIT del banco: el que está en el mismo renglón que su nombre.
    const bankCuits = new Set(findCuits(up.filter(l => /\bBANCO\b|S\.A\./.test(l) && !l.includes(strip(holderName || '#'))).join(' ')));
    const cuits = findCuits(text.replace(/ \| /g, ' ')).filter(c => !bankCuits.has(c));
    const holderIndex = holderName ? up.findIndex(l => l.includes(strip(holderName))) : -1;
    const plainLines = lines.map(l => l.replace(/ \| /g, ' '));
    const afterHolder = holderIndex >= 0 ? findCuits(plainLines.slice(holderIndex, holderIndex + 4).join(' ')).filter(c => !bankCuits.has(c)) : [];
    const accounts: { number: string; currency: 'ARS' | 'USD' }[] = [];
    for (const line of plainLines.filter(l => !/^\d{1,2}[\/\-.]\d{1,2}/.test(l))) {
      const m = /(CUENTA|CTA|CAJA DE AHORRO|C\.C\.|CC)\b[^\d]*?([\d][\d\-\/.]{3,}\d)/i.exec(line);
      if (m && m[2].replace(/\D/g, '').length !== 22 && !accounts.some(a => a.number === m[2])) accounts.push({ number: m[2], currency: currencyOf(line) || 'ARS' });
    }
    const result = { bankName, holderName: holderName || 'Cliente sin nombre', holderCuit: afterHolder[0] || cuits[0] || null, accounts };
    return { result, usage: estimate(text, result) };
  },
  async template({ sheets }: TemplateInput) {
    for (const s of sheets) {
      const structure = analyzeGrid(s.name, s.grid);
      if (structure) return { result: structure, usage: estimate(sheets, structure) };
    }
    throw new Error('No encontré en el Excel una fila de títulos con "Fecha" y "Concepto". Revisá que sea la planilla de conciliación.');
  },
  async classify({ columns, concepts, examples, ownCuit }: ClassifyInput) {
    const items = concepts.map(c => {
      const key = conceptKey(c.text);
      const near = examples.filter(e => e.side === c.side).map(e => ({ e, s: similarity(key, conceptKey(e.text)) })).sort((a, b) => b.s - a.s)[0];
      const type = guessType(c.text, c.side, ownCuit);
      if (near && near.s >= 0.5 && !type.id.startsWith('transferencia')) {
        return { id: c.id, column: near.e.column, type: type.id, confidence: 0.6, reason: `Parecido a "${near.e.text}"` };
      }
      const pick = pickColumn(columns, type, c.side);
      return { id: c.id, column: pick.column, type: type.id, confidence: pick.confidence, reason: type.label };
    });
    const result = { items };
    return { result, usage: estimate({ columns, concepts, examples }, result) };
  },
  async chat({ message, columns, questions }: ChatInput) {
    const text = strip(message);
    // Se reconoce la columna por su título completo, por su parte de abajo ("PAGOS") o por una categoría del estudio.
    const names = columns.flatMap(c => [
      { c, name: c.label, concept: null as string | null },
      ...(c.label.includes(' · ') ? [{ c, name: c.label.slice(c.label.lastIndexOf(' · ') + 3), concept: null }] : []),
      ...(c.concepts || []).map(x => ({ c, name: x.text, concept: x.text })),
    ]).sort((a, b) => b.name.length - a.name.length);
    const hit = names.find(n => strip(n.name).length > 2 && text.includes(strip(n.name)));
    const column = hit ? { ...hit.c, label: makeDest(hit.c.label, hit.concept || (hit.c.concepts?.[0]?.text ?? null)) } : undefined;
    const stop = new Set(['LAS', 'LOS', 'DE', 'DEL', 'LA', 'EL', 'SON', 'VAN', 'VA', 'ES', 'EN', 'A', 'AL', 'COMO', 'PARA', 'TODAS', 'TODOS', 'QUE', 'Y', 'O', 'UN', 'UNA', 'CON', 'POR']);
    const colWords = new Set(hit ? strip(hit.name + ' ' + hit.c.label).split(/\W+/) : []);
    const words = text.split(/[^A-Z0-9]+/).filter(w => w.length > 2 && !stop.has(w) && !colWords.has(w));
    const singular = (w: string) => w.replace(/(ES|S)$/, '');
    // Se queda con las dudas que comparten más palabras con el mensaje ("cheque canje interno" no toma todos los cheques).
    const scored = questions.map(q => {
      const qWords = strip(q.text).split(/[^A-Z0-9]+/).map(singular);
      return { q, score: words.filter(w => qWords.includes(singular(w)) || qWords.some(x => x.length > 3 && singular(w).startsWith(x.slice(0, 5)))).length };
    });
    const best = Math.max(0, ...scored.map(x => x.score));
    const hits = best ? scored.filter(x => x.score === best).map(x => x.q) : [];
    let result;
    if (column && hits.length) {
      result = { reply: `Listo: ${hits.length === 1 ? 'el concepto' : `los ${hits.length} conceptos`} ${hits.map(h => `"${h.text}"`).join(', ')} ${hits.length === 1 ? 'va' : 'van'} a ${destText(column.label)}.`, assignments: [{ questionIds: hits.map(h => h.id), column: column.label }] };
    } else if (column) {
      result = { reply: `Entendí la columna ${destText(column.label)}, pero no encontré a qué concepto pendiente te referís. Probá con una palabra del concepto, por ejemplo: "las transferencias de López van a ${destText(column.label)}".`, assignments: [] };
    } else {
      result = { reply: `No encontré la columna. Las columnas de tu Excel son: ${columns.map(c => c.label).join(', ')}.`, assignments: [] };
    }
    return { result, usage: estimate({ message, questions, columns }, result) };
  },
};
