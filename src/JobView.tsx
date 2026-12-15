import { useEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent } from 'react';
import {
  Paperclip, ArrowUp, FileText, FileSpreadsheet, LoaderCircle, Upload, Download, CircleHelp, Check, ChevronDown, ChevronUp,
  Sparkles, ArrowLeftRight, Menu, TriangleAlert, Copy,
} from 'lucide-react';
import { api } from './api';
import { BrandIcon, Markdown, money, monthName, shortDate, usd } from './ui';
import { go } from './main';
import type { GroupView, JobView, Me, MovementView, QuestionView, TemplateColumn } from '../shared/types';
import { destText, makeDest } from '../shared/dest';

const ACCEPT = '.pdf,.xlsx,application/pdf,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const statusChip: Record<string, string> = { empty: 'Esperando archivos', needs_template: 'Falta el Excel modelo', questions: 'Con dudas', ready: 'Lista para descargar' };

export function JobScreen({ jobId, me, onChanged, onMenu }: { jobId: string | null; me: Me; onChanged: () => Promise<void>; onMenu: () => void }) {
  const [job, setJob] = useState<JobView | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const targetGroup = useRef<string | undefined>(undefined);
  const threadEnd = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!jobId) { setJob(null); return; }
    void api<JobView>(`/api/jobs/${jobId}`).then(setJob).catch(e => setError((e as Error).message));
  }, [jobId]);
  useEffect(() => { threadEnd.current?.scrollIntoView({ block: 'end' }); }, [job?.messages.length, job?.status, busy]);
  useEffect(() => { if (!error) return; const t = setTimeout(() => setError(''), 6000); return () => clearTimeout(t); }, [error]);

  const run = async (label: string, fn: () => Promise<JobView>) => {
    setBusy(label); setError('');
    try { const next = await fn(); setJob(next); if (!jobId || next.id !== jobId) go(`/app/carga/${next.id}`); await onChanged(); }
    catch (e) { setError((e as Error).message); }
    finally { setBusy(null); }
  };

  const uploadFiles = (files: File[], groupId?: string) => {
    const valid = files.filter(f => /\.(pdf|xlsx|xls|csv)$/i.test(f.name));
    if (!valid.length) { setError('Arrastrá PDF de resúmenes o el Excel modelo (.xlsx).'); return; }
    const pdfs = valid.filter(f => /\.pdf$/i.test(f.name)).length;
    const label = pdfs ? `Leyendo ${pdfs === 1 ? 'el resumen' : `${pdfs} resúmenes`}${valid.length > pdfs ? ' y el Excel' : ''}…` : 'Analizando el Excel modelo…';
    void run(label, async () => {
      const current = job || await api<JobView>('/api/jobs', { body: {} });
      if (!job) setJob(current);
      const form = new FormData();
      for (const f of valid) form.append('files', f, f.name);
      return api<JobView>(`/api/jobs/${current.id}/files${groupId ? `?groupId=${groupId}` : ''}`, { form });
    });
  };
  const pick = (groupId?: string) => { targetGroup.current = groupId; fileInput.current?.click(); };

  const onDrop = (e: DragEvent) => { e.preventDefault(); setDragging(false); uploadFiles([...e.dataTransfer.files]); };
  const dragProps = {
    onDragOver: (e: DragEvent) => { e.preventDefault(); if (!dragging) setDragging(true); },
    onDragLeave: (e: DragEvent) => { if (e.currentTarget === e.target) setDragging(false); },
    onDrop,
  };

  const send = (text: string) => job && run('Folio está pensando…', () => api<JobView>(`/api/jobs/${job.id}/chat`, { body: { message: text } }));
  const answer = (answers: { questionId: string; column: string }[]) => job && run('Guardando respuestas…', () => api<JobView>(`/api/jobs/${job.id}/answers`, { body: { answers } }));
  const useTemplate = (groupId: string, templateId: string) => job && run('Aplicando el formato…', () => api<JobView>(`/api/jobs/${job.id}/groups/${groupId}/template`, { body: { templateId } }));
  const flipColumn = (groupId: string, col: TemplateColumn) => job && run('Actualizando columnas…', () => api<JobView>(`/api/jobs/${job.id}/groups/${groupId}/columns/${col.col}`, { method: 'PUT', body: { side: col.side === 'debit' ? 'credit' : 'debit' } }));

  const empty = !job || (!job.messages.length && job.status === 'empty');

  return (
    <div className="main" {...dragProps} style={{ height: '100%' }}>
      <input ref={fileInput} type="file" multiple accept={ACCEPT} hidden data-testid="file-input"
        onChange={e => { const files = [...(e.target.files || [])]; e.target.value = ''; uploadFiles(files, targetGroup.current); }} />
      <header className="main-head">
        <button className="icon-btn mobile-only" onClick={onMenu} aria-label="Abrir menú"><Menu size={18} /></button>
        <h1>{job && !empty ? job.title : 'Nueva carga'}</h1>
        {job && !empty && <span className={'chip ' + job.status}>{statusChip[job.status]}</span>}
        {job && job.ai.jobCostUsd > 0 && (
          <span className="chip" title={job.ai.mode === 'local' ? 'Motor local sin costo. El valor estima cuánto costaría con OpenAI.' : `Consumo real con ${job.ai.model}`}>
            <Sparkles size={12} /> {job.ai.mode === 'local' ? '≈ ' : ''}{usd(job.ai.jobCostUsd)}
          </span>
        )}
      </header>

      <div className="thread">
        {empty ? <Welcome me={me} onPick={() => pick()} busy={busy} /> : (
          <div className="thread-inner">
            {job!.messages.map(m => m.role === 'user' ? (
              <div key={m.id} className="msg user">
                {m.kind === 'files' ? (
                  <div className="files">{m.files!.map((f, i) => (
                    <span key={i} className="file-chip">{f.kind === 'xlsx' ? <FileSpreadsheet size={16} className="xlsx" /> : <FileText size={16} className="pdf" />}<span>{f.name}</span></span>
                  ))}</div>
                ) : <div className="bubble">{m.text}</div>}
              </div>
            ) : (
              <div key={m.id} className={'msg' + (m.kind === 'error' ? ' error' : '')}>
                <BrandIcon />
                <div className="msg-body"><Markdown text={m.text} /></div>
              </div>
            ))}
            {!busy && <StepCards job={job!} onPick={pick} onAnswer={answer} onUseTemplate={useTemplate} onFlip={flipColumn} onRefresh={async () => setJob(await api<JobView>(`/api/jobs/${job!.id}`))} />}
            {busy && <div className="typing"><BrandIcon /><LoaderCircle size={16} className="spin" /> {busy}</div>}
            <div ref={threadEnd} />
          </div>
        )}
      </div>

      {!empty && <Composer disabled={!!busy} onSend={send} onAttach={() => pick()} hasQuestions={job!.status === 'questions'} />}
      {dragging && <div className="drop-overlay"><div><Upload size={34} color="#a4dc8a" />Soltá los PDF del banco y el Excel modelo<span className="hint">Un mismo cliente por carga</span></div></div>}
      {error && <div className="toast" role="alert">{error}</div>}
    </div>
  );
}

