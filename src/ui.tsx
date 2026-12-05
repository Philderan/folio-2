import { Fragment, type ReactNode } from 'react';
import { FileText } from 'lucide-react';

export function Brand({ big, onClick }: { big?: boolean; onClick?: () => void }) {
  return (
    <a className={'brand' + (big ? ' big' : '')} href="#/" onClick={onClick} aria-label="Folio, inicio">
      <span className="brand-icon"><FileText size={big ? 19 : 16} strokeWidth={2.2} /></span>
      Folio<span className="brand-dot">.</span>
    </a>
  );
}
export const BrandIcon = () => <span className="brand-icon" aria-hidden><FileText size={15} strokeWidth={2.2} /></span>;

export const money = (n: number) => n.toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const usd = (n: number) => 'US$ ' + n.toLocaleString('es-AR', { minimumFractionDigits: n < 1 ? 3 : 2, maximumFractionDigits: n < 1 ? 3 : 2 });
const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
export const monthName = (period: string) => `${MONTHS[Number(period.slice(5, 7)) - 1]} ${period.slice(0, 4)}`;
export const shortDate = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(2, 4)}`;
export const initials = (name: string) => name.split(/\s+/).map(w => w[0]).slice(0, 2).join('').toUpperCase();

/** Markdown mínimo y seguro: **negrita**, *énfasis* y listas con "- ". */
function inline(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /\*\*([^*]+)\*\*|\*([^*]+)\*/g;
  let last = 0, m: RegExpExecArray | null, i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    out.push(m[1] ? <strong key={i++}>{m[1]}</strong> : <em key={i++}>{m[2]}</em>);
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}
export function Markdown({ text }: { text: string }) {
  const blocks: ReactNode[] = [];
  let list: string[] = [];
  const flush = () => { if (list.length) { blocks.push(<ul key={blocks.length}>{list.map((l, i) => <li key={i}>{inline(l)}</li>)}</ul>); list = []; } };
  for (const line of text.split('\n')) {
    if (line.startsWith('- ')) { list.push(line.slice(2)); continue; }
    flush();
    if (line.trim()) blocks.push(<p key={blocks.length}>{inline(line)}</p>);
  }
  flush();
  return <Fragment>{blocks}</Fragment>;
}
