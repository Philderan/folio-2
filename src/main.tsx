import { StrictMode, useCallback, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';
import { api } from './api';
import type { Me } from '../shared/types';
import { Landing, Login, Signup } from './Public';
import { Workspace } from './Workspace';
import { AdminPanel } from './Admin';
import { AccountPage, ForcedPasswordChange } from './Account';
import { Brand } from './ui';

export type Route = { path: string; params: URLSearchParams };
const parse = (): Route => {
  const raw = window.location.hash.replace(/^#/, '') || '/';
  const [path, query] = raw.split('?');
  return { path, params: new URLSearchParams(query || '') };
};
export const go = (path: string) => { window.location.hash = path; };

function App() {
  const [route, setRoute] = useState(parse);
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  const refreshMe = useCallback(async () => {
    const data = await api<Me | { user: null }>('/api/me');
    const next = data.user ? (data as Me) : null;
    setMe(next);
    return next;
  }, []);
  useEffect(() => { void refreshMe().catch(() => setMe(null)); }, [refreshMe]);
  useEffect(() => {
    const onHash = () => setRoute(parse());
    const onLogout = () => setMe(null);
    window.addEventListener('hashchange', onHash);
    window.addEventListener('folio:logout', onLogout);
    return () => { window.removeEventListener('hashchange', onHash); window.removeEventListener('folio:logout', onLogout); };
  }, []);

  if (me === undefined) return null;
  // Un administrador va a su panel, salvo que haya entrado a un estudio.
  const home = (m: Me) => (m.user.admin && !m.acting ? '/admin' : '/app');
  const inApp = route.path.startsWith('/app');
  const inAdmin = route.path.startsWith('/admin');
  if (me?.user.mustChange) return <ForcedPasswordChange me={me} onDone={async () => { const m = await refreshMe(); if (m) go(home(m)); }} />;
  if (!me && (inApp || inAdmin)) { go('/ingresar'); return null; }
  if (me && inAdmin) {
    if (!me.user.admin) { go('/app'); return null; }
    if (route.path === '/admin/cuenta') return (
      <div className="public admin">
        <header className="public-top"><Brand big onClick={() => go('/admin')} /><nav><button className="btn ghost" onClick={() => go('/admin')}>Volver al panel</button></nav></header>
        <AccountPage me={me} />
      </div>
    );
    return <AdminPanel me={me} refreshMe={refreshMe} />;
  }
  if (me && !inApp && route.path !== '/') { go(home(me)); return null; }
  if (me && inApp) return <Workspace me={me} route={route} refreshMe={async () => { await refreshMe(); }} />;
  const afterLogin = async () => { const m = await refreshMe(); if (m && !m.user.mustChange) go(home(m)); };
  if (route.path === '/ingresar') return <Login onDone={afterLogin} />;
  if (route.path === '/registro') return <Signup initialPlan={route.params.get('plan') || 'estudio'} onDone={afterLogin} />;
  return <Landing loggedIn={!!me} />;
}

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
