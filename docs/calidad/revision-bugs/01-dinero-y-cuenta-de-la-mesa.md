# Revisión de bugs — Tanda 1: dinero y cuenta de la mesa

Rama: `fix/revision-bugs`. Fecha: 2026-11-29.
Estado: **detección por lectura de código terminada; sin correcciones aplicadas; ningún hallazgo reproducido todavía corriendo la app.**

Alcance: `payments/`, `comensales/` (división de cuenta), `caja/`, `sessions/`, `orders/`, `pedidos/` y lo que usan de `common/`. Tres revisores leyeron el código por área. Después, yo volví a leer el código de los hallazgos más graves.

Cómo leer la columna **Verificación**:
- **Verificado:** el revisor lo reportó y yo lo confirmé leyendo el código (y, donde aplica, con una cuenta en node).
- **Reportado:** lo reportó el revisor y yo todavía no lo re-leí.
- **Probable:** depende de una carrera entre dos operaciones; no se puede asegurar sin reproducirla.

Ninguno está reproducido corriendo la aplicación. Eso queda para el paso siguiente.

## Resumen

| ID | Hallazgo | Gravedad | Verificación |
|---|---|---|---|
| B-07 | Dos escaneos simultáneos de una mesa libre crean dos sesiones activas | Alta | Verificado |
| B-08 | `POST /pedidos` deja quitar un ingrediente con cantidad enorme y el precio queda negativo | Alta | Verificado |
| B-09 | Totales sumados con `number`: con precios con centavos, una mesa pagada completa puede no cerrarse | Media-alta | Verificado |
| B-10 | Se puede crear un pago de Mercado Pago sobre una mesa ya cerrada | Media | Verificado |
| B-11 | El token OAuth de Mercado Pago nunca se renueva | Media | Verificado |
| B-12 | El detalle de la mesa del salón ignora las cantidades que el mozo editó | Media | Verificado |
| B-13 | `POST /orders` acepta platos marcados como no disponibles | Media | Verificado |
| B-14 | `POST /orders` no valida las modificaciones de ingredientes | Media | Verificado |
| B-15 | Carreras entre pedido, edición y cobro de la mesa | Media-baja | Probable |
| B-16 | `POST /payments/confirmar-efectivo` sigue publicado con reglas distintas al cobro del salón | Media-baja | Reportado |
| B-17 | Un segundo "Pagar con Mercado Pago" cancela el checkout anterior aunque el cliente lo termine | Media | Reportado |
| B-18 | El comensal no se entera en vivo de que le editaron o anularon un pedido | Baja-media | Reportado |
| B-19 | Validaciones de entrada que faltan (varios 500 en vez de 400) | Baja | Reportado |
| B-20 | Un turno de caja abierto en un restaurante dado de baja no lo puede cerrar nadie | Media (diseño) | Reportado |
| B-21 a B-24 | Menores (ver al final) | Baja | Reportado |

El módulo `caja/` salió limpio en lo importante: cuentas, concurrencia, estados y permisos. Los hallazgos B-20 a B-22 son de diseño, no de cálculo.

## Hallazgos principales

### B-07 · Dos sesiones activas en la misma mesa

- **Dónde:** `apps/backend/src/sessions/sessions.service.ts:176-178` (busca la sesión activa) y `:217-232` (la crea, sin lock). Lo mismo en `openStaff`.
- **Qué pasa:** `open` hace `findFirst` y después `create`. La tabla `sesion_mesa` no tiene un índice único que impida dos sesiones `activa` para la misma mesa; el único índice único de sesiones es el de `sesion_mesa_cliente`.
- **Escenario:** dos personas de la misma mesa escanean el QR casi a la vez (algo común en un grupo), o un comensal y el mozo con `open-staff`. Se crean dos sesiones, cada una con sus pedidos.
- **Impacto:** `getSessionActiva` y `cerrarMesaAdmin` devuelven cualquiera de las dos. Al cobrar o cerrar una, la mesa queda "libre" y la otra sigue activa con pedidos sin cobrar.
- **Arreglo propuesto:** índice único parcial sobre `sesion_mesa(mesa_id) WHERE estado = 'activa'` y, en `open`, capturar el error de unicidad (P2002) para unirse a la sesión que ganó.

### B-08 · Precio negativo con `POST /pedidos`

