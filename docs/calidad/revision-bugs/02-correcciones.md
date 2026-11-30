# Revisión de bugs — Correcciones aplicadas (tandas 0 y 1)

Rama: `fix/revision-bugs`, 2026-11-29. **Cambios sin commitear.** Antes de empezar se trajo `main` (avance directo hasta `368da1d`, 17 commits de Coty, sin commit de merge).

Regla de trabajo: cada arreglo lleva un test que **falla antes y pasa después**. Donde se pudo, el test es un e2e por HTTP contra Postgres real.

## Qué se corrigió

| ID | Qué se arregló | Cómo | Prueba (antes → después) |
|---|---|---|---|
| **B-07** | Dos sesiones activas en la misma mesa | Migración `20261129130000_sesion_mesa_una_activa_por_mesa` con un índice único parcial; `open` y `openStaff` capturan el P2002 y entran a la sesión ganadora (en modo seguro, con las reglas de un segundo cliente) | e2e `sessions.e2e-spec.ts`: dos escaneos simultáneos creaban dos sesiones → ahora una. La migración se probó con duplicados reales |
| **B-08** | `POST /pedidos` restaba el extra al quitar, sin tope: precio negativo | Quitar no cambia el precio; cantidades enteras con tope | e2e `pedidos-del-comensal.e2e-spec.ts` y unitarios |
| **B-09** | Cuentas con `number`: mesa de 2500,15 × 3 pagada completa no se cerraba | `common/montos.ts`: todo en centavos enteros (`totalDeItems`, `sumarMontos`, `restarMontos`) | e2e `cobro-con-centavos.e2e-spec.ts`: la mesa quedaba `activa` y el detalle mostraba `7500.450000000001` → cierra y muestra `7500.45` |
| **B-12** | El detalle de mesa ignoraba `cantidadEditada` | Total y cantidades vigentes; el detalle expone `cantidadEditada`; web-staff y web-admin dibujan la cantidad vigente | `sessions.consultas.spec.ts` |
| **B-13** | Se podían pedir platos dados de baja | `disponible: true` en `POST /orders`, `POST /pedidos` y el pedido del salón; el 404 nombra el plato | e2e y unitarios |
| **B-14** | `POST /orders` guardaba sin cobrar los ingredientes de otro plato, y daba 500 con un id inexistente | `common/modificaciones-de-pedido.ts`: el ingrediente tiene que ser del plato; quitar solo si es removible y de a una unidad; agregar solo si es agregable, entero y hasta `cantidadMax`; sin repetir. Los 400 dicen de qué plato son | e2e `pedidos-del-comensal.e2e-spec.ts`: 16 de sus 20 tests fallaban antes de los arreglos (cubre B-08, B-13, B-14, B-15 y B-19) |
| **B-15** | Pedido que entra mientras se cobra la mesa; edición durante el cobro; cambio de estado simultáneo | El pedido y la edición "escriben" la sesión (solo si sigue activa) dentro de su transacción, así chocan con el cierre y el cobro reintenta; `actualizarEstado` cambia solo si el estado no se movió (409 si no) | e2e: la mesa se cerraba con 1000 cobrados y 2000 pedidos, **3 de 3 veces** → ahora todo lo pedido queda cobrado |
| **B-19** | Cantidades absurdas, pedidos vacíos, notas enormes, ingredientes repetidos y montos en notación exponencial (`1e-7`) daban 500 | Topes en `common/limites-de-pedido.ts` (99 por línea, 100 líneas, 30 modificaciones, nota de 500) y decorador `@EsMontoEnPesos` en 7 DTOs | `es-monto-en-pesos.spec.ts` y e2e |
| **B-25** | `GET /pedidos` sin `estado` traía todo el historial | `estado` obligatorio y validado | unitarios |
| **B-18** | "Mis pedidos" mostraba la cantidad original del pedido aunque el mozo la hubiera bajado o cancelado el plato (también al recargar) | Diseño pedido por el equipo el 2026-11-30. Un plato **modificado** muestra la cantidad vieja tachada y en gris, la nueva en negrita y un distintivo "Modificado" en ámbar (`3×` tachado, **1×** Milanesa). Uno **cancelado** muestra toda la línea tachada y en gris, con la cantidad que se había pedido, y el distintivo "Cancelado", que es el mismo componente de los estados del pedido (se extrajo a `DistintivoDelPedido`). Un pedido que el mozo no tocó se ve igual que antes. El cambio llega en vivo: el backend avisa a la mesa y el lector de pantalla dice qué cambió ("antes 3, ahora 1× Milanesa") y anuncia "Tu pedido se modificó: revisá las cantidades" | web-cliente: tests de los helpers, del chip, del hook y de la pantalla (con axe); el contraste del ámbar (8,2:1) está en `theme.spec.ts`. Visto en Chrome con ancho de celular. Backend: tests del servicio y del gateway |
| **B-20** | Un turno de caja abierto en un restaurante dado de baja no lo podía cerrar nadie | ROOT no puede dar de baja un restaurante, ni una marca con una sucursal, que tenga un turno de caja abierto (409 con un mensaje que lo explica y, en la marca, nombra la sucursal). La consola ya muestra el texto del servidor en el diálogo, así que no cambió la pantalla | 9 unitarios y 4 e2e que prueban las consultas contra Postgres (no la baja por HTTP: pediría una cuenta ROOT real, que un trigger impide borrar) |

