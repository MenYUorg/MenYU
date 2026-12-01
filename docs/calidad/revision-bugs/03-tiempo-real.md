# Revisión de bugs — Tanda 2: tiempo real

Rama: `fix/revision-bugs`, 2026-11-30. Estado: **detección por lectura de código terminada; B-26 a B-35 corregidos (ver [04-correcciones-tanda-2.md](04-correcciones-tanda-2.md)); nada probado todavía en un navegador.** Lo que sigue describe el código como estaba antes de corregirlo.

Alcance: el gateway de Socket.io del backend, `comandas/`, `waiter-calls/`, la lógica de "Listo por comanda" y cómo consumen el tiempo real web-staff (cocina y mozo), web-admin y web-cliente. Tres revisores leyeron el código por área. Después, yo volví a leer lo más grave.

Cómo leer la columna **Verificación**:
- **Verificado:** el revisor lo reportó y yo lo confirmé leyendo el código.
- **Reportado:** lo reportó el revisor y yo todavía no lo re-leí.
- **Probable:** depende de una carrera o de un momento puntual.

El gateway salió bien en lo importante: **no hay IDOR** (nadie puede unirse a la sala de otro restaurante o de otra mesa), un token del comensal no sirve como token del personal ni al revés, ROOT queda afuera de las salas del personal y las membresías de un restaurante dado de baja no cuentan. Lo que falla es sobre todo **qué hacen las pantallas cuando se pierde una conexión o llega un evento que no esperaban**.

## Resumen

| ID | Hallazgo | Gravedad | Verificación |
|---|---|---|---|
| B-26 | Sin aviso ni recarga al reconectar: la cocina pierde pedidos y "Actualizar" los muestra sin sonido ni impresión | Alta | Verificado |
| B-27 | Las pantallas de mesas del mozo y del gerente no escuchan el cobro ni la apertura de una mesa | Alta | Verificado (la escucha) |
| B-28 | La app del comensal queda con una mesa "muerta" si la cierran mientras el celular estaba desconectado, o si vence el token | Alta | Verificado |
| B-29 | Un pedido anulado en dos ediciones queda "listo" (o "pendiente") y vacío | Media-alta | Verificado |
| B-30 | Una edición que no cierra el pedido no llega a la pantalla de pedidos del gerente (ni a la del mozo) | Media | Verificado (gerente) |
| B-31 | Llamados al mozo: sin deduplicación ni tope, y el motivo no se valida | Media | Verificado |
| B-32 | Atender un llamado no avisa a los demás mozos, y el panel del mozo nunca saca tarjetas | Media | Verificado (backend) |
| B-33 | "Mis pedidos" no recibe los pedidos nuevos de la mesa y descarta los cambios de los que no conoce | Media | Verificado |
| B-34 | Un cliente sin autenticar puede sumar salas sin límite y llenar el log | Media | Verificado |
| B-35 | Un cambio en la carta deja a todos los comensales con un spinner a pantalla completa, y faltan avisos de carta | Media | Verificado (el spinner) |
| B-36 | Los joins rechazados y la revocación de acceso pasan en silencio | Media-baja | Reportado |
| B-37 a B-41 | Menores (ver al final) | Baja | Reportado |

## Hallazgos principales

### B-26 · Sin aviso ni recarga al reconectar (el peor caso: la cocina)

- **Dónde:** `apps/web-staff/src/services/socket.ts:22-25` (al reconectar solo vuelve a unirse a la sala), `apps/web-staff/src/pages/cocina/CocinaPage.tsx:324` (`sembrarEntradas` dentro de `fetchAll`) y `:524` (el botón "Actualizar"). No hay ningún oyente de `disconnect`, `connect_error` ni de reconexión en web-staff, web-admin ni web-cliente.
- **Escenario:** la tablet de cocina pierde el wifi un minuto. En ese rato un pedido pasa a preparación. Socket.io reconecta y vuelve a la sala, pero el evento ya se perdió y la pantalla no avisa que estuvo desconectada. Si el cocinero toca "Actualizar", el pedido aparece, pero `sembrarEntradas` lo marca como "ya entró": **no suena y no se imprime la comanda**.
- **Impacto:** un plato que nadie prepara. Lo mismo, con menos consecuencias, en las pantallas del mozo y del gerente.
- **Arreglo propuesto:** que `socket.ts` avise cuando reconecta y que la pantalla vuelva a pedir la lista; que las recargas que no son la primera pasen los pedidos nuevos por el mismo camino que un evento (sonido e impresión); y un indicador "sin conexión" mientras está caída.

### B-27 · Las pantallas de mesas no se enteran del cobro ni de una mesa nueva

