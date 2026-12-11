// Carga el archivo .env de la carpeta del proyecto (si existe) sin pisar variables ya definidas
// por el sistema (systemd, pm2, etc.). Se importa antes que cualquier otra configuración.
import fs from 'node:fs';
import path from 'node:path';

const file = path.resolve(process.env.FOLIO_ENV_FILE || '.env');
if (fs.existsSync(file)) {
  for (const raw of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const at = line.indexOf('=');
    if (at < 1) continue;
    const key = line.slice(0, at).replace(/^export\s+/, '').trim();
    let value = line.slice(at + 1).trim();
    if (/^(['"]).*\1$/.test(value)) value = value.slice(1, -1);
    if (process.env[key] === undefined) process.env[key] = value;
  }
}
