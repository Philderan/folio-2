import { useEffect, useState, type FormEvent } from 'react';
import { Building2, ChevronDown, ChevronRight, Copy, KeyRound, LogIn, LogOut, Plus, UserPlus, X, FlaskConical, Check } from 'lucide-react';
import { api } from './api';
import { Brand, usd } from './ui';
import { go } from './main';
import { plans } from '../shared/plans';
import type { AdminStudio, AdminUser, Credentials, Me } from '../shared/types';

const fmtDate = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('es-AR', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');

/** Datos para pasarle a la persona: se muestran una sola vez. */
function CredentialsCard({ credentials, onClose }: { credentials: Credentials; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  const url = window.location.origin;
  const text = `Ya tenés acceso a Folio.\nEntrá en ${url}/#/ingresar\nUsuario: ${credentials.email}\nContraseña temporal: ${credentials.password}\nAl ingresar te va a pedir que elijas tu propia contraseña.`;
  const copy = async () => { try { await navigator.clipboard.writeText(text); setCopied(true); } catch { setCopied(false); } };
  return (
    <div className="credentials" role="status">
      <div className="credentials-head">
        <strong><KeyRound size={15} /> Pasale estos datos a {credentials.email}</strong>
        <button className="icon-btn" aria-label="Cerrar" onClick={onClose}><X size={15} /></button>
      </div>
      <dl>
        <dt>Usuario</dt><dd>{credentials.email}</dd>
        <dt>Contraseña temporal</dt><dd className="mono" data-testid="temp-password">{credentials.password}</dd>
      </dl>
      <p className="hint">Se muestra una sola vez. Al ingresar, Folio le pide que elija su propia contraseña.</p>
      <button className="btn" onClick={() => void copy()}>{copied ? <><Check size={15} /> Copiado</> : <><Copy size={15} /> Copiar mensaje</>}</button>
    </div>
  );
}

function NewStudio({ onCreated }: { onCreated: (credentials: Credentials) => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    setBusy(true); setError('');
    try {
      const out = await api<{ credentials: Credentials }>('/api/admin/studios', { body: {
        name: f.get('name'), plan: f.get('plan'), owner: { name: f.get('ownerName'), email: f.get('ownerEmail') },
      } });
      form.reset(); setOpen(false); await onCreated(out.credentials);
    } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  };
  if (!open) return <button className="btn primary" onClick={() => setOpen(true)}><Plus size={16} /> Nuevo estudio</button>;
  return (
    <form className="panel-box admin-form" onSubmit={submit}>
      <div className="credentials-head"><h3>Nuevo estudio</h3><button type="button" className="icon-btn" aria-label="Cancelar" onClick={() => setOpen(false)}><X size={15} /></button></div>
      {error && <div className="error-box" role="alert">{error}</div>}
      <div className="form-grid">
        <div className="field"><label htmlFor="sname">Nombre del estudio</label><input className="input" id="sname" name="name" required autoFocus /></div>
        <div className="field"><label htmlFor="splan">Plan</label>
          <select className="input" id="splan" name="plan" defaultValue="starter">
            {plans.map(p => <option key={p.id} value={p.id}>{p.name} · US$ {p.priceUsd}/mes · {p.statementsPerYear.toLocaleString('es-AR')} resúmenes</option>)}
          </select></div>
        <div className="field"><label htmlFor="oname">Titular · nombre</label><input className="input" id="oname" name="ownerName" required /></div>
        <div className="field"><label htmlFor="oemail">Titular · correo</label><input className="input" id="oemail" name="ownerEmail" type="email" required /></div>
      </div>
      <p className="hint">Folio genera una contraseña temporal para la titular. Después ella (o vos) puede sumar al resto del equipo.</p>
      <button className="btn primary" disabled={busy}>{busy ? 'Creando…' : 'Crear estudio'}</button>
    </form>
  );
}

function StudioUsers({ studio, onCredentials }: { studio: AdminStudio; onCredentials: (c: Credentials) => void }) {
  const [users, setUsers] = useState<AdminUser[] | null>(null);
  const [error, setError] = useState('');
  const load = async () => setUsers(await api<AdminUser[]>(`/api/admin/studios/${studio.id}/users`));
  useEffect(() => { void load(); }, [studio.id]);
  const add = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    setError('');
    try {
      const out = await api<{ credentials: Credentials }>(`/api/admin/studios/${studio.id}/users`, { body: Object.fromEntries(f) });
      form.reset(); onCredentials(out.credentials); await load();
    } catch (err) { setError((err as Error).message); }
  };
  const reset = async (u: AdminUser) => {
    if (!confirm(`¿Generar una contraseña temporal nueva para ${u.email}? Se cierran sus sesiones abiertas.`)) return;
    const out = await api<{ credentials: Credentials }>(`/api/admin/users/${u.id}/reset`, { body: {} });
    onCredentials(out.credentials); await load();
  };
  const remove = async (u: AdminUser) => {
    if (!confirm(`¿Quitar el acceso de ${u.email}? Sus cargas quedan en el estudio.`)) return;
    try { await api(`/api/admin/users/${u.id}`, { method: 'DELETE' }); await load(); } catch (err) { setError((err as Error).message); }
  };
  if (!users) return <div className="hint" style={{ padding: 14 }}>Cargando usuarios…</div>;
  return (
    <div className="studio-users">
      {error && <div className="error-box" role="alert">{error}</div>}
      <div className="table-wrap">
        <table className="plain">
          <thead><tr><th>Nombre</th><th>Correo</th><th>Rol</th><th>Estado</th><th /></tr></thead>
          <tbody>{users.map(u => (
            <tr key={u.id}>
              <td>{u.name}</td><td>{u.email}</td><td>{u.role === 'owner' ? 'Titular' : 'Usuario'}</td>
              <td>{u.mustChange ? <span className="chip questions">Falta su primer ingreso</span> : <span className="hint">Último ingreso {fmtDate(u.lastLogin)}</span>}</td>
              <td className="row-actions">
                <button className="btn small" onClick={() => void reset(u)}><KeyRound size={14} /> Nueva contraseña</button>
                <button className="icon-btn" aria-label={`Quitar a ${u.email}`} title="Quitar acceso" onClick={() => void remove(u)}><X size={15} /></button>
              </td>
            </tr>
          ))}</tbody>
        </table>
      </div>
      <form className="inline-form" onSubmit={add}>
        <div className="field"><label htmlFor={`un-${studio.id}`}>Nombre</label><input className="input" id={`un-${studio.id}`} name="name" required /></div>
        <div className="field"><label htmlFor={`ue-${studio.id}`}>Correo</label><input className="input" id={`ue-${studio.id}`} name="email" type="email" required /></div>
        <div className="field"><label htmlFor={`ur-${studio.id}`}>Rol</label>
          <select className="input" id={`ur-${studio.id}`} name="role" defaultValue="member"><option value="member">Usuario</option><option value="owner">Titular</option></select></div>
        <button className="btn primary"><UserPlus size={15} /> Agregar usuario</button>
      </form>
    </div>
  );
}

function StudioRow({ studio, onChanged, onCredentials, onEnter }: { studio: AdminStudio; onChanged: () => Promise<void>; onCredentials: (c: Credentials) => void; onEnter: () => void }) {
  const [open, setOpen] = useState(false);
  const plan = plans.find(p => p.id === studio.plan)!;
  const update = async (body: Record<string, unknown>) => { await api(`/api/admin/studios/${studio.id}`, { method: 'PUT', body }); await onChanged(); };
  return (
    <div className={'studio-card' + (studio.active ? '' : ' inactive')}>
      <div className="studio-main">
        <button className="studio-toggle" onClick={() => setOpen(!open)} aria-expanded={open}>
          {open ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
          <span className="studio-name"><Building2 size={15} /> {studio.name}</span>
          {!studio.active && <span className="chip questions">Pendiente de habilitar</span>}
        </button>
        <div className="studio-stats">
          <span><strong>{studio.users}</strong> usuarios</span>
          <span><strong>{studio.clients}</strong> clientes</span>
          <span><strong>{studio.statementsThisYear.toLocaleString('es-AR')}</strong> / {plan.statementsPerYear.toLocaleString('es-AR')} resúmenes</span>
          <span>IA {usd(studio.aiUsdThisMonth)}</span>
          <span className="hint">Actividad {fmtDate(studio.lastActivity)}</span>
        </div>
        <div className="studio-actions">
          <label className="enable-toggle" title="Sin habilitar, el estudio puede entrar pero no procesar resúmenes">
            <input type="checkbox" checked={studio.active} aria-label={`Habilitar ${studio.name}`} data-testid="studio-enabled"
              onChange={e => void update({ active: e.target.checked })} /> Habilitado
          </label>
          <select className="input small" aria-label={`Plan de ${studio.name}`} value={studio.plan} onChange={e => void update({ plan: e.target.value })}>
            {plans.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          <button className="btn primary" onClick={onEnter}><LogIn size={15} /> Entrar</button>
        </div>
      </div>
      {open && (
        <>
          <StudioUsers studio={studio} onCredentials={onCredentials} />
          <div className="studio-foot">
            <span className="hint">Alta {fmtDate(studio.created)} · Sin el tilde "Habilitado" el estudio puede entrar pero no procesar.</span>
          </div>
        </>
      )}
    </div>
  );
}

export function AdminPanel({ me, refreshMe }: { me: Me; refreshMe: () => Promise<unknown> }) {
  const [studios, setStudios] = useState<AdminStudio[] | null>(null);
  const [credentials, setCredentials] = useState<Credentials | null>(null);
  const load = async () => setStudios(await api<AdminStudio[]>('/api/admin/studios'));
  useEffect(() => { void load(); }, []);
  const enter = async (studioId: string | null) => {
    await api('/api/admin/act', { body: { studioId } });
    await refreshMe();
    go('/app');
  };
  const logout = async () => { await api('/api/logout', { body: {} }); window.location.hash = '/'; window.location.reload(); };
  const total = studios?.reduce((s, x) => s + x.statementsThisYear, 0) || 0;
  const ai = studios?.reduce((s, x) => s + x.aiUsdThisMonth, 0) || 0;
  return (
    <div className="public admin">
      <header className="public-top">
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}><Brand big /><span className="chip ready">Administración</span></div>
        <nav>
          <button className="btn ghost" onClick={() => void enter(null)} title="Tu estudio de pruebas"><FlaskConical size={15} /> Mi espacio de prueba</button>
          <button className="btn ghost" onClick={() => go('/admin/cuenta')}><KeyRound size={15} /> Mi contraseña</button>
          <button className="icon-btn" onClick={() => void logout()} aria-label="Cerrar sesión" title="Cerrar sesión"><LogOut size={16} /></button>
        </nav>
      </header>
      <div className="page-inner admin-inner">
        <span className="eyebrow">Hola, {me.user.name.split(' ')[0]}</span>
        <div className="admin-title">
          <h2>Estudios</h2>
          <NewStudio onCreated={async c => { setCredentials(c); await load(); }} />
        </div>
        {credentials && <CredentialsCard credentials={credentials} onClose={() => setCredentials(null)} />}
        {studios && (
          <div className="stats">
            <div className="stat"><small>Estudios habilitados</small><div>{studios.filter(s => s.active).length}</div></div>
            <div className="stat"><small>Pendientes de habilitar</small><div>{studios.filter(s => !s.active).length}</div></div>
            <div className="stat"><small>Usuarios</small><div>{studios.reduce((s, x) => s + x.users, 0)}</div></div>
            <div className="stat"><small>Resúmenes este año</small><div>{total.toLocaleString('es-AR')}</div></div>
            <div className="stat"><small>IA este mes</small><div>{usd(ai)}</div></div>
          </div>
        )}
        {!studios ? <p className="hint">Cargando…</p> : !studios.length ? (
          <div className="panel-box"><h3>Todavía no hay estudios</h3><p className="hint">Creá el primero con "Nuevo estudio". Para probar sin tocar a nadie, usá "Mi espacio de prueba".</p></div>
        ) : studios.map(s => <StudioRow key={s.id} studio={s} onChanged={load} onCredentials={setCredentials} onEnter={() => void enter(s.id)} />)}
      </div>
    </div>
  );
}