- **Dónde:** `apps/web-staff/src/pages/mozo/MesasPage.tsx:286-316` y `apps/web-admin/src/pages/admin/gerente/GerenceMesasPage.tsx:423-464`.
- **Qué pasa:** el backend emite `sesion:cobrada` al cobrar (`sessions.service.ts:732`, `payments.service.ts:598`) y `sesion:cerrada` solo al cerrar la mesa a mano. Estas dos pantallas escuchan solo `sesion:cerrada` (y `session:closed`, un evento que el backend nunca emite). Según el revisor, el sondeo de 30 segundos tampoco vuelve a pedir las mesas, y no existe un evento de "mesa abierta".
- **Impacto:** una mesa cobrada sigue "Ocupada" en el plano hasta recargar, y una mesa que un comensal abre después de cargar la pantalla no pasa a "Ocupada". El plano del salón miente en las dos direcciones.
- **Arreglo propuesto:** escuchar `sesion:cobrada` con el mismo manejador, que el sondeo y la reconexión recarguen las mesas, y emitir un `sesion:abierta` al salón.

### B-28 · La app del comensal queda con una mesa "muerta"

- **Dónde:** `apps/web-cliente/src/App.tsx:50-73` (solo reacciona a `sesion:cerrada` y `sesion:cobrada`), `store/sessionStore.ts`, `services/api.ts`. Además, el cartel "Sesión finalizada" de ese mismo archivo (`sesionCerrada`) nunca se activa: es código muerto.
- **Escenario:** el comensal bloquea el celular y el socket se cae. El mozo cobra la mesa. Al desbloquear, el socket reconecta, pero nadie consulta el estado de la sesión: la tarjeta de gracias no aparece, el comensal sigue en el menú con su carrito, y pedir, llamar al mozo o pagar falla con un error genérico. El `sessionStorage` y el carrito no se limpian. Lo mismo si vence el token de mesa (12 horas): el gateway acepta el `session:join` como "sin sesión" (`menyu.gateway.ts:129-132`) y el cliente ignora esa respuesta.
- **Arreglo propuesto:** al reconectar, y ante un 401 o 403 de sesión, consultar el estado de la sesión y mostrar la tarjeta de gracias ya existente ("Su sesión ha sido cerrada").

### B-29 · Un pedido anulado en dos ediciones queda "listo" y vacío

- **Dónde:** `apps/backend/src/pedidos/pedidos.service.ts:512-519` y `decidir-listo.ts:38`.
- **Qué pasa:** `todosAnulados` exige que **todas** las líneas vengan en la misma edición. Si el mozo anula un plato en una edición y el otro en una segunda (la primera ya no se puede repetir porque `cantidadNueva` tiene que ser menor que la actual), da falso. Entonces `cerrarSiNoQuedaPendiente` ve que no queda nada vigente y pasa el pedido a **`listo`** con cero platos; si todavía estaba `pendiente`, queda `pendiente` y vacío para siempre.
- **Impacto:** la cocina y el kanban muestran un pedido "listo para servir" sin platos, y el comensal no ve "Cancelado". Los tests solo prueban anular de una sola vez.
- **Arreglo propuesto:** decidir la anulación con las cantidades que quedan después de la edición (anulado si todas las líneas quedan en 0), no solo con las que vinieron en ella.

### B-30 · Las ediciones sin cierre no llegan a las pantallas de pedidos

- **Dónde:** `pedidos.service.ts:545-552` y `apps/web-admin/src/pages/admin/gerente/PedidosPage.tsx:329-336` (escucha `order:new` y `order:updated`, no `order:edited`).
- **Qué pasa:** cuando una edición no cierra el pedido, al personal le llega solo `order:edited` (el `order:updated` va solo a la mesa, desde B-18). Quien no escucha `order:edited` ve cantidades viejas y un pedido anulado como pendiente, y si intenta avanzarlo recibe un 400. En web-staff ese hueco lo cubre la rama `fix/kanban-mozo-order-edited` de Coty (todavía sin mergear); en web-admin, no.
- **Arreglo propuesto:** que la pantalla del gerente escuche `order:edited` como lo hace la rama de Coty para el mozo.

### B-31 · Llamados al mozo sin deduplicación y con motivo libre

- **Dónde:** `apps/backend/src/waiter-calls/waiter-calls.service.ts:72-83` y `dto/create-waiter-call.dto.ts`.
- **Qué pasa:** cada `POST /waiter-calls` crea una fila y avisa a todo el salón, sin límite (un comentario del código dice "se acumulan todos"). El `motivo` solo pide ser texto: se puede mandar un texto de ~100 KB, y se puede mandar `pedir_cuenta` para que el mozo vea el aviso rojo sin pasar por el pedido de efectivo.
- **Impacto:** una sola mesa puede llenar el panel del salón de tarjetas y cargar la API. No hay XSS (React escapa el texto).
- **Arreglo propuesto:** si la sesión ya tiene un llamado pendiente con el mismo motivo, responder `ok` sin crear ni avisar; el motivo, de una lista cerrada y con largo máximo.