Nota de diseño de B-18: en un pedido cancelado entero, cada plato lleva su distintivo "Cancelado" además del del pedido (se siguió el diseño al pie de la letra). Si molesta la repetición, se puede dejar solo el del pedido.

Además:
- La edición de un pedido rechaza el mismo ítem dos veces (la auditoría quedaba con dos "antes" iguales).
- **Fuga cerrada al arreglar B-18:** cuando una edición dejaba el pedido listo, `order:updated` le llevaba a la sala de la mesa la edición completa, con la justificación del mozo y su nombre. Ahora al comensal le llega el pedido sin las ediciones; el personal las sigue recibiendo por `order:edited`.

## Verificación final (2026-11-30)

| Chequeo | Resultado |
|---|---|
| `pnpm typecheck` (10 paquetes) | Pasa |
| `pnpm lint` (9 tareas) | Pasa, 0 warnings |
| Integración oficial (`pnpm test:integracion`: Postgres descartable, migraciones desde cero, drift) | 20 suites y 278 tests pasan (antes: 17 y 244); sin diferencias contra `schema.prisma` |
| Unitarias del backend, por carpeta | Sin ninguna falla de contenido. 6 suites no cargaron por el `EBUSY` de OneDrive y pasan al repetirlas (156 tests) |
| web-staff | 768 de 768 |
| web-admin | 1096 de 1096 (58 archivos, uno repetido por `EBUSY`) |

**Segunda tanda de cambios (B-18 y B-20), verificada el 2026-11-30:** typecheck (10 paquetes) y lint (9 tareas) pasan; la integración oficial pasa con 21 suites y 282 tests, sin diferencias de esquema; `root`, `pedidos` y `gateway` pasan en el backend; web-cliente completo, 70 archivos y 1339 tests (incluye axe sobre la tarjeta de un pedido editado).

Nota de entorno: correr todo `jest` del backend en un solo proceso y en serie (`--runInBand`) cierra Node de golpe en esta máquina (código `0xC0000409`). No es un test: se evita corriendo por carpetas.

## Antes de desplegar: la migración (operativo)

La migración cierra las sesiones duplicadas **vacías** y **se detiene** si queda una mesa con dos sesiones activas con pedidos o pagos: no decide sola con plata de por medio. Qué conserva: si alguna tiene datos, esas; si todas están vacías, la que tiene más gente unida y, a igualdad, la más antigua.

1. **Antes del tag**, correr en staging y en producción:
   ```sql
   SELECT mesa_id, COUNT(*) FROM sesion_mesa WHERE estado = 'activa' GROUP BY mesa_id HAVING COUNT(*) > 1;
   ```
2. **Hecho el 2026-11-30: no devolvió filas.** No hay nada más que hacer.
3. (Solo si en otro ambiente devolviera filas con pedidos o pagos) resolverlas a mano antes: juntar los pedidos o cerrar una.
4. Si la migración llegara a frenar en un deploy, queda registrada como fallida y los deploys siguientes dan `P3009`. Se destraba con `prisma migrate resolve --rolled-back 20261129130000_sesion_mesa_una_activa_por_mesa` después de resolver los duplicados. Al frenar, el cierre de duplicados vacíos se revierte y no queda nada a medias (probado ejecutando el SQL en una sola transacción con `psql -1`; conviene confirmarlo con el `migrate deploy` real en staging).

## Para Coty y Lautaro (Mercado Pago y pagos)

Esto **no** se tocó, a pedido:

- **Webhook de Mercado Pago, `payments.service.ts` (~línea 575):** la comparación de cobertura sigue sumando con `number`. El cambio es de una línea y el helper ya está importado: `const totalCubierto = sumarMontos(pagosAprobados.map((p) => p.monto))`.
- **B-10:** `crearPreferenciaMercadoPago` no mira si la sesión sigue activa (el token de mesa dura 12 horas).
- **B-11:** el token OAuth no se renueva. Ya está en `feat/mp-renovar-token`.
- **B-17:** un segundo "Pagar con Mercado Pago" cancela el checkout anterior aunque el cliente lo termine.
- **"Solo el OWNER conecta Mercado Pago":** ya está en `feat/mp-pantalla-conexion`.
- **B-16 y B-23 (en `payments.service.ts`, pero no son de Mercado Pago):** `POST /payments/confirmar-efectivo` sigue publicado con reglas distintas a las del cobro del salón y ningún front lo usa; `GET /payments/sesiones` calcula el total con otra fórmula y tampoco se usa. Conviene borrarlos o que deleguen en `registrarCobro`.

