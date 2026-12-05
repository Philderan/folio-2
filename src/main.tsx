import { StrictMode, useCallback, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';
import { api } from './api';
import type { Me } from '../shared/types';
import { Landing, Login, Signup } from './Public';
import { Workspace } from './Workspace';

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
    setMe(data.user ? (data as Me) : null);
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
  const inApp = route.path.startsWith('/app');
  if (me && !inApp && route.path !== '/') { go('/app'); return null; }
  if (!me && inApp) { go('/ingresar'); return null; }
  if (me && inApp) return <Workspace me={me} route={route} refreshMe={refreshMe} />;
  if (route.path === '/ingresar') return <Login onDone={async () => { await refreshMe(); go('/app'); }} />;
  if (route.path === '/registro') return <Signup initialPlan={route.params.get('plan') || 'estudio'} onDone={async () => { await refreshMe(); go('/app'); }} />;
  return <Landing loggedIn={!!me} />;
}

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
