import { useEffect, useState, type FormEvent } from 'react';
import { Check, FileSpreadsheet, FileText, ArrowRight, Sparkles } from 'lucide-react';
import { api, contactHref, useConfig } from './api';
import { Brand, BrandIcon } from './ui';
import { go } from './main';
import type { Plan } from '../shared/types';
import { plans as defaultPlans } from '../shared/plans';

/** "Empezar" si el alta está abierta; "Pedir acceso" (contacto) mientras la hace el equipo de Folio. */
function StartLink({ plan, className, children }: { plan?: string; className: string; children?: React.ReactNode }) {
  const config = useConfig();
  if (config.signupOpen) return <a className={className} href={`#/registro${plan ? `?plan=${plan}` : ''}`}>{children || 'Empezar'}</a>;
  const subject = plan ? `Quiero el plan ${plan} de Folio` : 'Quiero usar Folio';
  const external = !!config.contact;
  return <a className={className} href={contactHref(config.contact, subject)} {...(external ? { target: '_blank', rel: 'noreferrer' } : {})}>{plan ? 'Consultar' : 'Pedir acceso'}</a>;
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
  const [plans, setPlans] = useState<Plan[]>(defaultPlans);
  useEffect(() => { void api<Plan[]>('/api/plans').then(setPlans).catch(() => {}); }, []);
  return (
    <div className="public">
      <PublicTop loggedIn={loggedIn} />
      <section className="hero">
        <div>
          <span className="eyebrow">Para estudios contables</span>
          <h1>Del resumen del banco <span>a tu Excel</span>, sin pasar movimiento por movimiento.</h1>
          <p>Subí los PDF del home banking y el Excel que ya usa tu estudio. Folio arma la planilla con tu formato, te pregunta solo lo que no sabe y aprende cómo lo cargan para la próxima vez.</p>
          <div className="hero-actions">
            <StartLink className="btn primary"><>Empezar ahora <ArrowRight size={16} /></></StartLink>
            <a className="btn" href="#planes">Ver planes</a>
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
      <section className="section" id="planes">
        <span className="eyebrow">Planes</span>
        <h2>Pagás por resúmenes, no por clientes</h2>
        <div className="plans">
          {plans.map(p => (
            <div key={p.id} className={'plan' + (p.highlight ? ' highlight' : '')}>
              {p.highlight && <span className="tag">Más elegido</span>}
              <h3>{p.name}</h3>
              <div className="price">US$ {p.priceUsd}<small> / mes</small></div>
              <PlanFeatures plan={p} />
              <StartLink className={'btn block' + (p.highlight ? ' primary' : '')} plan={p.id}>Elegir {p.name}</StartLink>
            </div>
          ))}
        </div>
        <p className="hint" style={{ marginTop: 14 }}>Un resumen es una cuenta durante un mes. Si una cuenta trae pesos y dólares, cada moneda sale en su propio Excel. Si te quedás sin cupo, pasás al plan siguiente.</p>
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
          <p className="hint" style={{ marginTop: 16 }}>¿Tu estudio todavía no usa Folio? <StartLink className="" plan="">Pedí acceso</StartLink>.</p>
        </form>
      </div>
    </div>
  );
}

export function Signup({ initialPlan, onDone }: { initialPlan: string; onDone: () => Promise<void> }) {
  const config = useConfig();
  if (!config.signupOpen) return (
    <div className="public">
      <PublicTop />
      <div className="auth-wrap narrow">
        <div className="auth-card">
          <h1>Pedí tu acceso</h1>
          <p>Por ahora damos de alta cada estudio nosotros: te creamos la cuenta con el plan que elijas y te pasamos el usuario para ingresar.</p>
          <a className="btn primary block" href={contactHref(config.contact, `Quiero el plan ${initialPlan} de Folio`)}>Escribinos</a>
          <p className="hint" style={{ marginTop: 16 }}>¿Ya tenés usuario? <a href="#/ingresar">Ingresá</a>.</p>
        </div>
      </div>
    </div>
  );
  return <SignupForm initialPlan={initialPlan} onDone={onDone} />;
}

function SignupForm({ initialPlan, onDone }: { initialPlan: string; onDone: () => Promise<void> }) {
  const [plan, setPlan] = useState(defaultPlans.some(p => p.id === initialPlan) ? initialPlan : 'estudio');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true); setError('');
    try {
      await api('/api/signup', { body: { studioName: f.get('studioName'), name: f.get('name'), email: f.get('email'), password: f.get('password'), plan } });
      await onDone();
    } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  };
  return (
    <div className="public">
      <PublicTop />
      <div className="auth-wrap">
        <div>
          <span className="eyebrow">Paso 1 de 2 · Elegí tu plan</span>
          <h2 style={{ fontSize: 26, letterSpacing: -.8, margin: '10px 0 18px', fontWeight: 600 }}>¿Cuántos resúmenes cargan por año?</h2>
          <div className="plan-pick">
            {defaultPlans.map(p => (
              <div key={p.id} role="radio" aria-checked={plan === p.id} tabIndex={0} className={'plan selectable' + (plan === p.id ? ' selected' : '')}
                onClick={() => setPlan(p.id)} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') setPlan(p.id); }}>
                <div><h3>{p.name}</h3><span className="hint">{p.statementsPerYear.toLocaleString('es-AR')} resúmenes/año · {p.users === null ? 'usuarios ilimitados' : `${p.users} usuarios`}</span></div>
                <div className="price">US$ {p.priceUsd}<small>/mes</small></div>
              </div>
            ))}
          </div>
          <p className="hint" style={{ marginTop: 14 }}><Sparkles size={13} style={{ verticalAlign: -2 }} /> Ejemplo: 20 clientes con 3 bancos y 2 cuentas cada uno son unos 1.440 resúmenes al año → Starter.</p>
        </div>
        <form className="auth-card" onSubmit={submit}>
          <span className="eyebrow">Paso 2 de 2</span>
          <h1 style={{ marginTop: 8 }}>Creá la cuenta del estudio</h1>
          <p>Vas a ser la persona titular: después podés sumar a tu equipo.</p>
          {error && <div className="error-box" role="alert">{error}</div>}
          <div className="field"><label htmlFor="studioName">Nombre del estudio</label><input className="input" id="studioName" name="studioName" required placeholder="Estudio Pérez & Asociados" /></div>
          <div className="field"><label htmlFor="name">Tu nombre</label><input className="input" id="name" name="name" required autoComplete="name" /></div>
          <div className="field"><label htmlFor="email">Correo</label><input className="input" id="email" name="email" type="email" required autoComplete="email" /></div>
          <div className="field"><label htmlFor="password">Contraseña</label><input className="input" id="password" name="password" type="password" minLength={8} required autoComplete="new-password" /><span className="hint">Al menos 8 caracteres.</span></div>
          <button className="btn primary block" disabled={busy}>{busy ? 'Creando…' : `Crear cuenta con el plan ${defaultPlans.find(p => p.id === plan)!.name}`}</button>
          <p className="hint" style={{ marginTop: 14 }}>Versión de prueba: todavía no se cobra. ¿Ya tenés cuenta? <a href="#/ingresar">Ingresá</a>.</p>
        </form>
      </div>
    </div>
  );
}

export { go };
