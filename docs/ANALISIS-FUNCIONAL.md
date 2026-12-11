# Folio 2 — Análisis funcional

Estado: primera versión funcionando de punta a punta con datos ficticios (diciembre 2026). Pensado para revisar y reordenar con feedback.

## 1. Qué es

Folio convierte los PDF digitales de los resúmenes bancarios de los clientes de un estudio contable en el Excel de conciliación **con el diseño de ese estudio**. Aprende de las respuestas de los empleados: lo que se responde una vez no se vuelve a preguntar.

- Web, multi-estudio, usuario y contraseña.
- Solo PDF digitales (descargados del home banking). Los escaneados se rechazan con un mensaje claro.
- "Conciliar" = pasar cada movimiento del PDF a la columna correcta del Excel. Lo que el estudio haga después con ese Excel queda fuera de alcance.
- El empleado **no crea reglas**: sube archivos y contesta preguntas. Las reglas las arma Folio.

## 2. Caso de uso completo: de la compra a dos clientes cargados

### 2.1 Alta del estudio (una vez por estudio)

Mientras no haya cobro en línea, **el alta la hace el administrador de Folio** (`FOLIO_SIGNUP=closed`, valor por defecto):

1. **Landing** (`#/`): explica el producto y muestra los planes. Los botones dicen "Pedir acceso" / "Consultar" y llevan al contacto configurado (`FOLIO_CONTACT`: WhatsApp o correo).
2. El administrador entra a **`#/admin`** y crea el estudio: nombre, plan y titular (nombre y correo). Folio genera una **contraseña temporal** y muestra un mensaje listo para copiar y mandar.
3. La titular ingresa con la temporal y **Folio le pide elegir su propia contraseña** antes de seguir.
4. La titular (o el administrador) suma al equipo desde **Equipo**: también reciben contraseña temporal y la cambian al primer ingreso. Cada persona puede cambiar su contraseña desde el ícono de llave (Mi cuenta).
5. El estudio arranca **vacío**: sin clientes, sin bancos propios, sin reglas.

Con `FOLIO_SIGNUP=open` vuelve el alta libre desde la web (`#/registro`), pensada para cuando haya cobro integrado.

### 2.1.b Panel del administrador

- Lista de estudios con usuarios, clientes, resúmenes del año contra la cuota, costo de IA del mes y última actividad.
- Crear estudio con titular; agregar usuarios (titular o usuario); generar contraseña nueva (cierra sus sesiones); quitar acceso; cambiar plan; suspender o reactivar un estudio.
- **Entrar** a un estudio: el administrador ve y usa Folio como ese estudio (una franja ámbar lo recuerda) para probar o ayudar; "Volver al panel" sale.
- **Mi espacio de prueba**: un estudio interno del administrador, que no se lista ni ve nadie más.
- El primer administrador se crea en el servidor con `npm run admin -- correo "Nombre"` (ver `docs/DEPLOY.md`).

**Cobro (pendiente):** la opción natural en Argentina son las suscripciones de Mercado Pago (débito mensual con tarjeta), con alta automática del estudio al confirmarse el pago. Hasta entonces, el plan lo cambia el administrador y la pantalla "Plan y consumo" ofrece "Pedir el cambio".

### 2.2 Primera carga de un cliente (cliente A)

La pantalla principal es un chat, como cualquier asistente de IA: una conversación por carga (cliente + banco + moneda), historial a la izquierda y caja de texto abajo con clip para adjuntar. También se puede arrastrar y soltar.

1. **Nueva carga** → "Hola, Lucía. ¿Qué cargamos hoy?".
2. La empleada arrastra **1 o 2 PDF de este año** del cliente A.
3. Folio lee el PDF:
   - Si el banco es nuevo para *todo* Folio, usa la IA una sola vez para aprender dónde están el titular, las cuentas y los saldos. Ese perfil de lectura se comparte entre estudios (no contiene datos de clientes).
   - Detecta titular y CUIT → **crea el cliente** si no existe (o lo asocia si ya existe por CUIT o nombre).
   - Detecta cuentas y moneda → crea las cuentas.
   - Controla que saldo inicial + movimientos = saldo final y lo informa ("Saldos ✓" o la diferencia).
4. Si el estudio todavía no tiene formato para ese cliente, banco y moneda, Folio pide **el Excel conciliado del año pasado** (uno por moneda: si el PDF trae pesos y dólares, pide los dos; se pueden subir juntos con el PDF) (tarjeta "Falta el Excel modelo"). Si el estudio ya tiene un formato de otro cliente, ofrece "Usar ese formato".
5. Con el Excel del año pasado Folio:
   - reconoce a qué moneda corresponde cada Excel por los números de cuenta escritos en sus hojas (y si no, por "USD"/"Pesos" en el nombre o los títulos);
   - entiende la estructura (hoja, fila de títulos, columna de fecha y de concepto, celdas de período, saldos, cliente y número de cuenta), con IA y, si falla, con heurística local;
   - deduce si cada columna es entrada o salida de dinero con los saldos de cada hoja (saldo inicial + entradas − salidas = saldo final), sin depender del título;
   - **aprende** cada concepto del año pasado → columna (mayoría ≥ 75 %), para el cliente;
   - lo genérico (IVA, Ley 25.413, SIRCREB, comisiones, FCI…) lo aprende también **para el estudio**;
   - guarda el Excel como **modelo** (formato, fórmulas y estilos; sin datos).