function Welcome({ me, onPick, busy }: { me: Me; onPick: () => void; busy: string | null }) {
  return (
    <div className="welcome">
      <BrandIcon />
      <h2>Hola, {me.user.name.split(' ')[0]}. ¿Qué cargamos hoy?</h2>
      <p>Arrastrá los PDF del home banking de <b>un cliente</b>. Si es la primera vez que lo cargás en Folio, sumá también el Excel del año pasado de ese banco: así aprendo cómo lo concilian.</p>
      <div className="steps-grid">
        <div className="step-card"><div className="num">1</div><h3>Un mes alcanza</h3><p>La primera vez subí 1 o 2 resúmenes y el Excel del año pasado.</p></div>
        <div className="step-card"><div className="num">2</div><h3>Respondé las dudas</h3><p>Te muestro la columna sugerida; confirmás en un clic o me lo explicás.</p></div>
        <div className="step-card"><div className="num">3</div><h3>Después, el año entero</h3><p>Subí el resto de los meses y descargá el Excel con tu diseño.</p></div>
      </div>
      <button className="drop-big" style={{ width: '100%' }} onClick={onPick} disabled={!!busy}>
        {busy ? <><LoaderCircle className="spin" size={26} /><strong>{busy}</strong></> : <>
          <Upload size={26} color="#a4dc8a" />
          <strong>Arrastrá acá los PDF y el Excel, o hacé clic para elegirlos</strong>
          <span className="hint">PDF digitales (no escaneados) · Excel .xlsx</span>
        </>}
      </button>
    </div>
  );
}

