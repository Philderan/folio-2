import { useState, type FormEvent } from 'react';
import { Check, FileSpreadsheet, FileText, ArrowRight } from 'lucide-react';
import { api, contactHref, useConfig } from './api';
import { Brand, BrandIcon } from './ui';
import { go } from './main';
import type { Plan } from '../shared/types';

/** "Registrarte" si el alta está abierta; "Pedir acceso" (contacto) si la hace solo el equipo de Folio. */
function StartLink({ className, children }: { className: string; children?: React.ReactNode }) {
  const config = useConfig();
  if (config.signupOpen) return <a className={className} href="#/registro">{children || 'Registrarte'}</a>;
  const external = !!config.contact;
  return <a className={className} href={contactHref(config.contact, 'Quiero usar Folio')} {...(external ? { target: '_blank', rel: 'noreferrer' } : {})}>Pedir acceso</a>;
}

function PublicTop({ loggedIn }: { loggedIn?: boolean }) {
  return (
    <header className="public-top">
      <Brand big />
      <nav>
        {loggedIn ? <a className="btn primary" href="#/app">Ir a mis cargas</a> : <>
          <a className="btn ghost" href="#/ingresar">Ingresar</a>
          <StartLink className="btn primary" />
        </>}
      </nav>
    </header>
  );
}

export function PlanFeatures({ plan }: { plan: Plan }) {
  return (
    <ul>
      <li><Check size={15} /> {plan.statementsPerYear.toLocaleString('es-AR')} resúmenes por año <span className="hint">(una cuenta, un mes)</span></li>
      <li><Check size={15} /> {plan.users === null ? 'Usuarios ilimitados' : `Hasta ${plan.users} usuarios`}</li>
      <li><Check size={15} /> Clientes y bancos ilimitados</li>
      <li><Check size={15} /> Aprende las reglas de tu estudio</li>
    </ul>
  );
}

export function Landing({ loggedIn }: { loggedIn: boolean }) {
  return (
    <div className="public">
      <PublicTop loggedIn={loggedIn} />
      <section className="hero">
        <div>
          <span className="eyebrow">Para estudios contables</span>
          <h1>Del resumen del banco <span>a tu Excel</span>, sin pasar movimiento por movimiento.</h1>
          <p>Subí los PDF del home banking y el Excel que ya usa tu estudio. Folio arma la planilla con tu formato, te pregunta solo lo que no sabe y aprende cómo lo cargan para la próxima vez.</p>
          <div className="hero-actions">
            {!loggedIn && <StartLink className="btn primary"><>Registrarte <ArrowRight size={16} /></></StartLink>}
            <a className="btn" href={loggedIn ? '#/app' : '#/ingresar'}>{loggedIn ? 'Ir a mis cargas' : 'Ya tengo cuenta'}</a>
          </div>
        </div>
        <div className="hero-preview" aria-hidden>
          <div className="preview-user"><FileText size={14} color="#e9a58f" /> galicia-julio.pdf <FileSpreadsheet size={14} color="#a4dc8a" /> ACME 2025.xlsx</div>
          <div className="preview-msg"><BrandIcon /><div>Leí <b>84 movimientos</b> de julio y aprendí <b>38 conceptos</b> del Excel del año pasado. Los saldos cierran ✓. Me quedan 2 dudas:</div></div>
          <div className="preview-q"><span>TRANSF RECIBIDA DE RIVERA SAS</span><span>Cobros ▾</span></div>
          <div className="preview-q"><span>LIQUIDACION POSNET VISA</span><span>Cobros ▾</span></div>
        </div>
      </section>
      <section className="section">
        <span className="eyebrow">Cómo funciona</span>
        <h2>Tres pasos, y cada vez menos preguntas</h2>
        <div className="steps-grid">
          <div className="step-card"><div className="num">1</div><h3>Subí un mes y el Excel del año pasado</h3><p>Con un resumen y la planilla que ya conciliaron, Folio entiende tu formato y cómo clasifican cada concepto.</p></div>
          <div className="step-card"><div className="num">2</div><h3>Respondé las dudas</h3><p>Lo que no puede deducir te lo pregunta con la columna sugerida. Elegís en un clic o se lo explicás por chat.</p></div>
          <div className="step-card"><div className="num">3</div><h3>Subí el resto del año y descargá</h3><p>Una hoja por mes con el diseño de tu Excel. Lo aprendido queda para el próximo cliente y el próximo año.</p></div>
        </div>
      </section>
      <div className="footer-note">Folio · Los PDF se procesan y los movimientos se borran después de descargar el Excel.</div>
    </div>
  );
}