6. **Preguntas**: solo los conceptos que no pudo resolver. Cada pregunta muestra el texto del banco, si entra o sale dinero, cantidad, total, fecha y un combo con **los nombres reales de las columnas del Excel**, agrupados en "Sale dinero" / "Entra dinero".
   - Si hay sugerencia confiable (regla del estudio, tipo genérico, parecido a otra regla del cliente, IA), viene preseleccionada → "Confirmar todo".
   - Las transferencias (caso difícil) **no** se preseleccionan: se muestra "¿Es Cobros?" para elegir en un clic.
   - En vez de elegir, se puede explicar en el chat: *"las transferencias de Rivera son cobros"*. Folio interpreta y marca las preguntas afectadas.
7. **Descarga**: tarjeta con el Excel ("Cliente - Banco - Pesos - 2026.xlsx"), una hoja por cuenta y mes, copiada del modelo, con período, saldos y movimientos en sus columnas. Se puede descargar con pendientes: salen en rojo con una nota.
8. "Ver movimientos" muestra la tabla y permite corregir la columna de cualquier movimiento; la corrección se vuelve regla.

### 2.3 Resto del año del cliente A

1. En la misma carga (o en una nueva) se suben los PDF de los meses restantes.
2. Lo conocido se resuelve solo; **solo aparecen preguntas por conceptos nuevos**, con el mismo circuito.
3. Se descarga un único Excel con todos los meses. Los saldos se encadenan mes a mes.
4. El modelo queda guardado: el año que viene alcanza con subir los PDF.

### 2.4 Segundo cliente (cliente B)

1. Nueva carga → PDF del cliente B.
2. Si el estudio usa el mismo diseño de Excel para todos: "Usar ese formato" y listo. Si B tiene su propio Excel, se sube como en 2.2.
3. Lo genérico ya aprendido en el estudio (IVA, impuestos, comisiones…) **no se pregunta de nuevo**. Solo quedan las transferencias y conceptos propios de B.
4. Si se sube por error un PDF de otro cliente en esta carga, Folio lo rechaza: "es de X, pero esta carga es de Y".

### 2.5 Seguimiento

- **Clientes**: tarjetas con cuentas y bancos, modelos de Excel, cantidad de reglas aprendidas y acceso a la última carga.
- **Plan y consumo**: resúmenes del año contra la cuota, consumo de IA del mes por operación (llamadas, tokens, costo) y cambio de plan.
- Barra lateral: uso del plan siempre visible.

## 3. Memoria (de dónde salen las respuestas)

Orden de búsqueda para cada concepto (clave normalizada + entra/sale):

| Nivel | Qué guarda | Alcance |
|---|---|---|
| Respuesta en la carga | lo que se contestó en esa conversación | la carga |
| Cliente | concepto → columna (incluye transferencias por contraparte) | cliente del estudio |
| Estudio | conceptos genéricos → columna, y tipo neutro → columna | estudio |
| Banco (compartido) | cómo se lee el PDF del banco; qué *significa* un concepto (p. ej. "IMP LEY 25413 S/CRED" = impuesto a los créditos) | todos los estudios |
| IA | sugerencia para lo que no está en ningún nivel (cacheada en la carga) | la carga |

Lo que nunca se comparte entre estudios: nombres de columnas, Excel, clientes, montos, contrapartes.

La **clave del concepto** quita fechas, números de operación y códigos, pero conserva CUIT de contrapartes y números cortos (Ley 25413). Así "TRANSF RECIBIDA 12/07 REF 0001 DE LOPEZ 30-7088…" del mes siguiente es el mismo concepto.

## 4. IA y costos

La lectura de movimientos es determinística: no usa IA. La IA se usa solo para lo nuevo:

| Operación | Cuándo | Frecuencia |
|---|---|---|
| Aprender el formato de un banco | primer PDF de un banco desconocido para todo Folio | casi nunca |
| Entender un Excel modelo | al subir un Excel nuevo | una vez por cliente/banco/moneda |
| Sugerir columnas | conceptos sin respuesta en la memoria (lotes de 60) | al alta de cada cliente y con conceptos nuevos |
| Chat de revisión | cada mensaje de la empleada | a demanda |

Modelo: `gpt-5.4-mini-2026-03-17` (US$ 0,75 entrada / US$ 4,50 salida por millón de tokens), configurable por `.env`.

