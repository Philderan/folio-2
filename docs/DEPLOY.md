# Folio 2 en un VPS

Guía para un servidor Linux (DonWeb u otro) con Node 22.5+ y un proxy web (nginx o Caddy) delante.

## 1. Actualizar el código

```bash
cd /ruta/a/folio-2          # la carpeta donde está el repo
git pull
npm install
npm run build
# reiniciar el servicio (según cómo lo levantaste):
sudo systemctl restart folio   # systemd
# o: pm2 restart folio
```

La base (`data/folio.sqlite`) se actualiza sola al arrancar: no se pierden estudios, usuarios ni reglas.

## 2. Configuración (`.env` en la carpeta del proyecto)

Folio lee el `.env` de la carpeta desde donde se arranca (o el archivo que indique `FOLIO_ENV_FILE`). Las variables que ya defina systemd o pm2 tienen prioridad. Ver `.env.example`. Lo mínimo:

```
PORT=3000
FOLIO_DATA_DIR=./data
OPENAI_API_KEY=sk-...           # sin clave, Folio usa el motor local (sin costo, más preguntas)
FOLIO_SIGNUP=approval           # registro libre; procesan cuando el admin los habilita (closed: sin registro)
FOLIO_CONTACT=https://wa.me/549XXXXXXXXXX   # o un correo: lo ven quienes quieren contratar
FOLIO_SECURE_COOKIE=1           # solo si el sitio va por https
```

Al arrancar, el registro dice qué IA usa: `IA: gpt-5.4-mini-...` o `IA: motor local (sin OPENAI_API_KEY)`.

## 3. Crear el administrador

En el servidor, en la carpeta del proyecto y con el mismo usuario y `.env` del servicio:

```bash
npm run admin -- tu@correo.com "Tu nombre"
```

Imprime una contraseña temporal. Entrá en `https://tu-dominio/#/ingresar`: Folio pide elegir una contraseña propia y lleva al panel (`/#/admin`). Si te olvidás la contraseña, el mismo comando genera otra.

Alternativa sin consola: `FOLIO_ADMIN_EMAIL` y `FOLIO_ADMIN_PASSWORD` en el `.env`; al reiniciar se crea ese administrador (si ya existe, no se toca).

## 4. Proxy web: tamaño de archivos y tiempo de espera

Las planillas de un año completo suelen pesar más de 1 MB, que es el límite por defecto de nginx. Si se pasa, el navegador muestra "Los archivos superan el tamaño que acepta el servidor".

**nginx** (dentro del `server { ... }` del sitio):

```nginx
client_max_body_size 100m;
proxy_read_timeout 300s;
proxy_send_timeout 300s;

location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
}
```

Después: `sudo nginx -t && sudo systemctl reload nginx`.

**Caddy**:

```
tu-dominio.com.ar {
    encode zstd gzip
    request_body {
        max_size 100MB
    }
    reverse_proxy 127.0.0.1:3000 {
        transport http {
            read_timeout 300s
        }
    }
}
```

## 5. Si algo falla

- Registros del servicio: `journalctl -u folio -n 200` (systemd) o `pm2 logs folio`.
- "El servidor de Folio no respondió": el proceso se cayó o se reinició. Mirá los registros: un `heap out of memory` indica un archivo que Folio no pudo acotar; avisá con el tamaño y la cantidad de hojas, sin mandar el archivo.
- Memoria: con 1 GB de RAM alcanza; Folio limita cada hoja a 5.000 filas útiles.
- Copias de seguridad: alcanza con copiar `data/` (base SQLite y modelos de Excel) con el servicio detenido, o con `sqlite3 data/folio.sqlite ".backup copia.sqlite"`.
