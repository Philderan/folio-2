import { createApp } from './app.js';
import { port, aiMode, ai } from './config.js';
import { purgeOldJobs } from './jobs.js';

const app = createApp();
purgeOldJobs();
setInterval(purgeOldJobs, 3600e3).unref();
app.listen(port, () => {
  console.log(`Folio 2 escuchando en http://localhost:${port} · IA: ${aiMode() === 'openai' ? ai.model : 'motor local (sin OPENAI_API_KEY)'}`);
});