- **Dónde:** `apps/backend/src/pedidos/pedidos.service.ts:105-109` y `dto/create-pedido.dto.ts:22-24`.
- **Qué pasa:** al `QUITAR` un ingrediente, el servidor **resta** `precioExtra × cantidad`. La cantidad del modificador solo exige `@Min(0.001)`, sin máximo.
- **Escenario:** un comensal con su token de mesa llama a mano a `POST /pedidos` con `{accion: 'QUITAR', cantidad: 1000}` sobre un ingrediente removible con `precioExtra` > 0. El `precioUnitario` del plato queda negativo.
- **Impacto:** `calcularTotalSesion` suma ese negativo sin piso, así que el total de **toda la mesa** baja. Con saldo ≤ 0, el cobro responde "ya está completamente pagada" y la mesa no se puede cobrar.
- **Matices:** web-cliente no usa este endpoint (usa `POST /orders`), así que solo se dispara con una llamada armada a mano. Un test existente fija ese comportamiento como "el actual" (`pedidos.service.spec.ts:241`), y `POST /orders` y `crearStaff` no restan al quitar. Es una herencia, no una decisión clara.
- **Arreglo propuesto:** que quitar no modifique el precio (como en los otros dos caminos), poner tope a la cantidad, y decidir si se retira `POST /pedidos` para el comensal.

### B-09 · Totales con `number`: una mesa pagada puede no cerrarse

- **Dónde:** `comensales/division.service.ts:157-161`; `payments/payments.service.ts:314-315`, `:427-429` y `:574-575`; `sessions/sessions.service.ts` (`registrarCobro`).
- **Qué pasa:** el total y el saldo se calculan con `number` sin redondear, y se comparan contra pagos guardados como `Decimal(10,2)`. Los precios admiten centavos (`maxDecimalPlaces: 2`).
- **Escenario:** un plato de 2500,15 × 3 da `7500.450000000001` (lo comprobé en node). El pago se guarda como 7500,45, y al comparar `7500.45 >= 7500.450000000001` da `false`: la sesión queda abierta con un saldo de ~1e-12.
- **Impacto:** la mesa pagada completa no se cierra, aparece un saldo fantasma y se pueden crear pagos de $0,00 o enviarle a Mercado Pago un `unit_price` ínfimo.
- **Depende de:** que el local use precios con centavos. Si todos son enteros, no se dispara.
- **Arreglo propuesto:** calcular total, saldo y cobrado en centavos enteros o con `Prisma.Decimal`, y redondear antes de comparar.

### B-10 · Pago de Mercado Pago sobre una mesa cerrada

- **Dónde:** `payments/payments.service.ts:332-347` (`crearPreferenciaMercadoPago`).
- **Qué pasa:** solo comprueba que la sesión exista. `solicitarEfectivo` sí exige que no esté cerrada (`:210`), y `saldoPendienteSesion` tampoco la mira.
- **Escenario:** el mozo cierra la mesa a mano sin cobrar todo. El token de mesa del comensal dura 12 horas, así que puede tocar "Pagar con Mercado Pago", pagar, y el webhook lo aprueba como "aprobado sobre sesión cerrada".
- **Impacto:** se le cobra al cliente por una mesa cerrada y la plata hay que devolverla a mano.
- **Arreglo propuesto:** dentro de la transacción, exigir `estado === 'activa'` y responder 409.

### B-11 · El token de Mercado Pago nunca se renueva

- **Dónde:** `payments/mercado-pago-oauth.service.ts:60-67` y `:73-82`.
- **Qué pasa:** se guardan `mpRefreshToken` y `mpTokenExpiresAt`, pero `getAccessTokenDecrypted` no los usa. No hay renovación en ningún lado del backend.
- **Impacto:** cuando venza el `access_token`, crear un pago falla con un 500 y el webhook responde con error de token inválido, así que Mercado Pago reintenta varios días y los pagos ya hechos no se aprueban en MenYU. Nadie recibe un aviso.
- **Depende de:** cuánto dure el token (lo define Mercado Pago con `expires_in`); hoy no se ve porque las conexiones son recientes.
- **Arreglo propuesto:** renovar con `grant_type=refresh_token` cuando falte poco para el vencimiento, o al menos avisar en el panel.

### B-12 · El detalle de mesa ignora `cantidadEditada`

- **Dónde:** `sessions/sessions.service.ts:310-312` (el `select` no trae `cantidadEditada`), `:338-341` y `:355-358`.
- **Qué pasa:** `GET /sessions/mesa/:mesaId/activa` suma y muestra la cantidad original. Los demás listados y `calcularTotalSesion` usan `cantidadEditada ?? cantidad`.
- **Impacto:** si el mozo anula o reduce un plato, el detalle de web-staff y web-admin sigue mostrando el total viejo, más alto que el que cobra el sistema. Puede llevar a cobrar de más en efectivo.
- **Arreglo propuesto:** traer `cantidadEditada` y usar la misma fórmula (o `calcularTotalSesion`).