function Composer({ disabled, onSend, onAttach, hasQuestions }: { disabled: boolean; onSend: (t: string) => void; onAttach: () => void; hasQuestions: boolean }) {
  const [text, setText] = useState('');
  const submit = () => { const t = text.trim(); if (!t || disabled) return; onSend(t); setText(''); };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit(); } };
  return (
    <div className="composer-wrap">
      <div className="composer">
        <button className="icon-btn" onClick={onAttach} disabled={disabled} aria-label="Adjuntar PDF o Excel" title="Adjuntar PDF o Excel"><Paperclip size={18} /></button>
        <textarea rows={1} value={text} onChange={e => setText(e.target.value)} onKeyDown={onKey} aria-label="Mensaje para Folio"
          placeholder={hasQuestions ? 'Explicale a Folio, por ejemplo: "las transferencias de Gómez son cobros"' : 'Escribile a Folio o adjuntá más resúmenes…'} />
        <button className="send" onClick={submit} disabled={disabled || !text.trim()} aria-label="Enviar"><ArrowUp size={18} /></button>
      </div>
      <div className="composer-note">Folio aprende de tus respuestas. Revisá siempre el Excel antes de usarlo contablemente.</div>
    </div>
  );
}

type StepProps = {
  job: JobView;
  onPick: (groupId?: string) => void;
  onAnswer: (a: { questionId: string; column: string }[]) => void;
  onUseTemplate: (groupId: string, templateId: string) => void;
  onFlip: (groupId: string, col: TemplateColumn) => void;
  onRefresh: () => Promise<void>;
};

function StepCards(p: StepProps) {
  const { job } = p;
  if (!job.statements.length) return null;
  const missing = job.groups.filter(g => !g.template);
  return (
    <>
      {missing.map(g => <TemplateNeeded key={g.id} group={g} job={job} onPick={p.onPick} onUseTemplate={p.onUseTemplate} />)}
      {job.status === 'questions' && <QuestionsCard {...p} />}
      {(job.status === 'ready' || job.status === 'questions') && <OutputsCard {...p} />}
    </>
  );
}

function TemplateNeeded({ group, job, onPick, onUseTemplate }: { group: GroupView; job: JobView; onPick: (g?: string) => void; onUseTemplate: (g: string, t: string) => void }) {
  const [choice, setChoice] = useState(job.studioTemplates[0]?.id || '');
  return (
    <div className="card">
      <div className="card-head">
        <div className="ic blue"><FileSpreadsheet size={18} /></div>
        <div><h3>Falta el Excel modelo · {group.bankName} ({group.currency === 'USD' ? 'dólares' : 'pesos'})</h3>
          <p>Subí la planilla del año pasado de {job.client?.name} en este banco. Tomo su diseño y aprendo en qué columna va cada concepto.</p></div>
      </div>
      <div className="card-foot">
        {job.studioTemplates.length > 0 && <>
          <span className="hint">¿No lo tenés?</span>
          <select className="input" style={{ width: 'auto', maxWidth: 300 }} value={choice} onChange={e => setChoice(e.target.value)} aria-label="Formato de otro cliente">
            {job.studioTemplates.map(t => <option key={t.id} value={t.id}>{t.name}{t.clientName ? ` · ${t.clientName}` : ''}</option>)}
          </select>
          <button className="btn" onClick={() => onUseTemplate(group.id, choice)}><Copy size={15} /> Usar ese formato</button>
        </>}
        <button className="btn primary" onClick={() => onPick(group.id)}><Upload size={15} /> Subir Excel del año pasado</button>
      </div>
    </div>
  );
}