### B-32 · Atender un llamado no avisa a los demás

- **Dónde:** `waiter-calls.service.ts:106-111` (no emite nada después de atender) y `apps/web-staff/src/pages/mozo/MozoPanel.tsx:365-391` (carga una sola vez y solo agrega tarjetas, sin deduplicar).
- **Escenario:** el mozo A atiende el llamado de la mesa 3. En el panel del mozo B la tarjeta sigue; si la toca, recibe un 400 y recién ahí desaparece. Lo mismo si el pedido de efectivo reemplaza el llamado (`solicitarEfectivo` borra los pendientes y crea uno nuevo: el panel muestra los dos) o si se cierra la sesión.
- **Arreglo propuesto:** emitir un evento de "llamado atendido" a la sala del salón y que el panel saque tarjetas con él, con el sondeo y al reconectar.

### B-33 · "Mis pedidos" no recibe los pedidos nuevos de la mesa

- **Dónde:** `menyu.gateway.ts:135-137` (`order:new` va solo a salón y cocina) y `apps/web-cliente/src/hooks/usePedidosCliente.ts:69-82` (`prev.map` descarta los pedidos que no conoce).
- **Escenario:** en una mesa compartida, otro comensal pide, o el mozo carga un pedido desde el salón. Quien está en "Mis pedidos" no lo ve, y cuando ese pedido cambia de estado el aviso se descarta porque su id no está en la lista. Tampoco recarga al reconectar.
- **Arreglo propuesto:** enviar el pedido nuevo también a la sala de la mesa y que el hook lo agregue si no lo tiene.

### B-34 · Un cliente sin autenticar puede acumular salas y llenar el log

- **Dónde:** `menyu.gateway.ts:129-132` y `:253-255`.
- **Qué pasa:** sin token, `session:join { restauranteId: <uuid cualquiera> }` hace `client.join('menu:<uuid>')` sin salir de las anteriores y sin comprobar que el restaurante exista. No hay tope de salas por socket, de mensajes por segundo ni de conexiones. Además, cada join rechazado escribe un `warn` en el log.
- **Impacto:** la memoria del servidor crece mientras dure la conexión y los logs se inundan. Con varias conexiones, el único proceso del backend podría quedarse sin memoria. Es distinto de las vulnerabilidades de dependencias (B-01): es lógica propia.
- **Arreglo propuesto:** una sola sala de carta por socket (salir de la anterior al entrar a la nueva), un tope de joins por socket y bajar el log de rechazo a `debug` o muestrearlo.

### B-35 · La carta se pone en blanco con cada cambio del dueño

- **Dónde:** `apps/web-cliente/src/App.tsx:62-71` (hace `clearMenu()` antes de `fetchMenu`).
- **Qué pasa:** cuando el dueño cambia un plato, todos los comensales de ese restaurante ven la carta en spinner a pantalla completa: pierden el scroll, la sección elegida y el chat del asistente. Si el pedido falla por un corte momentáneo, todos quedan en "No se pudo cargar el menú" aunque tenían una carta válida. Verificado.
- **Y del lado del backend** (reportado): `menu:updated` solo se emite al actualizar un plato y al cambiar un descuento. Faltan crear y borrar platos, las imágenes y los ingredientes: el comensal ve una carta vieja y un pedido con un ingrediente que cambió se rechaza con un 400.
- **Arreglo propuesto:** no limpiar la carta, reemplazarla al llegar la nueva y conservar la anterior si falla; emitir `menu:updated` en las demás operaciones.

### B-36 · Joins rechazados y revocación de acceso en silencio (reportado)

Los `emit('mozo:join' | 'cocina:join' | 'session:join')` no leen la respuesta: si el gateway responde `ok: false`, la pantalla queda "conectada" sin sala y sin eventos. Y `acceso:revocado` (cuando a un mozo le quitan la membresía) no lo escucha ninguna pantalla. Ya figura como deuda en `docs/calidad/bitacora.md`.

## Menores