### B-13 · `POST /orders` acepta platos no disponibles

- **Dónde:** `orders/orders.service.ts:32-35` y, según el revisor, `pedidos/pedidos.service.ts:74-76` y `:197-199`.
- **Qué pasa:** filtra solo por `restauranteId`. La carta pública sí filtra por `disponible: true`.
- **Escenario:** un carrito viejo, o una llamada a mano con un `itemMenuId` que el local dio de baja.
- **Impacto:** la cocina recibe y se cobra un plato que ya no se ofrece.
- **Arreglo propuesto:** sumar `disponible: true` al `where` (y la regla de `enAlgunaSeccionDeLaCarta` si corresponde).

### B-14 · `POST /orders` no valida las modificaciones

- **Dónde:** `orders/orders.service.ts:55-75` y `orders/dto/create-order.dto.ts:11-13`.
- **Qué pasa:** solo suma el precio de un `agregar` si el ingrediente es del plato. Si no lo es, igual guarda la modificación sin cobrarla. Tampoco mira `esAgregable` ni `esRemovible` ni el rango de la cantidad. `pedidos.service` sí hace todas esas validaciones.
- **Escenarios:** agregarle a un plato barato un extra de otro plato (queda sin cargo y la cocina lo ve); agregar un ingrediente no agregable; con un id inexistente, la clave foránea falla y responde 500.
- **Arreglo propuesto:** copiar las validaciones de `confirmar` (pertenencia, `esAgregable`, `esRemovible`, rango) y responder 400.

## Hallazgos de severidad media-baja (resumidos)

- **B-15 · Carreras.** (a) Un pedido puede entrar justo mientras se cobra la mesa y quedar en una sesión cerrada sin cobrar (`orders.service.ts:26-29` y `:43-98`: el chequeo de sesión activa va fuera de la transacción). (b) Un mozo puede editar un pedido mientras otro cobra la mesa (`pedidos.service.ts:402-490`). (c) `actualizarEstado` no condiciona el `update` al estado anterior: una anulación puede quedar pisada por un cambio a `en_preparacion` (`:306-342`). Son ventanas de milisegundos: no se pueden asegurar sin reproducirlas.
- **B-16 · `POST /payments/confirmar-efectivo`.** Ningún frontend lo usa, pero sigue publicado (`payments.service.ts:267-327`). Aprueba el monto guardado al pedir el efectivo, no el saldo actual; no emite el evento de sesión cobrada; y cancela sin preguntar un pago de Mercado Pago en pleno checkout. Propuesta: borrarlo o que delegue en `registrarCobro`.
- **B-17 · Segundo pago de Mercado Pago.** Cada intento cancela los pendientes anteriores (`payments.service.ts:351-357`). Si el cliente termina de pagar el primero, el webhook lo marca "aprobado sobre cancelado" y no cierra la mesa: el cliente tiene que pagar otra vez. Es una decisión de diseño con efecto en la plata.
- **B-18 · Tiempo real hacia el comensal.** Al editar o anular un pedido, no se emite nada a la sala de la sesión (`gateway/menyu.gateway.ts:145-147`, `pedidos.service.ts:464-495`). El comensal ve cantidades y totales viejos hasta recargar.
- **B-19 · Validaciones de entrada.** Varios casos dan 500 en lugar de 400: cantidades decimales o enormes y `items: []` en pedidos; modificaciones repetidas; `sesionId` ausente en `solicitar-efectivo` y `crear-preferencia`; y montos en notación exponencial (por ejemplo `1e-7`) en `caja/` y en la propina de `registrarCobro`, porque `class-validator` lanza un `TypeError` con `maxDecimalPlaces`.
- **B-20 · Caja y restaurante dado de baja.** Si ROOT da de baja un restaurante con un turno abierto, nadie puede cerrarlo (`AccesoService` ignora las membresías de un restaurante dado de baja) y Mercado Pago sigue cobrando en esa caja (`caja-del-cobro.ts:46-53`). Al reactivar, el cierre junta todo en un solo turno.

## Menores

