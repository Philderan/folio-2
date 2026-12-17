# Folio 2 — Arquitectura y operación

Resumen para orientarse rápido. El detalle funcional está en [ANALISIS-FUNCIONAL.md](ANALISIS-FUNCIONAL.md) y la instalación en [DEPLOY.md](DEPLOY.md).

## Piezas

```
Navegador (React)  ──HTTP──>  Servidor Node (Express)  ──>  SQLite  data/folio.sqlite
  portada, registro,            ├─ server/pdf     lee el PDF (determinístico)
  chat de cargas,               ├─ server/excel   entiende el Excel modelo y arma el de salida
  panel de administración       ├─ server/ai      OpenAI (si hay clave) o motor local
                                ├─ server/jobs    cargas: clasificar, preguntar, descargar
                                └─ server/auth, admin   usuarios, sesiones, panel
                                         data/templates/   Excel modelo de cada estudio
```

- **Un solo proceso** Node 22 sirve la API y la web compilada (`dist/`). Sin Docker, sin base externa.
- **Base de datos:** sí, SQLite en un archivo (`data/folio.sqlite`), dentro de `FOLIO_DATA_DIR`. Se crea y se migra sola al arrancar.
- **IA:** OpenAI solo para lo que el código no resuelve (banco nuevo, estructura de un Excel raro, conceptos desconocidos, chat). Cada llamada queda registrada con su costo. Sin `OPENAI_API_KEY`, todo funciona con el motor local (más preguntas, costo cero).

## Qué guarda la base

| Tabla | Qué es | De quién |
|---|---|---|
| `studios`, `users`, `sessions` | Estudios, personas y sesiones. `studios.active` = tilde **Habilitado** | cada estudio |
| `clients`, `accounts` | Clientes y cuentas, creados solos desde los PDF | cada estudio |
| `templates` (+ archivo en `data/templates/`) | Excel modelo: formato y estructura aprendida | cada estudio |
| `rules`, `type_map` | Lo aprendido: concepto → columna, por cliente o para todo el estudio | cada estudio |
| `bank_profiles`, `concept_types` | Cómo se lee cada banco y qué tipo es cada concepto genérico (IVA, 25.413…) | compartido entre estudios, sin datos de clientes |
| `jobs`, `messages` | Cargas (chat) y sus movimientos. Los movimientos se borran 72 h después de descargar | cada estudio |
| `statement_usage`, `ai_usage` | Cupo de resúmenes y gasto de IA | cada estudio |

## Quién es quién

- **Administrador de Folio (vos):** usuario con rol `admin`. Entra a `/#/admin`. Ve todos los estudios, los habilita, crea estudios y usuarios, genera contraseñas, cambia planes, entra a un estudio ("Entrar") y tiene un espacio de prueba propio.
- **Titular de un estudio:** se registra en `/#/registro` (o lo crea el administrador). Suma a su equipo.
- **Usuario de un estudio:** carga resúmenes y contesta dudas.

## Operación en el servidor

Todo se hace en el VPS, en la carpeta del proyecto, por SSH.

| Para… | Comando |
|---|---|
| Actualizar a lo último | `git pull && npm install && npm run build` y reiniciar |
| Reiniciar | `sudo systemctl restart folio` (o `pm2 restart folio`) |
| Ver el registro | `journalctl -u folio -f` (o `pm2 logs folio`) |
| Crear el administrador o recuperar su contraseña | `npm run admin -- tu@correo.com "Tu nombre"` (imprime una temporal) |
| Ver qué administradores hay | `npm run admin` |
| Copia de seguridad | copiar la carpeta `data/` completa (base + modelos) con el servicio detenido |

El correo del administrador **no va en el repositorio**: se crea con el comando de arriba o con `FOLIO_ADMIN_EMAIL` / `FOLIO_ADMIN_PASSWORD` en el `.env` del servidor. No hay envío de correos: recuperar una contraseña es correr el comando (administrador) o "Nueva contraseña" en el panel (resto de usuarios).

## Registro y habilitación

`FOLIO_SIGNUP` en el `.env`:

- `approval` (por defecto): cualquiera se registra y entra; procesa recién cuando el administrador le pone el tilde **Habilitado**.
- `closed`: sin registro; los estudios los crea el administrador.
- `open`: habilitado al registrarse (pruebas).

Los estudios que crea el administrador desde el panel ya nacen habilitados.