**Estimación pesimista** (4.000 tokens de entrada + 1.500 de salida con razonamiento por llamada ≈ US$ 0,01):

- Alta de un cliente (1 Excel + 3 lotes de sugerencias + 10 mensajes de chat): ~14 llamadas ≈ **US$ 0,14**.
- Mes recurrente de un cliente ya aprendido: 0 a 1 llamada ≈ **US$ 0,00–0,01**.
- Estudio Starter (2.000 resúmenes/año ≈ 170/mes) en su primer mes, dando de alta 40 clientes: ≈ US$ 6–8. Meses siguientes: < US$ 2.
- US$ 25 de presupuesto de IA alcanzan para unas 2.500 llamadas pesimistas (~180 altas de cliente completas).

Cada llamada queda registrada (tokens y costo) en `ai_usage`. Cada plan tiene un **tope interno de IA por mes** (25 / 60 / 140 US$). Si se supera, Folio sigue funcionando con su motor local y solo pregunta más. Sin clave de OpenAI funciona igual con el motor local, y registra lo que *hubiera costado*, para presupuestar.

## 5. Planes

Un **resumen** = una cuenta durante un mes (lo que vende el estudio a su cliente). Cuota anual, sin límite de clientes ni de bancos.

| Plan | Precio | Resúmenes/año | Usuarios | Tope IA interno/mes |
|---|---|---|---|---|
| Starter | US$ 100/mes | 2.000 | 3 | US$ 25 |
| Estudio | US$ 220/mes | 6.000 | 10 | US$ 60 |
| Grande | US$ 450/mes | 15.000 | ilimitados | US$ 140 |

Volver a subir el mismo período de la misma cuenta no consume cuota. Al superar la cuota, la carga se frena con un mensaje para cambiar de plan.

## 6. Privacidad (mínima viable)

- Los PDF **no se guardan**: se leen en memoria y solo quedan los movimientos en la carga.
- 72 h después de descargar el Excel, se borran los movimientos de la carga (`FOLIO_RETENTION_HOURS`). Quedan el modelo, las reglas y los totales para la cuota.
- A OpenAI se manda texto mínimo (encabezado del PDF, títulos del Excel, conceptos con ejemplos) con `store: false`.
- Pendiente para más adelante: hashing de conceptos de contraparte, cifrado en reposo, borrado del modelo a pedido.

## 7. Diseño y UX

- Estética de Folio v1: fondo verde casi negro (#0b100e), acento verde claro (#a4dc8a), ámbar para dudas y rojo suave para errores, tipografía Inter.
- Patrón de chat de IA actual: conversación por carga, historial lateral, composer abajo con adjuntar, arrastrar y soltar en cualquier lugar, tarjetas de acción dentro del hilo (Excel faltante, preguntas, descarga).
- Una sola acción principal por tarjeta. Las sugerencias dicen de dónde vienen ("Ya lo usa el estudio", "Sugerido por IA").
- Responsive: en el celular la barra lateral pasa a un menú.

## 8. Supuestos a confirmar

- **A.** ¿Un Excel por cliente + banco + moneda con una hoja por mes? (así lo genera hoy). ¿O una hoja por año?
- **B.** ¿Las categorías son siempre columnas de importe (como el Excel de v1)? Si algún estudio usa una columna "cuenta contable" con código, hay que agregar ese modo.
- **C.** ¿Los conceptos sin respuesta pueden ir a una columna "Otros", o siempre deben quedar marcados en rojo como hoy?
- **D.** ¿El empleado puede cambiar la columna de una regla del estudio, o solo el dueño?
- **E.** Precios y cuotas: definidos sin hablar con clientes; revisar con los primeros estudios.

## 9. Límites conocidos de esta versión

- Probado con PDF y Excel **ficticios** generados por las pruebas. Falta probar con resúmenes reales de varios bancos (Macro, Galicia, Santander, Nación, Provincia, BBVA…) y con el Excel real del estudio.
- Falta prueba real con la clave de OpenAI (solo se probó el motor local, sin costo).
- El Excel de salida copia formato, estilos y fórmulas de la hoja modelo con ExcelJS; hay que verificar en Excel real formatos condicionales, validaciones y otros detalles.
- No se puede todavía volver a subir un Excel corregido a mano para que Folio aprenda de él.
- Folio ignora lo que haya debajo de la fila 5.000 de cada hoja del Excel (celdas sueltas o formato hasta la última fila, como en la planilla real de Macro). Con eso, una planilla de 36 hojas se procesa en segundos; antes dejaba al servidor sin memoria.
- Los nombres de las hojas de salida son "Julio 2026" (o "Julio 2026 3-999999/9" si hay varias cuentas), no los del modelo ("07 1"). A confirmar si importa.
- Sin cobro integrado, sin recuperación de contraseña, sin auditoría.