| ID | Qué | Dónde |
|---|---|---|
| B-21 | El historial de caja muestra el nombre actual de la caja y del mozo, no el que tenían en el turno | `caja/historial.service.ts:143`, `resumen.service.ts:52` |
| B-22 | Un efectivo pedido antes del cierre del turno se confirma en el turno siguiente y cruza los dos arqueos | `caja/cierre.service.ts:99`, `payments.service.ts:300` |
| B-23 | `GET /payments/sesiones` calcula el total con otra fórmula (cuenta pedidos cancelados, ignora `cantidadEditada`). web-admin define el método pero no lo llama | `payments.service.ts:104-137` |
| B-24 | `DELETE /sesiones/:id/comensales/:comensalId` toma el `solicitante` del body, sin ligarlo al token; cualquiera de la mesa puede borrar a un comensal ajeno. No toca plata | `comensales.controller.ts:116-119` |
| B-25 | `GET /pedidos` sin `estado` trae todos los pedidos históricos del restaurante (rendimiento, no fuga) | `pedidos.service.ts:274-277` |

## Dudas de diseño (no son bugs confirmados)

- **El GERENTE puede conectar Mercado Pago.** La ruta de OAuth admite OWNER y GERENTE (`mercado-pago-oauth.controller.ts:17`). Un GERENTE podría reemplazar la cuenta del dueño por la suya y desviar los cobros. Conviene decidir si debe ser solo del OWNER.
- **El callback de OAuth no maneja el rechazo.** Si el usuario rechaza en Mercado Pago, la vuelta trae `?error=` sin `code`, y el navegador recibe un 400 en JSON en vez de volver al panel.
- **Bloqueo del PIN por restaurante.** 10 PIN falsos bloquean 15 minutos el ingreso por PIN de todo el local (el QR sigue andando). Está documentado en `limite-intentos.ts`.
- **Sin idempotencia en `POST /orders`.** El doble clic lo frena la pantalla, pero un reintento por error de red puede duplicar el pedido.
- **Dos endpoints para crear pedidos** (`POST /pedidos` y `POST /orders`) con reglas distintas de precio y validación. Habría que decidir si se retira el primero.
- **El webhook no compara el monto** con lo que informa Mercado Pago. Hoy la preferencia la arma el servidor, así que el riesgo es bajo.
- **Montos que quedan viejos:** un efectivo pendiente reutilizado, o un pago de Mercado Pago creado antes de cancelar un pedido, cobran el monto de ese momento; si el pedido se cancela después, el cliente paga de más y no queda marca para devolverlo.

## Qué se revisó y salió bien

- **`caja/`:** el arqueo usa `Prisma.Decimal` y cuenta solo pagos aprobados; la apertura y el cierre son serializables, con índices únicos parciales (un turno abierto por restaurante, una caja abierta por turno); no hay forma de reabrir o editar un cierre; cada ruta exige el rol que dice la matriz y resuelve el restaurante desde el turno antes de leer (sin IDOR).
- **Pagos:** el webhook es idempotente (vuelve a leer dentro de la transacción), filtra antes de producir efectos y no deja que un estado final cambie; el socket sale después del commit; los logs del webhook se sanean; las respuestas no incluyen columnas `mp_*`; el `state` de OAuth va firmado con audiencia y 10 minutos de vida.
- **Sesiones y pedidos:** el guard exige sesión, mesa y restaurante del token; no hay IDOR en estado, edición y auditoría de pedidos; la máquina de estados no deja volver atrás; la auditoría guarda siempre al editor real (nunca el del body); los eventos de socket salen después del commit.
- **División de cuenta:** el reparto por consumo se hace en centavos con el resto al primero y suma exacto.

## Qué falta de esta tanda

- **Reproducir los hallazgos principales corriendo la app**, en un entorno descartable (segundo Postgres, backend temporal, Supabase y Storage falsos): B-07, B-08, B-09, B-10, B-12, B-13 y B-14 se pueden reproducir por API; el resto de la tanda queda como "probable" hasta que se pruebe en navegador.
- **No se revisaron** las pantallas de caja de web-admin y web-staff, ni el modo en que web-cliente arma el pedido y el pago (eso es de la tanda 6).

## Sugerencia para CLAUDE.md

El módulo `caja/` (issues #355 a #360) no figura en la estructura de carpetas. Qué hace: cajas físicas (se desactivan, no se borran); turnos con un solo turno abierto por restaurante y 1 o 2 cajas, cada una con su fondo inicial; mesas asignadas a cada mozo por turno; movimientos de ingreso y egreso de efectivo (inmutables); cierre con arqueo por método de pago (efectivo, débito, crédito y transferencia; Mercado Pago no entra); resumen por método y por mozo; y un historial paginado. Cada cobro llama a `cajaDelCobro` dentro de su transacción. `comandas/` tampoco figura.
