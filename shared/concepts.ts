// Normalización de conceptos bancarios y diccionario de tipos neutros (compartido entre estudios).

const strip = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase();

/**
 * Clave estable de un concepto: mismo texto del banco => misma clave, aunque cambien
 * fechas, números de operación o referencias. Se conservan los CUIT (identifican la contraparte)
 * y los números cortos (por ejemplo, "LEY 25413").
 */
export function conceptKey(description: string): string {
  let s = strip(description);
  s = s.replace(/\b(\d{2})-?(\d{8})-?(\d)\b/g, (_m, a, b, c) => ` CUIT${a}${b}${c} `);
  s = s.replace(/\b\d{1,2}[\/\-.]\d{1,2}([\/\-.]\d{2,4})?\b/g, ' ');
  s = s.replace(/[^A-Z0-9 ]+/g, ' ');
  s = s.replace(/\b\d{6,}\b/g, ' ');
  s = s.replace(/\bCUIT(\d{11})\b/g, (m, d) => (/^(20|23|24|27|30|33|34)/.test(d) ? m : ' '));
  s = s.replace(/\b[A-Z]?\d+[A-Z]\d*\b/g, ' ');
  return s.replace(/\s+/g, ' ').trim();
}

export function similarity(a: string, b: string): number {
  const ta = new Set(a.split(' ').filter(w => w.length > 1));
  const tb = new Set(b.split(' ').filter(w => w.length > 1));
  if (!ta.size || !tb.size) return 0;
  let inter = 0;
  for (const w of ta) if (tb.has(w)) inter++;
  return inter / (ta.size + tb.size - inter);
}

export type ConceptType = {
  id: string;
  label: string;
  generic: boolean; // false => depende de la contraparte; nunca se comparte entre clientes
  pattern: RegExp;
  columns: RegExp; // cómo suele llamarse la columna (o la categoría) en un Excel contable
  prefer?: RegExp; // si varias columnas sirven, la que mejor corresponde
  auto?: boolean; // destino contable inequívoco: si la planilla tiene una sola columna para el tipo, se aplica sin preguntar
  side?: 'debit' | 'credit';
};

