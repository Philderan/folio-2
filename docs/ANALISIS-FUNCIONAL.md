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

Sin cobro en línea, el alta es **artesanal**: el estudio se registra solo, pero **no procesa hasta que el administrador lo habilita** (`FOLIO_SIGNUP=approval`, valor por defecto):

1. **Portada** (`#/`): explica el producto, sin planes ni precios. Dos botones: **Ingresar** y **Registrarte**.
2. **Registrarte** (`#/registro`): nombre del estudio, nombre, correo y contraseña. Se crea el estudio (plan Starter) con esa persona como titular y entra enseguida.
3. Mientras no esté habilitado, puede recorrer la app pero **no subir ni procesar**: una franja arriba lo explica y el servidor rechaza subidas, respuestas y descargas.
4. El administrador ve el estudio primero en la lista, marcado **"Pendiente de habilitar"**, y le pone el tilde **Habilitado**. Desde ese momento puede cargar. Sacar el tilde vuelve a frenar el procesamiento (sin impedir que entren).
5. La titular (o el administrador) suma al equipo desde **Equipo**: reciben contraseña temporal y la cambian al primer ingreso. Cada persona puede cambiar su contraseña desde el ícono de llave (Mi cuenta).
6. El estudio arranca **vacío**: sin clientes, sin bancos propios, sin reglas.

El administrador también puede crear el estudio él mismo desde `#/admin` (nombre, plan y titular): queda habilitado y Folio genera una **contraseña temporal** para pasarle a la titular, que la cambia al primer ingreso.

Otros modos: `FOLIO_SIGNUP=closed` (sin registro: solo crea estudios el administrador; la portada dice "Pedir acceso" y lleva a `FOLIO_CONTACT`) y `FOLIO_SIGNUP=open` (habilitado al registrarse; para pruebas y desarrollo).

### 2.1.b Panel del administrador

- Lista de estudios con usuarios, clientes, resúmenes del año contra la cuota, costo de IA del mes y última actividad.
- Crear estudio con titular; agregar usuarios (titular o usuario); generar contraseña nueva (cierra sus sesiones); quitar acceso; cambiar plan; tilde **Habilitado** por estudio (los pendientes aparecen primero).
- **Entrar** a un estudio: el administrador ve y usa Folio como ese estudio (una franja ámbar lo recuerda) para probar o ayudar; "Volver al panel" sale.
- **Mi espacio de prueba**: un estudio interno del administrador, que no se lista ni ve nadie más.
- El primer administrador se crea en el servidor con `npm run admin -- correo "Nombre"` (ver `docs/DEPLOY.md`).

**Cobro (pendiente):** la opción natural en Argentina son las suscripciones de Mercado Pago (débito mensual con tarjeta), con alta automática del estudio al confirmarse el pago. Hasta entonces, el plan lo cambia solo el administrador y la pantalla "Plan y consumo" ofrece "Pedir el cambio".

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
   - si los títulos ocupan **dos filas** (por ejemplo ACREDITACIONES combinado arriba y COBRO VTAS / DEP. EFVO / OTROS abajo), arma un título único por columna ("ACREDITACIONES · COBRO VTAS") y los datos empiezan debajo de la segunda fila;
   - reconoce **cómo carga el estudio** (ver 2.2.b): copiando el texto del banco o escribiendo categorías propias y sumando por día;
   - copia los formatos del encabezado: número de cuenta como lo escriben ("CC - Cta Nro 334100000123456"), nombre corto del cliente ("FICTICIA" para "FICTICIA DEMO SRL") y nombre de las hojas ("06 45-6": mes y final de la cuenta; "Enero"; "JUNIO 2025"…);
   - deduce si cada columna es entrada o salida de dinero con los saldos de cada hoja (saldo inicial + entradas − salidas = saldo final), sin depender del título;
   - **aprende** cada concepto del año pasado → columna (mayoría ≥ 75 %), para el cliente (solo si la planilla copia el texto del banco);
   - lo genérico (IVA, Ley 25.413, SIRCREB, comisiones, FCI…) lo aprende también **para el estudio**;
   - guarda el Excel como **modelo** (formato, combinaciones, fórmulas de totales y estilos). Vacía toda la zona de movimientos, incluidas notas y fórmulas sueltas de ese mes (columnas P/Q), borra los tildes "ok" de revisión y los resultados guardados de las fórmulas para que Excel recalcule al abrir.