| ID | Qué | Dónde (reportado) |
|---|---|---|
| B-37 | El pedido inicial por HTTP puede pisar a un evento que llegó mientras tanto (el pedido nuevo desaparece o uno entregado vuelve). `fetchAll` de `PedidosPage` de web-staff y web-admin tampoco descarta la respuesta de un restaurante anterior | `CocinaPage.tsx:325`, `PedidosPage.tsx` de las dos apps, `usePedidosCliente.ts:52` |
| B-38 | `order:edited` lleva la auditoría completa (justificación y nombre del editor) a la sala de cocina, que incluye a MOZO y COCINA, roles que no la ven por REST. Y los pedidos por socket no traen `pagado`: al reemplazar el de la lista, el modal de edición deja de bloquear | `pedidos.service.ts:544-545` y `:329-332` |
| B-39 | El modal de cobro queda abierto si otro cobra esa mesa. La carta de "Tomar pedido" del mozo no se actualiza (puede ofrecer un plato dado de baja o con el precio viejo) | `PagosMozo.tsx:178`, `PagosPage.tsx:556`, `TomaPedidosPage.tsx:442` |
| B-40 | Los tipos de eventos compartidos están desactualizados y nadie los usa: `session:closed` se declara pero no se emite; faltan `order:edited`, `sesion:cobrada`, `menu:updated`, `acceso:revocado` y otros; el payload de `waiter:called` no coincide. Va contra la regla de CLAUDE.md "los eventos de Socket.io siempre tipados" | `packages/types/src/socket/events.ts`, `menyu.gateway.ts:85` |
| B-41 | Comandas, tres casos de borde: (a) desactivar una comanda y asignarle un plato a la vez puede dejar un plato con una comanda inactiva; (b) "Cocina" y "cocina" pueden coexistir en el mismo restaurante (el único distingue mayúsculas, la regla de cocina no); (c) `decidirListo` puede dejar colgado en preparación un pedido sin nada pendiente (el test que lo justifica dice que "la cocina lo cerrará", pero la cocina no tiene un botón para eso) | `comandas.service.ts:47-63`, `schema.prisma:262`, `decidir-listo.ts:75` |

## Dudas de diseño (no son bugs confirmados)

- **Llamados sin filtro de mesas:** un MOZO ve los llamados de todas las mesas, también las asignadas a otro mozo en el turno. ¿Es intencional?
- **Atender un llamado de una sesión ya cerrada** responde 200.
- **Primera comanda que marca cierra todo:** si el pedido no tiene platos de cocina, la primera comanda que marca "Listo" cierra el pedido entero y marca lo pendiente de las demás (la barra cierra los postres). Está documentado.
- **Varias réplicas del backend:** no hay un adaptador compartido de Socket.io; con más de una réplica cada evento llegaría solo a los sockets de la réplica que lo emite. Hoy anda porque corre una sola.
- **Conexión del personal sin vida máxima:** después del primer join el token ya no se mira; la revalidación (cada 10 minutos) solo mira `Usuario.activo` y el rol.
- **Doble tarjeta de gracias:** un comensal que paga con Mercado Pago podría ver la tarjeta de `PagoExitosoPage` y la del `sesion:cobrada`.
- **Para Coty y Lautaro (payments):** `POST /payments/confirmar-efectivo` cierra la mesa sin emitir `sesion:cobrada`. Ya está en B-16; hoy ningún frontend lo llama.

## Qué se revisó y salió bien

- **Gateway:** el nombre de cada sala lo arma el servidor y el id se valida como UUID; con token, la sesión y el restaurante salen del token y no del mensaje; cambiar de restaurante saca al socket de las salas del anterior; los manejadores no tiran excepciones sin atrapar; el temporizador de revalidación se limpia; no se loguea ningún token. Un token de Supabase no pasa como token de mesa y uno de mesa no pasa el JWKS.
- **Payloads hacia la sala de la mesa:** no llevan datos del personal, de otras mesas ni columnas `mp_*` (después de lo corregido en B-18).
- **Comandas y llamados:** los permisos coinciden con la matriz; no hay IDOR; atender un llamado resuelve bien la carrera entre dos mozos; el cierre de un pedido corre bajo bloqueo y la comanda queda copiada en cada línea (cambiar la del plato no mueve pedidos ya hechos).
- **Pantallas:** web-staff usa un solo socket compartido sin duplicados, se vuelve a unir a la sala al reconectar y limpia sus oyentes; la cocina deduplica los pedidos nuevos y la impresión y descarta la respuesta de un restaurante anterior; las demás pantallas abren un socket por efecto y lo cierran al desmontar.
- **Token del handshake:** `packages/auth-client/src/socket.ts` lo lee en cada conexión, así que un token vencido no se reusa al reconectar.

## Qué falta de esta tanda

- **Reproducir en un navegador** los hallazgos altos (B-26, B-27, B-28): una cocina que pierde la conexión, un mozo que ve una mesa cobrada y un comensal con la mesa cerrada. Requiere el backend local con una base descartable y cuentas falsas.
- **No se revisó:** `MozoNotifications`, `MozoPanel`, `PagosMozo`, `GerenceMesasPage` y `PagosPage` en detalle, los demás emisores de `menu:updated` (categorías, clasificaciones, información del local) ni la configuración de engine.io en ejecución (se supusieron los valores por defecto).