export const conceptTypes: ConceptType[] = [
  { id: 'impuesto_creditos', label: 'Impuesto a los créditos (Ley 25.413)', generic: true, auto: true, pattern: /^(?!.*GRAV).*(25\.?413|IMP.*(DEB|CRED)|IMPTRANS|LEY 25).*(CRED|S\/?CR|SOBRE CRED)|(CRED|S\/CR).*25\.?413/, columns: /25\.?413.*CR|CRED.*25\.?413|IMP.*CRED|LEY.*CR|S\/ ?CR/ },
  { id: 'impuesto_debitos', label: 'Impuesto a los débitos (Ley 25.413)', generic: true, auto: true, pattern: /^(?!.*GRAV).*(25\.?413|IMPTRANS|IMP.*DEB.*CRED|IMPUESTO.*CHEQUE|LEY 25)/, columns: /25\.?413|LEY|IMP.*DEB|IMP.*CHEQ/, prefer: /IMP.*DEB|S\/ ?DEB|25\.?413.*DEB/ },
  { id: 'sircreb', label: 'IIBB / SIRCREB', generic: true, auto: true, pattern: /SIRCREB|INGRESOS BRUTOS|IIBB|ING\.? BRUTOS|PERCEP.*IIBB/, columns: /SIRCREB|IIBB|BRUTOS/ },
  { id: 'percepcion_iva', label: 'Percepción de IVA', generic: true, auto: true, pattern: /PERCEP.*IVA|IVA.*PERCEP|RG ?2408|PERC\.? ?IVA/, columns: /PERCEP.*IVA|IVA.*PERCEP|PERC/ },
  { id: 'iva', label: 'IVA sobre gastos', generic: true, auto: true, pattern: /\bIVA\b/, columns: /^(?!.*PERC).*\bIVA\b/, prefer: /IVA.*(GRAL|GENERAL|21|BASIC)/ },
  { id: 'gastos_bancarios', label: 'Comisiones y gastos bancarios', generic: true, auto: true, pattern: /COMIS|MANTENIM|SERV.*CUENTA|CARGO|SELLAD|INTERES.*(DEUD|ADEL|DESC)|INTER\.? ?ADEL|GASTO.*BANC|PAQUETE|CHEQUERA|RESUMEN/, columns: /GASTO|BANCAR|COMIS/ },
  { id: 'fci_suscripcion', label: 'Suscripción de fondos (FCI)', generic: true, auto: true, pattern: /SUSCRIP|FCI.*(SUSC|INV)|FONDO.*COMUN.*SUSC/, columns: /FCI|INVERS|FONDO/ },
  { id: 'fci_rescate', label: 'Rescate de fondos (FCI)', generic: true, auto: true, pattern: /RESCATE|FCI.*RESC/, columns: /FCI|INVERS|FONDO|RESCATE/ },
  { id: 'plazo_fijo', label: 'Plazo fijo', generic: true, auto: true, pattern: /PLAZO FIJO|P\.? ?FIJO/, columns: /PLAZO|INVERS/ },
  { id: 'impuestos_afip', label: 'Pago de impuestos (AFIP/ARCA, VEP)', generic: true, auto: true, pattern: /AFIP|ARCA|\bVEP\b|DGI|ANSES|RENTAS|ARBA|AGIP|F\.? ?931/, columns: /IMPUEST|AFIP|ARCA|FISCAL/ },
  { id: 'sueldos', label: 'Sueldos y haberes', generic: true, auto: true, pattern: /HABERES|SUELDO|ACRED.*HABER|PAGO.*HABER|REMUNERAC/, columns: /HABER|SUELDO|REMUNER/ },
  { id: 'extraccion', label: 'Extracciones y retiros en efectivo', generic: true, auto: true, pattern: /EXTRAC|RETIRO|CAJERO|ATM|EFECTIVO.*(RET|EXT)|OPERACION EN EFECTIVO/, columns: /RETIRO|EXTRAC|EFECTIVO/, side: 'debit' },
  { id: 'deposito_efectivo', label: 'Depósito en efectivo', generic: true, auto: true, pattern: /DEP.*EF|DEPOSITO EN EFECTIVO|DEP\.? ?EFVO/, columns: /DEPOSIT|EFECTIVO|DEP.*EF/, side: 'credit' },
  { id: 'deposito_cheque', label: 'Depósito de cheques', generic: true, pattern: /DEP.*CHEQ|CHEQUE.*DEPOS|CANJE|ECHEQ.*(DEP|ACRED)/, columns: /CHEQ|DEPOSIT|COBRO/, side: 'credit' },
  { id: 'cheque_pagado', label: 'Cheques pagados', generic: true, pattern: /CHEQUE|ECHEQ|CH\.? ?PAG/, columns: /CHEQ|PAGO/, side: 'debit' },
  { id: 'cobro_tarjetas', label: 'Liquidación de tarjetas / Posnet', generic: true, pattern: /POSNET|LAPOS|PRISMA|FIRST DATA|FISERV|LIQ.*(TARJ|VISA|MASTER)|MERCADO ?PAGO|PAYWAY/, columns: /COBRO|VENTA|TARJ/, side: 'credit' },
  { id: 'debito_automatico', label: 'Débito automático y servicios', generic: true, pattern: /DEB\.? ?AUT|DEBITO AUTOMATICO|PAGO.*SERV|SEGURO|EDENOR|EDESUR|METROGAS|TELEFONICA|PERSONAL|CLARO|MOVISTAR/, columns: /SERVIC|PAGO|OTROS/, side: 'debit' },
  { id: 'prestamo', label: 'Préstamos', generic: true, pattern: /PRESTAMO|CUOTA PREST|ACRED.*PREST/, columns: /PRESTAM/ },
  { id: 'transferencia_propia', label: 'Transferencia entre cuentas propias', generic: true, pattern: /ENTRE CUENTAS|MISMO TIT|CTAS? PROPIAS|TRANSF.*PROPIA|^(?!.*DIST).*\b(TRF|TRANSF|TRANS)\b.*\bMISMO\b/, columns: /PROPIA|MISMO TIT|ENTRE CUENTAS|TRANSF/ },
  { id: 'transferencia_recibida', label: 'Transferencia recibida', generic: false, pattern: /TRANSF|TRF|CREDITO INMEDIATO|DEBIN|ACREDITACION/, columns: /COBRO|VENTA|CLIENTE/, side: 'credit' },
  { id: 'transferencia_enviada', label: 'Transferencia enviada / pago a proveedor', generic: false, pattern: /TRANSF|TRF|PAGO|DEBIN|PROVEED/, columns: /PAGO|PROVEED/, side: 'debit' },
  { id: 'otros', label: 'Otros', generic: false, pattern: /.^/, columns: /OTROS|VARIOS/ },
];

export const typeById = (id: string) => conceptTypes.find(t => t.id === id);

/** Clasificación de tipo por palabras clave (sirve como motor local y como pista para la IA). */
export function guessType(description: string, side: 'debit' | 'credit', ownCuit?: string | null): ConceptType {
  const text = strip(description);
  // El CUIT del propio titular en el texto es una transferencia entre sus cuentas, salvo que diga "distinto titular".
  const own = (ownCuit || '').replace(/\D/g, '');
  if (own.length === 11 && text.replace(/[^0-9A-Z]/g, ' ').replace(/(\d)[\s-]+(?=\d)/g, '$1').includes(own) && !/\bDIST/.test(text)) return typeById('transferencia_propia')!;
  for (const type of conceptTypes) {
    if (type.side && type.side !== side) continue;
    if (type.pattern.test(text)) return type;
  }
  return side === 'credit' ? typeById('transferencia_recibida')! : typeById('transferencia_enviada')!;
}

export const conceptTypeIds = conceptTypes.map(t => t.id);
