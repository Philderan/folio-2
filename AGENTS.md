# Trabajar en Folio 2

Node 22, TypeScript, Express 5, React 19, Vite y SQLite (`node:sqlite`). Comandos desde la raíz. Sin Docker.

Antes de cambiar comportamiento, leer [docs/ANALISIS-FUNCIONAL.md](docs/ANALISIS-FUNCIONAL.md) y actualizarlo si cambia lo confirmado.

- `npm run verify`: tipos, pruebas (unitarias y flujo por API) y build.
- Las pruebas usan `FOLIO_AI=local`, base en memoria y datos ficticios de `tests/fixtures.ts`. No habilitar llamadas pagas para verificar.
- Una descarga correcta no alcanza: comprobar celdas, hojas y columnas del XLSX.

Reglas:

- PDF, Excel, cuentas, capturas y secretos reales nunca entran en Git. `demo/` solo tiene archivos ficticios generados por `scripts/demo-files.ts`.
- Lo que se comparte entre estudios es solo la lectura del banco (`bank_profiles`) y el significado neutro de conceptos (`concept_types`). Columnas, modelos y reglas son del estudio.
- El empleado no crea reglas: las arma Folio a partir de Excel y respuestas.
- La lectura de movimientos es determinística; la IA solo para lo nuevo, siempre por `useAI` (registra costo y cae al motor local).
- UI: estética de Folio (verdes, Inter), patrón de chat. Mantener `data-testid` usados por las pruebas.
- Sin force-push ni reescritura de historia.