6. **Lo inequívoco se aplica solo**: impuestos (Ley 25.413 débitos y créditos, SIRCREB, percepciones), IVA, comisiones y gastos, AFIP, FCI, sueldos, extracciones y depósitos en efectivo, cuando la planilla tiene una sola columna (o una categoría claramente dominante) para ese tipo.
   - **IVA 21 % / 10,5 %**: el banco imprime igual las dos tasas ("DEBITO FISCAL IVA BASICO"). Folio divide el IVA por el gasto anterior del mismo día: ≈ 0,105 va a la columna de IVA reducido y ≈ 0,21 a la general.
   - **Cuentas propias**: si el texto trae el CUIT del titular (y no dice "DIST"/distinto titular), es una transferencia entre sus cuentas.
7. **Preguntas**: solo lo que no pudo resolver, **agrupado por tipo**. Por ejemplo, una sola pregunta "Transferencias y acreditaciones de terceros · 33 conceptos distintos" con algunos textos de ejemplo, en vez de 33 preguntas. Si en un tipo hay un único texto, se pregunta ese texto. El combo muestra **los nombres reales de las columnas del Excel** y, si el estudio carga por categoría, la categoría: "PAGOS — Pagos a Proveedores".
   - La respuesta a una pregunta agrupada queda como **regla del cliente para ese tipo**: el mes que viene las transferencias nuevas de terceros ya van ahí sin preguntar.
   - Excepciones: "Ver movimientos" permite cambiar un movimiento suelto, o por chat: *"el cheque canje interno va a retiros"* responde solo ese texto. La regla por texto gana sobre la regla por tipo.
   - Si hay sugerencia confiable viene preseleccionada → "Confirmar todo". Las transferencias (caso difícil) **no** se preseleccionan: se muestra "¿Es COBRO VTAS — Cobros por Ventas?" para elegir en un clic.
8. **Descarga**: tarjeta con el Excel ("Cliente - Banco - Pesos - 2026.xlsx"), una hoja por cuenta y mes (también para una cuenta sin movimientos, con sus saldos), copiada del modelo, con período, cliente, cuenta, saldos y movimientos en sus columnas. Se puede descargar con pendientes: salen en rojo con una nota.
9. "Ver movimientos" muestra la tabla y permite corregir la columna de cualquier movimiento; la corrección se vuelve regla.

### 2.2.b Dos maneras de cargar la planilla

| | Texto del banco | Por categoría |
|---|---|---|
| Columna de concepto | el texto del resumen ("TRANSF RECIBIDA DE LOPEZ…") | una categoría del estudio ("Cobros por Ventas", "Gastos Bancarios", "Ley 25413", "Transf. Mismo Tit. - MACRO") |
| Filas | una por movimiento | una por **día y categoría**; si hay varios importes en la misma columna se escribe la suma como fórmula (`=200000+50000`) |
| Cómo lo detecta Folio | textos con números de CUIT, sucursal, N/D… | categorías que se repiten, en minúscula, y sumas `=a+b` en los importes |
| Destino que elige la empleada | columna | columna + categoría |

En la planilla por categoría:

- Folio guarda, por columna, las categorías que usó el estudio el año anterior (las variantes de mayúsculas se unifican) y las ofrece como destino.
- Nunca compensa entradas con salidas: una transferencia recibida y la comisión que el banco cobra por ella van a sus columnas por separado.
- Cada fila agrupada lleva una nota con los movimientos del banco que la componen, para poder rastrearla.
- Los movimientos sin confirmar quedan en filas propias, en rojo, con el texto del banco.

### 2.2.c Cortes de mes

Muchos bancos cierran el resumen a mitad de mes (por ejemplo, el 28). Folio arma **una hoja por mes calendario y cuenta**, con los movimientos según **su fecha**, no según el resumen en el que llegaron:

