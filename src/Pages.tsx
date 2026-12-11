import { useEffect, useState, type FormEvent } from 'react';
import { Landmark, FileSpreadsheet, BookOpen, Plus } from 'lucide-react';
import { api, contactHref, useConfig } from './api';
import { usd } from './ui';
import { go } from './main';
import type { ClientView, Me, Plan, UsageView } from '../shared/types';
import { plans } from '../shared/plans';
import { PlanFeatures } from './Public';

export function ClientsPage() {
  const [clients, setClients] = useState<ClientView[] | null>(null);
  useEffect(() => { void api<ClientView[]>('/api/clients').then(setClients); }, []);
  return (
    <div className="page"><div className="page-inner">
      <span className="eyebrow">Estudio</span>
      <h2>Clientes</h2>
      <p>Se crean solos cuando subís un resumen. Cada uno guarda sus cuentas, su Excel modelo y lo que Folio aprendió.</p>
      {!clients ? null : !clients.length ? (
        <div className="empty-state">Todavía no hay clientes. <br /><br /><button className="btn primary" onClick={() => go('/app')}><Plus size={15} /> Subir el primer resumen</button></div>
      ) : (
        <div className="grid-cards">{clients.map(c => (
          <div key={c.id} className="client-card">
            <div><h3>{c.name}</h3>{c.cuit && <span className="cuit">CUIT {c.cuit}</span>}</div>
            <ul>
              {c.accounts.map((a, i) => <li key={i}><Landmark size={14} color="#929f95" /> {a.bankName} · {a.number} · {a.currency === 'USD' ? 'US$' : '$'}</li>)}
              {c.templates.slice(0, 2).map(t => <li key={t.id}><FileSpreadsheet size={14} color="#a4dc8a" /> {t.name}</li>)}
              <li><BookOpen size={14} color="#929f95" /> {c.rules} conceptos aprendidos</li>
            </ul>
            {c.lastJob && <button className="btn small" onClick={() => go(`/app/carga/${c.lastJob!.id}`)}>Abrir última carga</button>}
          </div>
        ))}</div>
      )}
    </div></div>
  );
}

const opLabel: Record<string, string> = {
  'leer formato de banco': 'Aprender el formato de un banco',
  'entender Excel modelo': 'Entender un Excel modelo',
  'sugerir columnas': 'Sugerir columnas de conceptos nuevos',
  'chat de revisión': 'Chat de revisión',
};

export function PlanPage({ me, refreshMe }: { me: Me; refreshMe: () => Promise<void> }) {
  const [usage, setUsage] = useState<UsageView | null>(null);
  const [busy, setBusy] = useState(false);
  const config = useConfig();
  const canChange = me.user.role === 'owner' && (config.signupOpen || me.user.admin);
  useEffect(() => { void api<UsageView>('/api/usage').then(setUsage); }, [me.studio.plan.id]);
  const change = async (plan: Plan) => {
    if (!confirm(`¿Cambiar al plan ${plan.name} (US$ ${plan.priceUsd}/mes)?`)) return;
    setBusy(true);
    try { await api('/api/studio/plan', { method: 'PUT', body: { plan: plan.id } }); await refreshMe(); } finally { setBusy(false); }
  };
  if (!usage) return <div className="page" />;
  const plan = usage.plan;
  const local = usage.aiMode === 'local';
  return (
    <div className="page"><div className="page-inner">
      <span className="eyebrow">{me.studio.name}</span>
      <h2>Plan y consumo</h2>
      <p>Un resumen es una cuenta durante un mes. La IA se usa solo para lo nuevo: un banco que Folio no conoce, un Excel modelo o conceptos que todavía no aprendió.</p>
      <div className="stats">
        <div className="stat"><small>Resúmenes este año</small><div>{usage.statementsThisYear.toLocaleString('es-AR')}</div>
          <div className="bar"><span style={{ width: `${Math.min(100, usage.statementsThisYear / plan.statementsPerYear * 100)}%` }} /></div>
          <small>de {plan.statementsPerYear.toLocaleString('es-AR')} del plan {plan.name}</small></div>
        <div className="stat"><small>Resúmenes este mes</small><div>{usage.statementsThisMonth}</div></div>
        <div className="stat"><small>IA este mes {local ? '(estimado)' : ''}</small><div>{usd(usage.aiUsdThisMonth)}</div>
          {!local && <><div className="bar"><span style={{ width: `${Math.min(100, usage.aiUsdThisMonth / plan.aiBudgetUsd * 100)}%` }} /></div><small>tope interno US$ {plan.aiBudgetUsd}</small></>}</div>
        <div className="stat"><small>IA por resumen</small><div>{usage.costPerStatement === null ? '—' : usd(usage.costPerStatement)}</div></div>
      </div>
      <div className="panel-box">
        <h3>Consumo de IA de {usage.month}</h3>
        <p className="hint" style={{ marginTop: -6 }}>{local
          ? 'Sin clave de OpenAI configurada: Folio usa su motor local (sin costo). Los montos estiman lo que costaría con OpenAI.'
          : `Modelo ${usage.model} · US$ ${usage.prices.inputPerMillion} por millón de tokens de entrada y US$ ${usage.prices.outputPerMillion} de salida.`}</p>
        {usage.byOperation.length ? (
          <table className="plain">
            <thead><tr><th>Operación</th><th className="num">Llamadas</th><th className="num">Tokens entrada</th><th className="num">Tokens salida</th><th className="num">Costo</th></tr></thead>
            <tbody>{usage.byOperation.map(o => (
              <tr key={o.operation}><td>{opLabel[o.operation] || o.operation}</td><td className="num">{o.calls}</td><td className="num">{o.inputTokens.toLocaleString('es-AR')}</td><td className="num">{o.outputTokens.toLocaleString('es-AR')}</td><td className="num">{usd(o.costUsd)}</td></tr>
            ))}</tbody>
          </table>
        ) : <p className="hint">Todavía no hubo consultas este mes.</p>}
      </div>
      <h3 style={{ fontSize: 15, margin: '26px 0 12px' }}>Planes</h3>
      <div className="plans">{plans.map(p => (
        <div key={p.id} className={'plan' + (p.id === plan.id ? ' selected' : '')}>
          <h3>{p.name}</h3>
          <div className="price">US$ {p.priceUsd}<small> / mes</small></div>
          <PlanFeatures plan={p} />
          {p.id === plan.id ? <button className="btn block" disabled>Plan actual</button>
            : canChange ? <button className="btn block primary" disabled={busy} onClick={() => void change(p)}>Cambiar a {p.name}</button>
              : <a className="btn block" href={contactHref(config.contact, `Quiero pasar al plan ${p.name} de Folio`)}>Pedir el cambio</a>}
        </div>
      ))}</div>
    </div></div>
  );
}

