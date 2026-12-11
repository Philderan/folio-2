import { useState, type FormEvent } from 'react';
import { KeyRound } from 'lucide-react';
import { api } from './api';
import { Brand } from './ui';
import type { Me } from '../shared/types';

function PasswordForm({ onDone, submitLabel, email }: { onDone: () => Promise<void> | void; submitLabel: string; email: string }) {
  const [error, setError] = useState('');
  const [ok, setOk] = useState(false);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    setError(''); setOk(false);
    if (f.get('next') !== f.get('repeat')) { setError('Las dos contraseñas nuevas no coinciden.'); return; }
    setBusy(true);
    try {
      await api('/api/password', { body: { current: f.get('current'), next: f.get('next') } });
      form.reset(); setOk(true); await onDone();
    } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  };
  return (
    <form onSubmit={submit}>
      <input type="email" name="username" autoComplete="username" value={email} readOnly hidden />
      {error && <div className="error-box" role="alert">{error}</div>}
      {ok && <div className="ok-box" role="status">Listo, tu contraseña quedó cambiada.</div>}
      <div className="field"><label htmlFor="current">Contraseña actual</label><input className="input" id="current" name="current" type="password" autoComplete="current-password" required /></div>
      <div className="field"><label htmlFor="next">Nueva contraseña</label><input className="input" id="next" name="next" type="password" autoComplete="new-password" minLength={8} required /></div>
      <div className="field"><label htmlFor="repeat">Repetila</label><input className="input" id="repeat" name="repeat" type="password" autoComplete="new-password" minLength={8} required /></div>
      <p className="hint" style={{ marginTop: -4 }}>Al menos 8 caracteres. Las otras sesiones abiertas se cierran.</p>
      <button className="btn primary block" disabled={busy}>{busy ? 'Guardando…' : submitLabel}</button>
    </form>
  );
}

/** Primer ingreso con contraseña temporal: hay que elegir una propia antes de seguir. */
export function ForcedPasswordChange({ me, onDone }: { me: Me; onDone: () => Promise<void> }) {
  const logout = async () => { await api('/api/logout', { body: {} }); window.location.hash = '/'; window.location.reload(); };
  return (
    <div className="public">
      <header className="public-top"><Brand big /></header>
      <div className="auth-wrap narrow">
        <div className="auth-card">
          <span className="eyebrow"><KeyRound size={13} style={{ verticalAlign: -2 }} /> Primer ingreso</span>
          <h1>Hola, {me.user.name.split(' ')[0]}. Elegí tu contraseña</h1>
          <p>Entraste con una contraseña temporal. Poné una propia para seguir.</p>
          <PasswordForm onDone={onDone} submitLabel="Guardar y entrar" email={me.user.email} />
          <p className="hint" style={{ marginTop: 16 }}><button className="link-btn" onClick={() => void logout()}>Salir</button></p>
        </div>
      </div>
    </div>
  );
}

export function AccountPage({ me }: { me: Me }) {
  return (
    <div className="page"><div className="page-inner" style={{ maxWidth: 520 }}>
      <span className="eyebrow">{me.studio.name}</span>
      <h2>Mi cuenta</h2>
      <p>{me.user.name} · {me.user.email}</p>
      <div className="panel-box">
        <h3>Cambiar contraseña</h3>
        <PasswordForm onDone={() => undefined} submitLabel="Cambiar contraseña" email={me.user.email} />
      </div>
    </div></div>
  );
}
