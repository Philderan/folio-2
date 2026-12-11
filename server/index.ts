import { createApp } from './app.js';
import { port, aiMode, ai } from './config.js';
import { purgeOldJobs } from './jobs.js';
import { ensureAdmin } from './auth.js';

// Administrador inicial desde el .env (opcional). Si ya existe, no se toca su contraseña.
if (process.env.FOLIO_ADMIN_EMAIL && process.env.FOLIO_ADMIN_PASSWORD) {
  try {
    const r = ensureAdmin(process.env.FOLIO_ADMIN_EMAIL, 'Administración', process.env.FOLIO_ADMIN_PASSWORD, { keepExisting: true });
    if (r.created) console.log(`Administrador ${process.env.FOLIO_ADMIN_EMAIL} creado desde FOLIO_ADMIN_EMAIL.`);
  } catch (error) { console.error('[folio] FOLIO_ADMIN_EMAIL:', (error as Error).message); }
}

const app = createApp();
purgeOldJobs();
setInterval(purgeOldJobs, 3600e3).unref();
app.listen(port, () => {
  console.log(`Folio 2 escuchando en http://localhost:${port} · IA: ${aiMode() === 'openai' ? ai.model : 'motor local (sin OPENAI_API_KEY)'}`);
});

process.on('unhandledRejection', error => { console.error('[folio] error sin manejar:', error); });