/** Opciones de destino: columna y, si el estudio carga por categoría, la categoría ("PAGOS — Pagos a Proveedores"). */
function destOptions(cols: TemplateColumn[]) {
  return cols.flatMap(c => {
    const concepts = (c.concepts || []).filter((x, i) => i < 3 || x.count >= 3).slice(0, 6);
    return concepts.length ? concepts.map(x => ({ key: c.col + x.text, value: makeDest(c.label, x.text), text: destText(makeDest(c.label, x.text)) }))
      : [{ key: c.col, value: c.label, text: c.label }];
  });
}

function ColumnSelect({ group, value, onChange, side, className }: { group: GroupView; value: string; onChange: (v: string) => void; side: 'debit' | 'credit'; className?: string }) {
  const cols = group.template?.structure.columns || [];
  const same = destOptions(cols.filter(c => c.side === side)), other = destOptions(cols.filter(c => c.side !== side));
  const known = value === '' || [...same, ...other].some(o => o.value === value);
  return (
    <select value={value} onChange={e => onChange(e.target.value)} className={className} aria-label="Columna del Excel">
      <option value="">Elegí la columna…</option>
      {!known && <option value={value}>{destText(value)}</option>}
      <optgroup label={side === 'debit' ? 'Sale dinero' : 'Entra dinero'}>{same.map(o => <option key={o.key} value={o.value}>{o.text}</option>)}</optgroup>
      {other.length > 0 && <optgroup label="Otras columnas">{other.map(o => <option key={o.key} value={o.value}>{o.text}</option>)}</optgroup>}
    </select>
  );
}

const sourceLabel: Record<string, string> = { ia: 'Sugerido por IA', tipo: 'Como lo carga el estudio', parecido: 'Parecido a otro concepto', cliente: 'Regla del cliente', estudio: 'Regla del estudio' };

function QuestionsCard({ job, onAnswer, onFlip }: StepProps) {
  const initial = useMemo(() => Object.fromEntries(job.questions.map(q => [q.id, q.suggestion && !q.hard ? q.suggestion.column : ''])), [job.questions]);
  const [sel, setSel] = useState<Record<string, string>>(initial);
  useEffect(() => setSel(initial), [initial]);
  const groups = new Map(job.groups.map(g => [g.id, g]));
  const total = job.groups.reduce((s, g) => s + g.movements, 0);
  const done = job.groups.reduce((s, g) => s + g.classified, 0);
  const chosen = job.questions.filter(q => sel[q.id]);
  const submit = () => onAnswer(chosen.map(q => ({ questionId: q.id, column: sel[q.id] })));
  return (
    <div className="card" data-testid="questions">
      <div className="card-head">
        <div className="ic amber"><CircleHelp size={18} /></div>
        <div style={{ flex: 1 }}>
          <h3>{job.questions.length === 1 ? 'Tengo 1 duda' : `Tengo ${job.questions.length} dudas`}</h3>
          <p>Elegí en qué columna de tu Excel va cada concepto. Lo que confirmes queda aprendido para este cliente.</p>
          <div className="progress"><span>{done} de {total} movimientos listos</span><div className="bar"><span style={{ width: `${total ? (done / total) * 100 : 0}%` }} /></div></div>
        </div>
      </div>
      <div className="card-body">
        <div className="q-list">
          {job.questions.map(q => <QuestionRow key={q.id} q={q} group={groups.get(q.groupId)!} value={sel[q.id] || ''} onChange={v => setSel(s => ({ ...s, [q.id]: v }))} />)}
        </div>
        {job.groups.filter(g => g.template).map(g => <TemplateInfo key={g.id} group={g} onFlip={col => onFlip(g.id, col)} />)}
      </div>
      <div className="card-foot">
        <span className="hint">{chosen.length} de {job.questions.length} con columna elegida</span>
        <button className="btn primary" disabled={!chosen.length} onClick={submit}><Check size={15} /> Confirmar {chosen.length === job.questions.length ? 'todo' : `${chosen.length}`}</button>
      </div>
    </div>
  );
}