## Dejado sin corregir

| ID | Motivo |
|---|---|
| **B-21** | **Decidido dejarlo (2026-11-30).** El historial de caja muestra el nombre actual de la caja y del mozo, no el que tenían en el turno. Los montos no cambian. Arreglarlo exige guardar el nombre en el turno (cambio de esquema); se retoma si hace falta auditar con nombres exactos |
| **B-22** | Choca con `fix/arreglos-chicos` de Coty (`caja/cierre.service.ts`). Después de que se mergee |
| **B-24** | **Decidido dejarlo (2026-11-30).** El token de mesa no identifica a *qué* comensal es cada persona, así que la regla "solo quien creó a un comensal lo borra" depende de lo que mande la pantalla. Validar el campo no lo arregla y no mueve plata: el cobro es por el saldo de toda la mesa |
| **B-01** | Actualizar dependencias choca con el lockfile de `feat/logs-estructurados`. Después de que se mergee |
| **B-03, B-04, B-06** | Deuda de bajo impacto (lint del backend, `prisma generate` automático, conexiones abiertas en los tests) |
| **B-05** | Es de entorno, no de código: sacar `node_modules` de la sincronización de OneDrive |

## Riesgos que quedan (de la revisión independiente)

- Un cobro **parcial** (que no cierra la mesa) que se aprueba justo durante una edición no choca con ella: la edición corre en READ COMMITTED y solo se protege del cobro que cierra la mesa. El cobro del salón siempre cobra el saldo completo; solo aplicaría si existe un camino de aprobación parcial (por ejemplo, pagos parciales de Mercado Pago, que no revisé).
- Los errores de validación de `class-validator` llegan como una lista, y web-cliente los muestra como "Error 400". Pasa con una cantidad mayor a 99, algo que la pantalla no frena. Es poco realista, pero el mensaje no explica nada.
- En modo seguro, el que pierde la carrera de apertura recibe 403 después de que ya se creó su cliente "Invitado". Es inocuo (queda una fila suelta).

## Archivos

Código: `sessions.service.ts`, `division.service.ts`, `orders.service.ts`, `pedidos.service.ts`, `payments.service.ts` (solo el saldo y la comprobación del efectivo), 7 DTOs, `schema.prisma` (un comentario) y la migración. Nuevos: `common/{montos,modificaciones-de-pedido,limites-de-pedido,es-monto-en-pesos}.ts`. Front: el tipo y la línea de cantidad en `MesasPage.tsx` (web-staff) y `GerenceMesasPage.tsx` (web-admin).

Tests nuevos: `montos.spec.ts`, `es-monto-en-pesos.spec.ts`, `cobro-con-centavos.e2e-spec.ts`, `pedidos-del-comensal.e2e-spec.ts` y ampliaciones de `sessions.e2e-spec.ts`, `sessions.service.spec.ts`, `sessions.consultas.spec.ts`, `orders.service.spec.ts`, `pedidos.service.spec.ts` y `pedidos.flujo.spec.ts`. Se adaptó `caja/cierre.e2e-spec.ts`, que armaba dos sesiones activas en la misma mesa (algo que el índice ahora prohíbe).

**Segunda tanda de cambios (B-18 y B-20, 2026-11-30):**
- B-20, backend: `root/restaurantes/root-restaurantes.service.ts`, `root/marcas/root-marcas.service.ts` y el nuevo `root/comun/turno-abierto.ts` (los mensajes). Tests: ampliaciones de los dos specs y el nuevo `root/baja-con-turno-abierto.e2e-spec.ts`.
- B-18, backend: `gateway/menyu.gateway.ts` (`emitOrderUpdatedToSesion`) y `pedidos/pedidos.service.ts` (`editarPedido`). Tests: ampliaciones de `menyu.gateway.spec.ts`, `pedidos.service.spec.ts` y `pedidos.flujo.spec.ts`.
- B-18, web-cliente: `components/DistintivoDelPedido.tsx` (el chip de "Mis pedidos", extraído del `span` que ya usaban los estados), `theme.ts` (los colores ámbar), `utils/estadoDelPedido.ts` (los helpers), `hooks/usePedidosCliente.ts` (el tipo y el anuncio) y `pages/pedidos/MisPedidosPage.tsx` (cada línea del pedido editado). Tests: el nuevo `DistintivoDelPedido.spec.tsx` y ampliaciones de `theme.spec.ts` y de los specs de los tres archivos anteriores.