export function Login({ onDone }: { onDone: () => Promise<void> }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true); setError('');
    try { await api('/api/login', { body: { email: f.get('email'), password: f.get('password') } }); await onDone(); }
    catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  };
  return (
    <div className="public">
      <PublicTop />
      <div className="auth-wrap narrow">
        <form className="auth-card" onSubmit={submit}>
          <h1>Ingresar</h1>
          <p>Entrá con el correo de tu estudio.</p>
          {error && <div className="error-box" role="alert">{error}</div>}
          <div className="field"><label htmlFor="email">Correo</label><input className="input" id="email" name="email" type="email" autoComplete="email" required /></div>
          <div className="field"><label htmlFor="password">Contraseña</label><input className="input" id="password" name="password" type="password" autoComplete="current-password" required /></div>
          <button className="btn primary block" disabled={busy}>{busy ? 'Ingresando…' : 'Ingresar'}</button>
          <p className="hint" style={{ marginTop: 16 }}>¿Tu estudio todavía no usa Folio? <StartLink className="" />.</p>
        </form>
      </div>
    </div>
  );
}

export function Signup({ onDone }: { onDone: () => Promise<void> }) {
  const config = useConfig();
  if (!config.signupOpen) return (
    <div className="public">
      <PublicTop />
      <div className="auth-wrap narrow">
        <div className="auth-card">
          <h1>Pedí tu acceso</h1>
          <p>Por ahora damos de alta cada estudio nosotros y te pasamos el usuario para ingresar.</p>
          <a className="btn primary block" href={contactHref(config.contact, 'Quiero usar Folio')}>Escribinos</a>
          <p className="hint" style={{ marginTop: 16 }}>¿Ya tenés usuario? <a href="#/ingresar">Ingresá</a>.</p>
        </div>
      </div>
    </div>
  );
  return <SignupForm onDone={onDone} />;
}

function SignupForm({ onDone }: { onDone: () => Promise<void> }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true); setError('');
    try {
      await api('/api/signup', { body: { studioName: f.get('studioName'), name: f.get('name'), email: f.get('email'), password: f.get('password') } });
      await onDone();
    } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  };
  return (
    <div className="public">
      <PublicTop />
      <div className="auth-wrap narrow">
        <form className="auth-card" onSubmit={submit}>
          <h1>Registrarte</h1>
          <p>Creá la cuenta de tu estudio. Vas a poder entrar enseguida; para procesar resúmenes, el equipo de Folio habilita tu estudio.</p>
          {error && <div className="error-box" role="alert">{error}</div>}
          <div className="field"><label htmlFor="studioName">Nombre del estudio</label><input className="input" id="studioName" name="studioName" required placeholder="Estudio Pérez & Asociados" /></div>
          <div className="field"><label htmlFor="name">Tu nombre</label><input className="input" id="name" name="name" required autoComplete="name" /></div>
          <div className="field"><label htmlFor="email">Correo</label><input className="input" id="email" name="email" type="email" required autoComplete="email" /></div>
          <div className="field"><label htmlFor="password">Contraseña</label><input className="input" id="password" name="password" type="password" minLength={8} required autoComplete="new-password" /><span className="hint">Al menos 8 caracteres.</span></div>
          <button className="btn primary block" disabled={busy}>{busy ? 'Creando…' : 'Crear cuenta'}</button>
          <p className="hint" style={{ marginTop: 14 }}>¿Ya tenés cuenta? <a href="#/ingresar">Ingresá</a>.</p>
        </form>
      </div>
    </div>
  );
}

export { go };
