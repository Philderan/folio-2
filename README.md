# Folio 2

Resúmenes bancarios en PDF → Excel de conciliación con el diseño de cada estudio contable. Aprende de las respuestas: cliente → estudio → banco.

Análisis funcional, caso de uso completo, costos y planes: [docs/ANALISIS-FUNCIONAL.md](docs/ANALISIS-FUNCIONAL.md).

## Requisitos

- Node 22.5 o superior (usa `node:sqlite`). Sin Docker ni base externa.

## Correr

```bash
npm install
cp .env.example .env      # opcional: OPENAI_API_KEY para usar IA real
npm run build
npm start                 # http://localhost:3000
```

Desarrollo con recarga: `npm run dev` (API en :3000, web en :5173).

Crear el administrador (en la carpeta del proyecto): `npm run admin -- tu@correo.com "Tu nombre"`. Imprime una contraseña temporal; desde `/#/admin` se crean estudios y usuarios. Servidor, nginx y `.env`: [docs/DEPLOY.md](docs/DEPLOY.md).

Sin `OPENAI_API_KEY` (o con `FOLIO_AI=local`) Folio usa su motor local, sin costo, y registra cuánto hubiera costado con OpenAI.

Los datos quedan en `data/` (SQLite y modelos de Excel). `data/` no entra en Git.

## Probar con archivos de ejemplo

`demo/` tiene archivos **ficticios** (`npm run demo:files` los regenera):

1. Como administrador, crear un estudio y entrar con "Entrar". O registrarse desde la web ("Registrarte") y habilitar ese estudio con el tilde "Habilitado" del panel.
2. Nueva carga → subir `1-acme-banco-pampa-2026-07.pdf`.
3. Cuando lo pida, subir `2-acme-banco-pampa-2025-conciliado.xlsx` (el "Excel del año pasado").
4. Contestar las dudas (combo o chat: "las transferencias de rivera son cobros") y descargar.
5. Subir agosto a noviembre en la misma carga: no debería preguntar nada.
6. Nueva carga → `3-rivera-banco-litoral-2026-07.pdf` → "Usar ese formato": solo pregunta transferencias y conceptos propios.
7. Forma de Macro (3 cuentas, pesos y dólares): nueva carga y subir juntos `4-demo-macro-2026-07.pdf`, `5-demo-macro-pesos-2025.xlsx` y `6-demo-macro-dolares-2025.xlsx`. Sale listo, sin dudas.
8. Planilla **por categoría** (títulos en dos filas, conceptos propios del estudio, importes sumados por día): nueva carga y subir juntos `7-ficticia-categoria-2026-06.pdf` y `8-ficticia-categoria-2025.xlsx`. Pregunta 4 dudas agrupadas por tipo; el Excel sale con una fila por día y categoría, y una nota con los movimientos del banco.

## Verificar

```bash
npm run typecheck
npm test          # unitarias + flujo completo por API, con datos ficticios y motor local
npm run verify    # tipos + pruebas + build
```

## Estructura

- `server/` API Express: `auth`, `jobs` (flujo de una carga), `rules` (memoria), `pdf/` (lectura), `excel/` (modelo y salida), `ai/` (OpenAI y motor local).
- `src/` React: `Public` (landing, ingreso, alta), `Workspace` (barra lateral), `JobView` (chat de carga), `Pages` (clientes, plan, equipo).
- `shared/` tipos, planes y diccionario de conceptos.
- `server/admin.ts` y `src/Admin.tsx`: panel del administrador.
- `tests/` pruebas con PDF y Excel ficticios generados en el momento (incluida la forma de Macro).
