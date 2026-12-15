import type { Currency, Side, TemplateColumn, TemplateStructure } from '../../shared/types.js';

export type Usage = { input: number; output: number };
export type AIResult<T> = { result: T; usage: Usage };

export type HeaderInput = { text: string };
export type HeaderResult = { bankName: string; holderName: string; holderCuit: string | null; accounts: { number: string; currency: Currency }[] };

export type TemplateInput = { fileName: string; sheets: { name: string; grid: string }[] };
export type TemplateResult = TemplateStructure;

export type ClassifyInput = {
  bankName: string;
  columns: TemplateColumn[];
  concepts: { id: string; text: string; side: Side; count: number; example: string }[];
  examples: { text: string; side: Side; column: string }[];
  /** CUIT del titular: si aparece en el texto, es una transferencia entre sus cuentas. */
  ownCuit?: string | null;
};
export type ClassifyItem = { id: string; column: string | null; type: string; confidence: number; reason: string };
export type ClassifyResult = { items: ClassifyItem[] };

export type ChatInput = {
  message: string;
  clientName: string;
  columns: TemplateColumn[];
  questions: { id: string; text: string; side: Side; suggestion: string | null }[];
};
export type ChatResult = { reply: string; assignments: { questionIds: string[]; column: string }[] };

export interface AIEngine {
  mode: 'openai' | 'local';
  model: string;
  header(input: HeaderInput): Promise<AIResult<HeaderResult>>;
  template(input: TemplateInput): Promise<AIResult<TemplateResult>>;
  classify(input: ClassifyInput): Promise<AIResult<ClassifyResult>>;
  chat(input: ChatInput): Promise<AIResult<ChatResult>>;
}
