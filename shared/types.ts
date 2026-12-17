// Tipos compartidos entre el servidor y la web.
export type Side = 'debit' | 'credit';
export type Currency = 'ARS' | 'USD';
export type PlanId = 'starter' | 'estudio' | 'grande';

export type Plan = {
  id: PlanId;
  name: string;
  priceUsd: number;
  statementsPerYear: number;
  users: number | null;
  aiBudgetUsd: number;
  highlight?: boolean;
};

/** concepts: categorías que el estudio escribe en la columna de concepto para esta columna (planillas por categoría). */
export type TemplateColumn = { col: string; label: string; side: Side; concepts?: { text: string; count: number }[] };
export type TemplateStructure = {
  sheet: string;
  headerRow: number;
  firstDataRow: number;
  dateCol: string;
  descCol: string;
  columns: TemplateColumn[];
  openingCell?: string | null;
  closingCell?: string | null;
  periodCell?: string | null;
  clientCell?: string | null;
  accountCell?: string | null;
  /** Segunda fila de títulos (por ejemplo ACREDITACIONES arriba y COBRO VTAS abajo). */
  subHeaderRow?: number | null;
  /** 'category': el estudio escribe una categoría propia en el concepto y agrupa por día; 'bank': copia el texto del banco. */
  conceptMode?: 'category' | 'bank';
  /** Texto de la celda de cuenta con {n} en lugar del número, por ejemplo "CC - Cta Nro {n}". */
  accountFormat?: string | null;
  /** Cómo nombra el estudio al cliente en el encabezado (por ejemplo "FICTICIA" para "FICTICIA DEMO SRL"). */
  clientText?: string | null;
  /** Nombre de hoja del estudio: {MM} mes, {YYYY} año, {MES} mes en letras, {CTA:4} últimos caracteres de la cuenta. */
  sheetName?: string | null;
};

export type SuggestionSource = 'cliente' | 'estudio' | 'tipo' | 'parecido' | 'ia';
export type Suggestion = { column: string; source: SuggestionSource; confidence: number; reason: string };

export type QuestionView = {
  id: string;
  key: string;
  side: Side;
  groupId: string;
  text: string;
  count: number;
  total: number;
  examples: { date: string; amount: number }[];
  suggestion: Suggestion | null;
  hard: boolean;
  answer: string | null;
  /** Pregunta por tipo (por ejemplo, todas las transferencias de terceros): textos de ejemplo del banco. */
  samples?: string[];
};

export type StatementView = {
  id: string;
  fileName: string;
  bankName: string;
  accountNumber: string;
  currency: Currency;
  periodFrom: string;
  periodTo: string;
  months: string[];
  movements: number;
  opening: number | null;
  closing: number | null;
  difference: number | null;
};

export type GroupView = {
  id: string;
  bankKey: string;
  bankName: string;
  currency: Currency;
  accounts: string[];
  months: string[];
  template: { id: string; name: string; structure: TemplateStructure; learnedRules: number; inherited: boolean } | null;
  movements: number;
  classified: number;
  pending: number;
  balancesOk: boolean;
  fileName: string;
};

export type MessageView = {
  id: string;
  role: 'folio' | 'user';
  kind: 'text' | 'files' | 'error';
  text: string;
  files?: { name: string; kind: 'pdf' | 'xlsx' | 'other' }[];
  created: string;
};

export type JobStatus = 'empty' | 'needs_template' | 'questions' | 'ready';
export type JobView = {
  id: string;
  title: string;
  status: JobStatus;
  client: { id: string; name: string; cuit: string | null } | null;
  statements: StatementView[];
  groups: GroupView[];
  questions: QuestionView[];
  messages: MessageView[];
  studioTemplates: { id: string; name: string; clientName: string | null; bankName: string; currency: Currency }[];
  ai: { mode: 'openai' | 'local'; model: string; jobCostUsd: number };
  created: string;
  updated: string;
};

export type MovementView = {
  date: string;
  description: string;
  debit: number;
  credit: number;
  account: string;
  column: string | null;
  source: SuggestionSource | 'pendiente' | 'respuesta';
  questionId: string;
};

export type JobListItem = { id: string; title: string; status: JobStatus; updated: string; clientName: string | null };
export type ClientView = {
  id: string;
  name: string;
  cuit: string | null;
  accounts: { bankName: string; number: string; currency: Currency }[];
  templates: { id: string; name: string; bankName: string; currency: Currency }[];
  rules: number;
  lastJob: { id: string; updated: string } | null;
};

export type Me = {
  user: { id: string; name: string; email: string; role: 'owner' | 'member'; admin: boolean; mustChange: boolean };
  /** enabled: el administrador lo habilitó para procesar (los registrados desde la web arrancan sin habilitar). */
  studio: { id: string; name: string; plan: Plan; enabled: boolean };
  usage: { statementsThisYear: number; aiUsdThisMonth: number };
  /** Administrador de Folio trabajando dentro de un estudio. */
  acting: boolean;
};

export type PublicConfig = { signupOpen: boolean; contact: string };
/** active: habilitado para procesar. */

export type AdminStudio = {
  id: string; name: string; plan: PlanId; active: boolean; created: string;
  users: number; clients: number; statementsThisYear: number; aiUsdThisMonth: number; lastActivity: string | null;
};
export type AdminUser = { id: string; name: string; email: string; role: 'owner' | 'member'; mustChange: boolean; lastLogin: string | null; created: string };
/** Respuesta de altas y restablecimientos: la contraseña temporal se muestra una sola vez. */
export type Credentials = { email: string; password: string };

export type UsageView = {
  month: string;
  plan: Plan;
  statementsThisYear: number;
  aiUsdThisMonth: number;
  aiMode: 'openai' | 'local';
  model: string;
  prices: { inputPerMillion: number; outputPerMillion: number };
  byOperation: { operation: string; calls: number; inputTokens: number; outputTokens: number; costUsd: number }[];
  statementsThisMonth: number;
  costPerStatement: number | null;
};