export function TeamPage({ me }: { me: Me }) {
  const [team, setTeam] = useState<{ id: string; name: string; email: string; role: string }[]>([]);
  const [error, setError] = useState('');
  const [created, setCreated] = useState<{ email: string; password: string } | null>(null);
  const load = async () => setTeam(await api('/api/team'));
  useEffect(() => { void load(); }, []);
  const add = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    setError('');
    try {
      const out = await api<{ credentials: { email: string; password: string } }>('/api/team', { body: Object.fromEntries(f) });
      form.reset(); setCreated(out.credentials); await load();
    } catch (err) { setError((err as Error).message); }
  };
  const limit = me.studio.plan.users;
  return (
    <div className="page"><div className="page-inner">
      <span className="eyebrow">{me.studio.name}</span>
      <h2>Equipo</h2>
      <p>Todas las personas del estudio ven los mismos clientes y aprovechan lo que Folio aprendió. Tu plan incluye {limit === null ? 'usuarios ilimitados' : `${limit} usuarios`}.</p>
      <table className="plain" style={{ marginBottom: 20 }}>
        <thead><tr><th>Nombre</th><th>Correo</th><th>Rol</th></tr></thead>
        <tbody>{team.map(u => <tr key={u.id}><td>{u.name}</td><td>{u.email}</td><td>{u.role === 'owner' ? 'Titular' : 'Usuario'}</td></tr>)}</tbody>
      </table>
      {me.user.role === 'owner' && (
        <form className="panel-box" onSubmit={add}>
          <h3>Sumar a alguien</h3>
          {error && <div className="error-box">{error}</div>}
          <div className="inline-form">
            <div className="field"><label htmlFor="tname">Nombre</label><input className="input" id="tname" name="name" required /></div>
            <div className="field"><label htmlFor="temail">Correo</label><input className="input" id="temail" name="email" type="email" required /></div>
            <button className="btn primary">Agregar</button>
          </div>
          {created && (
            <div className="credentials" role="status">
              <strong>Pasale estos datos a {created.email}</strong>
              <dl><dt>Usuario</dt><dd>{created.email}</dd><dt>Contraseña temporal</dt><dd className="mono">{created.password}</dd></dl>
              <p className="hint" style={{ margin: 0 }}>Se muestra una sola vez. Al ingresar, Folio le pide que elija su propia contraseña.</p>
            </div>
          )}
          {!created && <p className="hint" style={{ marginBottom: 0 }}>Folio genera una contraseña temporal; al primer ingreso le pide que elija la suya.</p>}
        </form>
      )}
    </div></div>
  );
}
