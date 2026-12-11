import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { HttpError } from '../errors.js';

export type Token = { x: number; w: number; text: string };
export type Line = { page: number; y: number; tokens: Token[]; text: string };

/** Extrae el texto del PDF como renglones con posición horizontal de cada palabra. */
export async function extractLines(buffer: Buffer): Promise<Line[]> {
  if (!buffer.subarray(0, 1024).includes(Buffer.from('%PDF-'))) throw new HttpError(400, 'El archivo no es un PDF válido. Descargalo de nuevo desde el home banking.');
  let doc;
  try {
    doc = await getDocument({ data: new Uint8Array(buffer), useSystemFonts: true, verbosity: 0 }).promise;
  } catch (error) {
    if (/password/i.test(String((error as Error)?.name))) throw new HttpError(400, 'El PDF tiene contraseña. Subí una copia sin protección.');
    throw new HttpError(400, 'No pude abrir el PDF. Descargalo de nuevo desde el home banking.');
  }
  const lines: Line[] = [];
  try {
    for (let p = 1; p <= Math.min(doc.numPages, 200); p++) {
      const content = await (await doc.getPage(p)).getTextContent();
      const pageLines: { y: number; tokens: Token[] }[] = [];
      for (const item of content.items) {
        if (!('str' in item) || !item.str.trim()) continue;
        const x = item.transform[4], y = item.transform[5], w = item.width || item.str.length * 4;
        let line = pageLines.find(l => Math.abs(l.y - y) < 2.5);
        if (!line) { line = { y, tokens: [] }; pageLines.push(line); }
        // Partimos cada fragmento en palabras y estimamos su posición.
        const text = item.str;
        const per = w / Math.max(text.length, 1);
        const re = /\S+/g;
        let m: RegExpExecArray | null;
        while ((m = re.exec(text))) line.tokens.push({ x: x + m.index * per, w: m[0].length * per, text: m[0] });
      }
      pageLines.sort((a, b) => b.y - a.y);
      for (const l of pageLines) {
        l.tokens.sort((a, b) => a.x - b.x);
        lines.push({ page: p, y: l.y, tokens: l.tokens, text: l.tokens.map(t => t.text).join(' ') });
      }
    }
  } finally {
    await doc.destroy();
  }
  if (lines.map(l => l.text).join('').length < 60) {
    throw new HttpError(400, 'El PDF no tiene texto: parece escaneado o una foto. Folio necesita el resumen digital descargado del home banking.');
  }
  return lines;
}

export const plain = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase();

/** Texto del renglón separando con " | " los bloques que están lejos entre sí (columnas del encabezado). */
export function segmentedText(line: Line, gap = 18): string {
  let out = '';
  let end = -Infinity;
  for (const t of line.tokens) {
    if (out) out += t.x - end > gap ? ' | ' : ' ';
    out += t.text;
    end = t.x + t.w;
  }
  return out;
}
