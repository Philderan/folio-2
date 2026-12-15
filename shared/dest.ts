// Destino de un movimiento: columna del Excel y, en planillas por categoría, el concepto que escribe el estudio.
// Se guarda como un solo texto ("DEBITACIONES · PAGOS » Pagos a Proveedores") para que reglas y respuestas no cambien de forma.
export const DEST_SEP = ' » ';

export const destLabel = (dest: string) => { const i = dest.indexOf(DEST_SEP); return i < 0 ? dest : dest.slice(0, i); };
export const destConcept = (dest: string): string | null => { const i = dest.indexOf(DEST_SEP); return i < 0 ? null : dest.slice(i + DEST_SEP.length); };
export const makeDest = (label: string, concept?: string | null) => (concept ? `${label}${DEST_SEP}${concept}` : label);
export const validDest = (labels: Set<string>, dest: string | null | undefined): dest is string => !!dest && labels.has(destLabel(dest));

/** Texto corto para mostrar: "PAGOS — Pagos a Proveedores". */
export function destText(dest: string): string {
  const label = destLabel(dest);
  const short = label.includes(' · ') ? label.slice(label.lastIndexOf(' · ') + 3) : label;
  const concept = destConcept(dest);
  return concept ? `${short} — ${concept}` : label;
}