- Lo del 29 y 30/06 que llega en el resumen de julio va a la hoja de junio. Si los dos resúmenes están en la misma carga, junio sale completo en una sola hoja y los saldos se encadenan (saldo al 31/05 y al 30/06).
- Folio lee el período impreso ("Periodo del Extracto: 29/05/2026 al 28/06/2026") para saber qué días cubre cada resumen, aunque esos días no tengan movimientos.
- Si a un mes le faltan días, avisa en el chat y deja una nota en la celda del período de esa hoja. Los saldos de esa hoja son los de los días cubiertos. Distingue tres casos:
  - antes del primer resumen cargado: "del 01/05 al 28/05 está en el resumen anterior";
  - después del último: "faltan del 29/07 al 31/07, vienen en el próximo resumen";
  - entre dos resúmenes cargados: "faltan del 11/06 al 19/06, entre los resúmenes cargados". Si el hueco cruza de mes, cada hoja dice su tramo y el hueco completo.
- Entre dos resúmenes seguidos de la misma cuenta, Folio compara el **saldo** de cierre del primero con el de apertura del segundo, haya o no días faltantes:
  - si empalman y faltan días: "los saldos empalman, así que esos días no movieron la cuenta o se compensaron";
  - si no empalman: "el resumen del 16/06 abre en $ 100.500,00 y el anterior cerró en $ 99.000,00: diferencia $ 1.500,00", en el chat y en la nota de la hoja. Un mes no se da por "completo ✓" si sus resúmenes no empalman.
- Cupo: un resumen cuenta por los meses que cubre en al menos 15 días. El resumen del 29/05 al 28/06 cuenta como junio, no como mayo y junio.

Hoy **no** se juntan resúmenes de cargas distintas: si junio ya se descargó en otra carga, los días 29 y 30 que llegan con julio salen en una hoja de junio aparte, con el aviso (ver supuesto I).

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

Orden de búsqueda para cada concepto (clave normalizada + entra/sale). Un **destino** es la columna o, en planillas por categoría, la columna y la categoría (se guarda como `COLUMNA » Categoría`).

| Nivel | Qué guarda | Alcance |
|---|---|---|
| Respuesta en la carga | lo que se contestó en esa conversación | la carga |
| Cliente | concepto → destino (incluye transferencias por contraparte) | cliente del estudio |
| Cliente, por tipo | tipo → destino ("transferencias recibidas de terceros → COBRO VTAS — Cobros por Ventas"), de las preguntas agrupadas | cliente del estudio |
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
- **F.** Planilla por categoría: ¿agrupar por día y categoría es lo que quiere el estudio también cuando Folio genera el Excel? (así cargaron 2025 y así salía Folio v1 para lo genérico; falta confirmarlo para cobros y pagos).
- **G.** Pagos a la municipalidad: en 2025 aparecen una vez como categoría propia de tasa municipal en PAGOS; hoy Folio los pregunta junto con los pagos a terceros.
- **I.** Cortes de mes entre cargas distintas. Opciones: (1) subir en la misma carga el resumen del mes y el siguiente (ya funciona); (2) que Folio guarde solo los días sueltos del mes incompleto hasta que llegue el próximo resumen, y entonces complete la hoja (implica guardar esos movimientos más de 72 h); (3) generar una hoja "complemento" con lo que faltó. Además: ¿algún cliente prefiere cortar por período del resumen y no por mes calendario?
- **J.** Sección de criterios por cliente ("Observaciones / correcciones de criterio"): ver 11.
- **H.** Transferencias entre cuentas propias desde otro banco contra las del mismo banco ("Transf. Mismo Tit. - <banco>"): Folio sugiere la más usada y pregunta; no siempre puede saber el banco de origen desde el texto.

## 9. Límites conocidos de esta versión

