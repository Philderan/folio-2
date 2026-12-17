import { useCallback, useEffect, useState } from 'react';
import { Plus, Users, Building2, Gauge, LogOut, Menu, Trash2, KeyRound, ShieldCheck, ArrowLeft, Hourglass } from 'lucide-react';
import { api } from './api';
import { Brand, initials } from './ui';
import { go, type Route } from './main';
import type { JobListItem, Me } from '../shared/types';
import { JobScreen } from './JobView';
import { ClientsPage, PlanPage, TeamPage } from './Pages';
import { AccountPage } from './Account';

const statusLabel: Record<string, string> = { empty: 'Sin archivos', needs_template: 'Falta el modelo', questions: 'Con dudas', ready: 'Lista' };

export function Workspace({ me, route, refreshMe }: { me: Me; route: Route; refreshMe: () => Promise<void> }) {
  const [jobs, setJobs] = useState<JobListItem[]>([]);
  const [menu, setMenu] = useState(false);
  const refreshJobs = useCallback(async () => { setJobs(await api<JobListItem[]>('/api/jobs')); }, []);
  const refreshAll = useCallback(async () => { await Promise.all([refreshJobs(), refreshMe()]); }, [refreshJobs, refreshMe]);
  useEffect(() => { void refreshJobs().catch(() => {}); }, [refreshJobs]);
  useEffect(() => { setMenu(false); }, [route.path]);

  const jobMatch = /^\/app\/carga\/([\w-]+)/.exec(route.path);
  const jobId = jobMatch?.[1] || null;
  const section = route.path.split('/')[2] || '';
  const plan = me.studio.plan;
  const used = me.usage.statementsThisYear;
  const pct = Math.min(100, (used / plan.statementsPerYear) * 100);

  const backToAdmin = async () => { await api('/api/admin/act', { body: { studioId: null } }); await refreshMe(); go('/admin'); };
  const logout = async () => { await api('/api/logout', { body: {} }); window.location.hash = '/'; window.location.reload(); };
  const remove = async (id: string) => {
    if (!confirm('¿Borrar esta carga? Se eliminan sus movimientos; lo aprendido y los modelos se conservan.')) return;
    await api(`/api/jobs/${id}`, { method: 'DELETE' });
    await refreshJobs();
    if (jobId === id) go('/app');
  };

  let content;
  if (section === 'clientes') content = <ClientsPage />;
  else if (section === 'plan') content = <PlanPage me={me} refreshMe={refreshMe} />;
  else if (section === 'equipo') content = <TeamPage me={me} />;
  else if (section === 'cuenta') content = <AccountPage me={me} />;
  else content = <JobScreen key={jobId || 'new'} jobId={jobId} me={me} onChanged={refreshAll} onMenu={() => setMenu(true)} />;

  return (
    <div className="app">
      <aside className={'sidebar' + (menu ? ' open' : '')} aria-label="Navegación">
        <div className="sidebar-top">
          <Brand onClick={() => go('/app')} />
          <button className="btn primary block" onClick={() => go('/app')}><Plus size={16} /> Nueva carga</button>
        </div>
        <div className="sidebar-scroll">
          <button className={'side-item' + (section === 'clientes' ? ' active' : '')} onClick={() => go('/app/clientes')}><Building2 size={16} /><span className="title">Clientes</span></button>
          <div className="side-label">Cargas</div>
          {!jobs.length && <div className="hint" style={{ padding: '4px 9px' }}>Todavía no hay cargas.</div>}
          {jobs.map(j => (
            <div key={j.id} style={{ display: 'flex', alignItems: 'center' }}>
              <button className={'side-item' + (j.id === jobId ? ' active' : '')} onClick={() => go(`/app/carga/${j.id}`)} title={`${j.title} · ${statusLabel[j.status]}`}>
                <span className={'dot ' + j.status} aria-label={statusLabel[j.status]} />
                <span className="title">{j.title}</span>
              </button>
              {j.id === jobId && <button className="icon-btn" aria-label="Borrar carga" onClick={() => void remove(j.id)}><Trash2 size={14} /></button>}
            </div>
          ))}
        </div>
        <div className="sidebar-bottom">
          <div className="usage-card">
            <div className="row"><span>Plan {plan.name}</span><strong>{used.toLocaleString('es-AR')} / {plan.statementsPerYear.toLocaleString('es-AR')}</strong></div>
            <div className={'bar' + (pct > 85 ? ' amber' : '')}><span style={{ width: pct + '%' }} /></div>
            <div className="row" style={{ margin: '7px 0 0' }}><span>resúmenes este año</span></div>
          </div>
          <button className={'side-item' + (section === 'plan' ? ' active' : '')} onClick={() => go('/app/plan')}><Gauge size={16} /><span className="title">Plan y consumo</span></button>
          <button className={'side-item' + (section === 'equipo' ? ' active' : '')} onClick={() => go('/app/equipo')}><Users size={16} /><span className="title">Equipo</span></button>
          {me.user.admin && <button className="side-item" onClick={() => void backToAdmin()}><ShieldCheck size={16} /><span className="title">Panel de administración</span></button>}
          <div className="user-row">
            <span className="avatar">{initials(me.user.name)}</span>
            <div className="who"><div>{me.user.name}</div><small>{me.studio.name}</small></div>
            <button className="icon-btn" onClick={() => go('/app/cuenta')} aria-label="Mi cuenta" title="Mi cuenta y contraseña"><KeyRound size={16} /></button>
            <button className="icon-btn" onClick={() => void logout()} aria-label="Cerrar sesión" title="Cerrar sesión"><LogOut size={16} /></button>
          </div>
        </div>
      </aside>
      <div className={'scrim' + (menu ? ' open' : '')} onClick={() => setMenu(false)} />
      <main className="main">
        {me.user.admin && (
          <div className="acting-bar" role="status">
            <ShieldCheck size={15} />
            <span>{me.acting ? <>Estás dentro de <strong>{me.studio.name}</strong> como administrador. Lo que hagas queda en este estudio.</> : <>Tu espacio de prueba. Lo que cargues acá no lo ve ningún estudio.</>}</span>
            <button className="btn small" onClick={() => void backToAdmin()}><ArrowLeft size={14} /> Volver al panel</button>
          </div>
        )}
        {!me.studio.enabled && (
          <div className="acting-bar" role="status" data-testid="pending-bar">
            <Hourglass size={15} />
            <span>Tu cuenta ya está creada. Falta que el equipo de Folio <strong>habilite tu estudio</strong> para procesar resúmenes; mientras tanto podés recorrer la app.</span>
          </div>
        )}
        {section && section !== 'carga' && (
          <div className="main-head mobile-only">
            <button className="icon-btn" onClick={() => setMenu(true)} aria-label="Abrir menú"><Menu size={18} /></button>
          </div>
        )}
        {content}
      </main>
    </div>
  );
}
