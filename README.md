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

Sin `OPENAI_API_KEY` (o con `FOLIO_AI=local`) Folio usa su motor local, sin costo, y registra cuánto hubiera costado con OpenAI.

Los datos quedan en `data/` (SQLite y modelos de Excel). `data/` no entra en Git.

## Probar con archivos de ejemplo

`demo/` tiene archivos **ficticios** (`npm run demo:files` los regenera):

1. Registrarse con cualquier plan.
2. Nueva carga → subir `1-acme-banco-pampa-2026-07.pdf`.
3. Cuando lo pida, subir `2-acme-banco-pampa-2025-conciliado.xlsx` (el "Excel del año pasado").
4. Contestar las dudas (combo o chat: "las transferencias de rivera son cobros") y descargar.
5. Subir agosto a noviembre en la misma carga: no debería preguntar nada.
6. Nueva carga → `3-rivera-banco-litoral-2026-07.pdf` → "Usar ese formato": solo pregunta transferencias y conceptos propios.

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
- `tests/` pruebas con PDF y Excel ficticios generados en el momento.
