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

Además: la edición de un pedido rechaza el mismo ítem dos veces (la auditoría quedaba con dos "antes" iguales).

## Verificación final (2026-11-30)

| Chequeo | Resultado |
|---|---|
| `pnpm typecheck` (10 paquetes) | Pasa |
| `pnpm lint` (9 tareas) | Pasa, 0 warnings |
| Integración oficial (`pnpm test:integracion`: Postgres descartable, migraciones desde cero, drift) | 20 suites y 278 tests pasan (antes: 17 y 244); sin diferencias contra `schema.prisma` |
| Unitarias del backend, por carpeta | Sin ninguna falla de contenido. 6 suites no cargaron por el `EBUSY` de OneDrive y pasan al repetirlas (156 tests) |
| web-staff | 768 de 768 |
| web-admin | 1096 de 1096 (58 archivos, uno repetido por `EBUSY`) |

Nota de entorno: correr todo `jest` del backend en un solo proceso y en serie (`--runInBand`) cierra Node de golpe en esta máquina (código `0xC0000409`). No es un test: se evita corriendo por carpetas.

## Antes de desplegar: la migración (operativo)

La migración cierra las sesiones duplicadas **vacías** y **se detiene** si queda una mesa con dos sesiones activas con pedidos o pagos: no decide sola con plata de por medio. Qué conserva: si alguna tiene datos, esas; si todas están vacías, la que tiene más gente unida y, a igualdad, la más antigua.

1. **Antes del tag**, correr en staging y en producción:
   ```sql
   SELECT mesa_id, COUNT(*) FROM sesion_mesa WHERE estado = 'activa' GROUP BY mesa_id HAVING COUNT(*) > 1;
   ```
2. Si no devuelve filas, no hay nada más que hacer.
3. Si devuelve filas con pedidos o pagos, resolverlas a mano antes (juntar los pedidos o cerrar una).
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
| **B-18** | web-cliente no muestra `cantidadEditada` en ningún lado, ni al recargar. Arreglarlo es una decisión de pantalla ("Mis pedidos" con cantidad vigente y pedidos anulados) |
| **B-20** | Un turno de caja abierto en un restaurante dado de baja no lo puede cerrar nadie. Decisión de producto: cerrar el turno al dar de baja, o permitir el cierre |
| **B-21** | El historial de caja muestra el nombre actual de la caja y del mozo. Hay que guardar el nombre en el turno (cambio de esquema) |
| **B-22** | Choca con `fix/arreglos-chicos` de Coty (`caja/cierre.service.ts`). Después de que se mergee |
| **B-24** | El token de mesa no identifica a *qué* comensal es cada persona; validar el campo no lo arregla. No mueve plata |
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