- Probado con PDF y Excel **ficticios** generados por las pruebas y, en privado y sin IA paga, con un caso real de Macro (ver 10). Falta probar con resúmenes reales de otros bancos (Galicia, Santander, Nación, Provincia, BBVA…).
- Falta prueba real con la clave de OpenAI (solo se probó el motor local, sin costo).
- El Excel de salida copia formato, estilos y fórmulas de la hoja modelo con ExcelJS; hay que verificar en Excel real formatos condicionales, validaciones y otros detalles.
- No se puede todavía volver a subir un Excel corregido a mano para que Folio aprenda de él.
- Folio ignora lo que haya debajo de la fila 5.000 de cada hoja del Excel (celdas sueltas o formato hasta la última fila, como en la planilla real de Macro). Con eso, una planilla de 36 hojas se procesa en segundos; antes dejaba al servidor sin memoria.
- Las hojas de salida siguen el nombre del modelo cuando lo reconoce ("06 45-6", "06", "Julio", "JULIO 2026"); si no, "Julio 2026" (o "Julio 2026 <cuenta>" si hay varias cuentas).
- Para que Excel muestre los totales del encabezado, el archivo pide recalcular al abrir: en visores que no recalculan (vista previa del celular) esas celdas pueden verse vacías.
- Sin cobro integrado, sin recuperación de contraseña, sin auditoría.

## 10. Prueba con un caso real (privada)

Archivos del estudio (no entran al repositorio ni a OpenAI; se procesaron con el motor local): resumen Macro de junio 2026 con 3 cuentas (2 en pesos, 1 en dólares sin movimientos), planillas 2025 en pesos (24 hojas) y en dólares, y la planilla de julio que generó Folio v1 con los comentarios de la contadora en la columna Q.

Qué enseñaron los comentarios (y quedó como comportamiento):

- Cobros de terceros (TRANSF, TEF DATANET, CCERR, N/C ACREDITACION VIUMI, números de operación, ACREDITACION CHEQUE REMESAS) → COBRO VTAS, categoría "Cobros por Ventas".
- Pagos (cheques de cámara y canje, tarjeta VISA, seguros, telefonía, "DIST T", pago de servicios, operaciones de cambio gravadas por Ley 25.413) → PAGOS, "Pagos a Proveedores". "GRAV.L25413" describe la operación, no el impuesto.
- IVA del 10,5 % de intereses → IVA REDUC; nunca compensar una transferencia con su comisión; transferencia desde otra cuenta del titular → OTROS con "Transf. Mismo Tit. - …".

Resultado, contra una referencia escrita a mano desde esos comentarios (no desde el código):

| | Antes | Ahora |
|---|---|---|
| Preguntas | 63 | 6 agrupadas (87 movimientos) |
| Movimientos clasificados sin preguntar | 0 de 150 | 63 de 150 |
| Coincidencia con la referencia, aceptando las sugerencias | — | 149 de 149 (columna y categoría); 1 sin referencia (pago municipal) |
| Saldo final calculado | — | coincide con el saldo inicial de julio en la planilla de la contadora |

Sin confirmar: que el Excel agrupado se vea bien en Excel de escritorio (se revisó con ExcelJS, no con Excel), y que la contadora prefiera las filas agrupadas también para cobros y pagos.

## 11. Propuesta: criterios del cliente (sin construir)

Hoy los criterios existen, pero repartidos e invisibles: reglas por texto, reglas por tipo (de las dudas agrupadas), categorías aprendidas del Excel, separación de IVA, cuentas propias por CUIT, corte por mes calendario. Propuesta: una pestaña **Criterios** en cada cliente que los muestre juntos y en lenguaje de contador, por ejemplo:

| Criterio | Origen | Desde |
|---|---|---|
| Transferencias y acreditaciones de terceros → COBRO VTAS — Cobros por Ventas | duda agrupada, confirmada por Ana | 06/2026 |
| IVA al 10,5 % de intereses → IVA REDUC | regla general de Folio | siempre |
| Nunca compensar una transferencia con su comisión | regla general de Folio | siempre |
| Se corta por mes calendario | configuración del cliente | siempre |

- Quién lo cambia: la contadora o el dueño del estudio; la empleada propone (por chat o en "Ver movimientos") y queda pendiente de aprobación. Respeta la decisión de que la empleada no crea reglas.
- Cómo entra un criterio nuevo: escrito en una frase ("los cheques de cámara son pagos a proveedores"), y Folio lo traduce a una regla que muestra para confirmar; o leyendo los comentarios que la contadora deja en una columna del Excel corregido (como la columna Q del caso real) y proponiendo los criterios que surgen.
- Observaciones por carga (algo puntual de ese mes) van como nota en la celda del Excel y no se convierten en regla.