function QuestionRow({ q, group, value, onChange }: { q: QuestionView; group: GroupView; value: string; onChange: (v: string) => void }) {
  const s = q.suggestion;
  return (
    <div className={'q' + (q.hard ? ' hard' : '')}>
      <div className="q-text">
        <div className="concept">{q.text}</div>
        {q.samples && q.samples.length > 0 && <div className="q-samples" title={q.samples.join('\n')}>{q.samples.slice(0, 4).join(' · ')}{q.samples.length > 4 ? ' · …' : ''}</div>}
        <div className="q-meta">
          <span className={'side-tag ' + q.side}>{q.side === 'debit' ? 'Sale' : 'Entra'}</span>
          <span>{q.count} {q.count === 1 ? 'movimiento' : 'movimientos'} · $ {money(q.total)}</span>
          <span>{q.examples.map(e => shortDate(e.date)).join(', ')}</span>
          {s && <span className={'why' + (s.source === 'ia' ? ' ia' : '')} title={s.reason}><Sparkles size={12} /> {sourceLabel[s.source]}{s.reason && s.source !== 'tipo' ? `: ${s.reason}` : ''}</span>}
          {q.hard && s && value !== s.column && <button className="link-btn" onClick={() => onChange(s.column)}>¿Es {destText(s.column)}?</button>}
          {q.hard && !s && <span className="warn"><TriangleAlert size={12} style={{ verticalAlign: -2 }} /> Necesito que me digas</span>}
        </div>
      </div>
      <ColumnSelect group={group} side={q.side} value={value} onChange={onChange} className={value ? (s && value === s.column ? 'suggested' : '') : 'empty'} />
    </div>
  );
}

function TemplateInfo({ group, onFlip }: { group: GroupView; onFlip: (c: TemplateColumn) => void }) {
  const [open, setOpen] = useState(false);
  const t = group.template!;
  const debit = t.structure.columns.filter(c => c.side === 'debit'), credit = t.structure.columns.filter(c => c.side === 'credit');
  return (
    <div className="columns-box" style={{ marginTop: 14 }}>
      <button className="link-btn" onClick={() => setOpen(o => !o)}>
        {open ? <ChevronUp size={14} /> : <ChevronDown size={14} />} Modelo {t.name} · {t.structure.columns.length} columnas{t.learnedRules ? ` · ${t.learnedRules} conceptos aprendidos del año anterior` : ''}
      </button>
      {open && (
        <div style={{ marginTop: 12 }}>
          <div className="col-groups">
            <div><h4>Sale dinero (débitos)</h4>{debit.map(c => <button key={c.col} className="col-chip" onClick={() => onFlip(c)} title="Mover a Entra dinero"><b>{c.col}</b>{c.label}<ArrowLeftRight size={12} /></button>)}</div>
            <div><h4>Entra dinero (créditos)</h4>{credit.map(c => <button key={c.col} className="col-chip" onClick={() => onFlip(c)} title="Mover a Sale dinero"><b>{c.col}</b>{c.label}<ArrowLeftRight size={12} /></button>)}</div>
          </div>
          <p className="hint" style={{ margin: '6px 0 0' }}>Si una columna está del lado equivocado, tocala para moverla. Concepto en {t.structure.descCol}, fecha en {t.structure.dateCol}, movimientos desde la fila {t.structure.firstDataRow}.</p>
        </div>
      )}
    </div>
  );
}

