# Revisión de bugs — Correcciones de la tanda 2 (tiempo real)

Rama: `fix/revision-bugs` (sobre `main` en `8aee483`), 2026-11-30. **Cambios sin commitear.** Los hallazgos están en [03-tiempo-real.md](03-tiempo-real.md).

Regla de trabajo: cada arreglo lleva un test que **falla antes y pasa después**.

Decisiones del equipo (2026-11-30): aviso chico "Sin conexión" en cocina y salón (B-26); reutilizar la tarjeta de gracias para la mesa que se cerró sin aviso (B-28); un segundo llamado igual no crea ni avisa, y el motivo sale de una lista cerrada (B-31).

## Qué se corrigió

| ID | Qué cambia para quien usa la app | Cómo |
|---|---|---|
| **B-26** | Si se corta la conexión, cocina y salón muestran "Sin conexión: puede haber novedades que todavía no se ven. Reconectando…". Al volver, cada pantalla pide sus datos de nuevo, y en cocina lo que entró sin verse **suena y se imprime** | `web-staff`: `utils/conexion.ts`, `AvisoSinConexion`, `services/socket.ts` y las pantallas de cocina y mozo. `web-admin` (sin aviso): mesas y pedidos del gerente |
| **B-27** | El plano del salón libera la mesa cobrada y muestra la que abre un comensal. El sondeo de 30 s también vuelve a pedir las mesas. Si dos lecturas se cruzan, queda la más nueva | Evento nuevo `sesion:abierta`; mozo y gerente escuchan `sesion:cobrada` |
| **B-28** | El comensal cuya mesa se cerró con el celular desconectado (o con el token vencido) ve la tarjeta "Su sesión ha sido cerrada" | Ruta nueva `GET /sesiones/:sesionId/estado` (token de mesa). Se consulta al conectar y ante un 401 o 403. Sin respuesta, no se muestra nada. Se borró un cartel que nunca se activaba |
| **B-29** | Anular un pedido en dos ediciones lo deja anulado, no "listo" y vacío | `pedidos.service.ts` mira las cantidades que quedan |
| **B-30** | La pantalla de pedidos del gerente se actualiza con las ediciones | Escucha `order:edited`. `aplicarPedidoEditado` pasó de web-staff a `@menyu/ui/pedidos` para no duplicarla (la del mozo la había resuelto el PR #518) |
| **B-31** | Tocar varias veces "llamar al mozo" deja un solo llamado | Se bloquea la fila de la sesión mientras se mira si hay uno pendiente. Motivo: solo `general` (el de la cuenta lo crea el pedido de efectivo) |
| **B-32** | Un llamado atendido, o de una mesa cerrada o cobrada, desaparece del panel de los demás mozos | Evento nuevo `waiter:attended` |
| **B-33** | "Mis pedidos" muestra los pedidos que suma otra persona de la mesa o carga el mozo, y se recarga al reconectar | `order:new` va también a la sala de la mesa |
| **B-34** | (Sin efecto visible) Un cliente sin token queda en una sola sala de carta y no puede llenar el log | `menyu.gateway.ts` |
| **B-35** | Cuando el dueño cambia la carta, el comensal no ve el spinner: la carta se reemplaza al llegar la nueva y se queda donde estaba. Si falla, sigue la anterior. Crear, borrar, imágenes e ingredientes también avisan | `actualizarMenu` en el store de la carta; `items.service.ts` |

## Revisión independiente

El subagente `revisor` aprobó con observaciones. Qué se hizo con cada una:

| Observación | Resultado |
|---|---|
| Un e2e del gateway no esperaba `order:new` en la mesa | Corregido (además prueba que los avisos del salón no le llegan) |
| El bloqueo serializable de los llamados chocaba entre mesas distintas | **Confirmado** con un e2e nuevo (3 de 6 mesas recibían 409) y corregido bloqueando solo la sesión |
| En los planos de mesas, una respuesta vieja podía pisar a una nueva | Corregido en mozo y gerente |
| Dos casos de borde al actualizar la carta (un pedido viejo que llega tarde; el aviso de un restaurante mientras se mira otro) | Corregidos |

## Verificación (2026-11-30)

| Chequeo | Resultado |
|---|---|
| `pnpm typecheck` | Pasa (10 paquetes) |
| `pnpm lint` | Pasa, 0 warnings (9 tareas) |
| `pnpm test:integracion` (Postgres descartable, migraciones desde cero, drift) | 22 suites y 285 tests; sin diferencias de esquema |
| Unitarias del backend, por carpeta | Pasan; los módulos tocados se repitieron al final |
| web-staff / web-admin / web-cliente / `packages/ui` | 819 / 1105 / 1380 / 163 tests |
| `pnpm build` de backend, web-staff, web-admin y web-cliente | Pasa |

Algunas corridas fallaron por el `EBUSY` de OneDrive (o por un módulo leído a medias) y pasaron al repetirlas.

**No se probó en un navegador.** Falta, en staging:
1. Cocina: cortar el wifi, mandar un pedido a preparación desde otro dispositivo y reconectar. Aparece el aviso, y al volver el pedido suena y se imprime.
2. Mozo: cobrar una mesa y abrir otra desde un celular; el plano cambia solo.
3. Comensal: poner el celular en modo avión, cerrar su mesa desde el salón y volver. Aparece la tarjeta de gracias.
4. Dos mozos: uno atiende un llamado y desaparece del panel del otro.
5. Comensal mirando la carta: cambiar un precio desde el panel. Cambia sin spinner.

## Despliegue

No hay migraciones. El orden entre backend y frontends no importa: la app del comensal ignora el 404 si la ruta nueva todavía no está, y las pantallas viejas ignoran los eventos nuevos.

## Lo que queda

- **B-36 a B-41:** sin corregir, pendientes de decisión.
- **Recarga antes de volver a la sala:** al reconectar, las pantallas piden los datos sin esperar la confirmación del `join`. Un evento que caiga en esos milisegundos se pierde hasta el sondeo o la próxima recarga. Se resuelve junto con B-36 (leer la respuesta del `join`).
- **Lecturas que se cruzan con un evento** en las listas de pedidos y llamados: es B-37.
- **B-34:** no hay límite de mensajes ni de conexiones por cliente.
- **Carga:** cada cambio de ingrediente avisa a todos los comensales, que vuelven a bajar la carta. Si molesta, agrupar los avisos.
- **Categorías y clasificaciones** todavía no avisan cambios de carta.
- Quien paga con Mercado Pago, no toca "Salir" y navega a otra pantalla ve la tarjeta de gracias. Es lo esperado: su mesa ya se cerró.
