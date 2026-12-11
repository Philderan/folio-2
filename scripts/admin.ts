// Crea o recupera el acceso de un administrador de Folio. Se corre en el servidor, en la carpeta del proyecto:
//   npm run admin -- tu@correo.com "Tu nombre"
// Imprime una contraseña temporal: al ingresar, Folio pide cambiarla.
import { ensureAdmin } from '../server/auth.js';
import { dataDir } from '../server/config.js';
import { all } from '../server/db.js';

const [email, ...nameParts] = process.argv.slice(2);
if (!email) {
  const admins = all<{ email: string; name: string }>("SELECT email, name FROM users WHERE role = 'admin' ORDER BY created");
  console.log('Uso: npm run admin -- correo@ejemplo.com "Nombre"');
  console.log(admins.length ? `Administradores actuales: ${admins.map(a => `${a.email} (${a.name})`).join(', ')}` : 'Todavía no hay administradores.');
  process.exit(1);
}
try {
  const result = ensureAdmin(email, nameParts.join(' ') || 'Administración');
  console.log(`${result.created ? 'Administrador creado' : 'Contraseña restablecida'} en ${dataDir}`);
  console.log(`  Correo:               ${email.trim().toLowerCase()}`);
  console.log(`  Contraseña temporal:  ${result.password}`);
  console.log('Ingresá en /#/ingresar: Folio te va a pedir que elijas tu contraseña.');
} catch (error) {
  console.error((error as Error).message);
  process.exit(1);
}