function OutputsCard({ job, onAnswer, onRefresh }: StepProps) {
  const ready = job.status === 'ready';
  const groups = job.groups.filter(g => g.template);
  if (!groups.length) return null;
  return (
    <div className="card" data-testid="outputs">
      <div className="card-head">
        <div className="ic"><FileSpreadsheet size={18} /></div>
        <div><h3>{ready ? (groups.length === 1 ? 'Tu Excel está listo' : `Tus ${groups.length} Excel están listos`) : 'Excel con pendientes'}</h3>
          <p>{ready ? 'Una hoja por mes, con el diseño de tu modelo. Revisá los movimientos antes de usarlo.' : 'Podés descargarlo igual: los conceptos sin confirmar salen en rojo con una nota.'}</p></div>
      </div>
      <div className="card-body">
        <div className="outputs">{groups.map(g => <OutputRow key={g.id} job={job} group={g} primary={ready} onAnswer={onAnswer} onRefresh={onRefresh} />)}</div>
      </div>
    </div>
  );
}

function OutputRow({ job, group, primary, onAnswer }: { job: JobView; group: GroupView; primary: boolean; onAnswer: StepProps['onAnswer']; onRefresh: StepProps['onRefresh'] }) {
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<MovementView[] | null>(null);
  useEffect(() => {
    if (!open) return;
    void api<MovementView[]>(`/api/jobs/${job.id}/groups/${group.id}/movements`).then(setRows);
  }, [open, job.updated, job.id, group.id]);
  const months = group.months.map(monthName);
  return (
    <div>
      <div className="output">
        <div className="xl"><FileSpreadsheet size={20} /></div>
        <div className="info">
          <div>{group.fileName}</div>
          <small>
            <span>{group.movements} movimientos</span>
            <span>{months.length === 1 ? months[0] : `${months.length} meses`}</span>
            {group.balancesOk ? <span className="ok">Saldos ✓</span> : <span className="warn">Revisar saldos</span>}
            {group.pending > 0 && <span className="bad">{group.pending} sin confirmar</span>}
          </small>
        </div>
        <button className="btn small" onClick={() => setOpen(o => !o)}>{open ? 'Ocultar' : 'Ver movimientos'}</button>
        <a className={'btn' + (primary ? ' primary' : '')} href={`/api/jobs/${job.id}/groups/${group.id}/download`} download><Download size={15} /> {primary ? 'Descargar Excel' : 'Descargar igual'}</a>
      </div>
      {open && (
        <div className="table-wrap">
          {!rows ? <div className="hint" style={{ padding: 12 }}>Cargando…</div> : (
            <table className="movs">
              <thead><tr><th>Fecha</th><th>Concepto</th>{group.accounts.length > 1 && <th>Cuenta</th>}<th className="num">Débito</th><th className="num">Crédito</th><th>Columna</th></tr></thead>
              <tbody>{rows.map((r, i) => (
                <tr key={i} className={r.source === 'pendiente' ? 'pending' : ''}>
                  <td>{shortDate(r.date)}</td><td>{r.description}</td>{group.accounts.length > 1 && <td>{r.account}</td>}
                  <td className="num">{r.debit ? money(r.debit) : ''}</td><td className="num">{r.credit ? money(r.credit) : ''}</td>
                  <td><ColumnSelect group={group} side={r.debit ? 'debit' : 'credit'} value={r.source === 'pendiente' ? '' : r.column || ''} onChange={v => v && onAnswer([{ questionId: r.questionId, column: v }])} /></td>
                </tr>
              ))}</tbody>
            </table>
          )}
        </div>
      )}
    </div>
  );
}
