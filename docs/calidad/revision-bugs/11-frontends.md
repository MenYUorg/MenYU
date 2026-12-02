# Revisión de bugs — Tanda 6: las cuatro apps web usadas en un navegador

Rama: `fix/revision-bugs`, 2026-12-01. Estado: **corregido el 2026-12-02**, salvo lo que quedó anotado: qué se arregló, qué se dejó abierto y por qué está en [12-correcciones-tanda-6.md](12-correcciones-tanda-6.md). Lo de abajo es la detección tal como se escribió (con los números y las propuestas de entonces).

## Cómo se detectó

1. **Entorno descartable completo:** una base Postgres propia con el seed y una cuenta por rol (ROOT, OWNER, GERENTE, JEFE_SALON, MOZO, COCINA), un Supabase falso (JWKS, login por contraseña, renovación de token y Storage), el backend real sobre esa base y las cuatro apps con Vite en puertos propios. Nada de staging, producción ni la base de desarrollo.
2. **Edge manejado con Playwright**, como lo usaría una persona: el comensal en celular (360 y 390 px), escritorio y tablet; mozo, cocina, administración, ROOT y web-auth en escritorio y celular. En cada pantalla se anotaron errores de consola y de red, desbordes horizontales, objetivos táctiles chicos y capturas, y se hicieron recorridos completos: check-in con el QR de la mesa, nombre, carta, plato personalizado, carrito, pedido, Mis pedidos, llamar al mozo, Pagar, Etiquetar, Dividir; y del lado del personal, el pedido viajando mozo → cocina → mozo en tiempo real.
3. **Fallas provocadas a propósito** (el servidor responde 500, se pierde una respuesta, se cierra la mesa por debajo, un mozo cancela un plato mientras el comensal mira la cuenta).
4. **Dos revisores leyeron el código** (web-cliente por un lado; web-staff, web-admin y web-auth por otro) y yo repetí en el navegador lo que se podía reproducir.

Columna **Verificación**: **Ejecución** (lo reproduje en Edge), **Código** (lo leyó el revisor y lo confirmé leyendo), **Probable** (depende de algo que no pude probar).

## Lo que salió bien

- **Ninguna pantalla da error de consola ni de red** en el uso normal, en las cuatro apps y en la consola de ROOT. Los únicos avisos son de React Router.
- **El flujo principal anda de punta a punta:** el check-in, el plato con "sin cebolla", un extra y una nota con emoji llegan a la base tal cual ($3.400 = (1.500 + 200) × 2), y el pedido viaja en vivo del mozo a la cocina y de vuelta, con el aviso "Pedido listo".
- **Las validaciones del ingreso:** un nombre repetido en la mesa, un PIN malo ("PIN incorrecto o mesa no encontrada…"), una búsqueda de 1 letra o sin resultados.
- **Sin desborde horizontal** en web-cliente (360, 390, tablet y escritorio) ni en web-auth. Las pantallas de web-admin en celular no desbordan la página (pero ver B-134).
- **web-auth:** la contraseña equivocada dice "El email o la contraseña no son correctos", las rutas inventadas vuelven al inicio y los links vencidos tienen su pantalla.
- **La consola de ROOT** carga sus cinco secciones sin errores, y las pantallas de administración, caja, turnos, comandas, reportes y Mercado Pago (solo se miró que abran) cargan con la cuenta OWNER.

## Resumen

| ID | Hallazgo | Gravedad | Verificación |
|---|---|---|---|
| B-112 | Si se pierde la respuesta del pedido y se reintenta, la cocina recibe **el pedido dos veces** | Alta | Ejecución |
| B-113 | El carrito queda guardado en el navegador y aparece en la mesa siguiente o en otro restaurante | Alta | Ejecución |
| B-114 | No hay forma de recuperar el nombre: quien vuelve a entrar queda trabado | Alta | Ejecución + código |
| B-115 | "Pagar la cuenta" suma platos cancelados y agrupa filas mal: el subtotal no coincide con "Total a pagar" ni con las filas | Media-alta | Ejecución |
| B-116 | "Atendido" y "Entregado" sacan la tarjeta aunque el pedido al servidor falle | Media | Ejecución |
| B-117 | En el celular, el kanban de Pedidos del mozo queda aplastado y tapado (desborde de 225 px); Mesas y Cocina también se salen | Media | Ejecución |
| B-118 | La cocina no suena hasta que alguien toca la pantalla | Media | Ejecución |
| B-119 | Si falla la carga, el panel del mozo, Pagos e Historial dicen "no hay nada" en lugar del error | Media | Ejecución |
| B-120 | Si se desenchufa la impresora o se recarga la pantalla, la cocina deja de imprimir sin avisar | Media-alta | Código |
| B-121 | "Imprimir QR" abre una pestaña en blanco | Media | Ejecución |
| B-122 | "Regenerar QR" cambia el QR de la mesa sin pedir confirmación | Media | Ejecución |
| B-123 | Si web-admin no consigue cargar el contexto, muestra "Sin restaurante" y "No hay platos" sin error ni reintentar | Media-baja | Ejecución |
| B-124 | "Por consumo" (etiquetar y mensaje) incluye platos cancelados y el mensaje se contradice con su total | Media | Código |
| B-125 | Un extra con "Cant. mín." de 1 o más no se puede sacar después de agregarlo, y se cobra | Media | Ejecución |
| B-126 | Etiquetar: cada toque recarga la pantalla entera (11 pedidos a la API por toque) y los errores no se muestran | Media | Ejecución + código |
| B-127 | Los minutos de espera y el aviso de urgencia de cocina y mozo no avanzan solos | Media | Código |
| B-128 | En Pagos y Caja no aparecen los avisos de llamados | Media-baja | Ejecución |
| B-129 | El detalle de una mesa puede mostrar los pedidos y el total de otra | Media-baja | Código |
| B-130 | Si fallan "Listo", "En preparación" o "Entregar", no se avisa | Media-baja | Ejecución |
| B-131 | Partes iguales: la pantalla y el mensaje dan montos distintos si ya se pagó una parte | Media-baja | Código |
| B-132 | Mensajes de error que no explican nada: "Failed to fetch" en inglés, "Error 400", y una búsqueda larga dice "revisá tu conexión" | Media-baja | Ejecución |
| B-133 | En "Mis pedidos", un pedido con varios platos se corta con "…" y no se puede abrir | Media-baja | Ejecución |
| B-134 | web-admin en celular: la grilla de Mesas corta las tarjetas y el Dashboard corta "Top 5 del día" | Baja | Ejecución |
| B-135 | Pedir con la mesa ya cerrada deja "Sesión no activa" sin salida | Baja | Ejecución |
| B-136 a B-152 | Menores | Baja | Ver abajo |

## Hallazgos principales

### B-112 · Reintentar un pedido cuya respuesta se perdió lo duplica
- **Dónde:** `web-cliente/src/pages/carrito/CarritoPage.tsx:60-85`. El pedido no lleva una clave contra duplicados y el carrito solo se vacía si llega la respuesta.
- **Reproducido:** se arma un pedido de Rabas, la petición llega al servidor pero se corta la respuesta (como en un 4G inestable). La pantalla dice **"Failed to fetch"** y deja el carrito intacto; al tocar "Confirmar pedido" otra vez sale "¡Pedido enviado a cocina!". En la base hay **dos pedidos** iguales (antes 0, después 2).
- **Impacto:** la cocina prepara dos veces y la cuenta suma el doble. Es el escenario típico de una mesa con mala señal.
- **Arreglo propuesto:** el cliente manda una clave por intento (un identificador que vive mientras el carrito no se vacía) y el backend, si ya recibió esa clave en esa sesión, devuelve el pedido ya creado en lugar de crear otro. Necesita una columna nueva en `pedido` y su migración.

### B-113 · El carrito de un local aparece en otro
- **Dónde:** `store/carritoStore.ts:39-107` (`persist` sin `storage` usa `localStorage`) y `store/sessionStore.ts:55` (al abrir una sesión nueva se borra el comensal, no el carrito). El carrito se vacía solo al enviar o con "Salir".
- **Reproducido:** se agrega Rabas en el restaurante 1 sin enviar y se cierra la pestaña. En la mesa del restaurante 2 el botón del carrito ya dice **"1"**, el carrito trae las Rabas y **"Confirmar pedido" falla con "Uno o más ítems no están disponibles en este restaurante"**. Se sale solo borrando el plato a mano. En el mismo restaurante, los platos viejos se van a cocina junto con los nuevos si no se mira el carrito.
- **Arreglo propuesto:** el carrito vive en `sessionStorage` (como la sesión de mesa) y se vacía al abrir una sesión distinta o un restaurante distinto.

### B-114 · No hay forma de recuperar el nombre
- **Dónde:** `ElegirNombrePage.tsx:56-62` solo crea. `api.comensales.reclamar` (`services/api.ts:151`) no lo usa ninguna pantalla. El backend responde 409 "Ya existe un comensal con ese nombre en esta sesión" y, con la cuenta ya empezada a pagar, "…podés recuperar tu nombre con el PIN…" (`comensales.service.ts:34-36, 66`).
- **Reproducido:** una persona entra a la mesa, y al volver (otra pestaña, la cámara del celular abre el QR en otra pestaña, el navegador cierra la pestaña) pone el mismo nombre: **"Ya existe un comensal con ese nombre en esta sesión"**. Tiene que inventar otro y en "Por consumo" queda duplicado. Si alguien ya empezó a pagar, el mensaje le ofrece recuperarlo "con el PIN", pero esa pantalla no existe.
- **Hay que decidir:** es una pantalla o un botón nuevo (ver "Hay que decidir").

### B-115 · "Pagar la cuenta": el subtotal no coincide
- **Dónde:** `pages/pago/PagarPage.tsx:13-21` y `:82-96`. Usa `cantidad` e ignora `cantidadEditada`, trae los pedidos anulados, y agrupa por nombre con el precio unitario de la primera fila.
- **Reproducido (dos casos):**
  1. Una hamburguesa con queso ($1.700) y otra sin ($1.500) quedan en una sola fila: **"2 × $1.700 = $3.400"**, y el subtotal dice $5.500 (la suma real de lo pedido).
  2. El mozo cancela una Provoleta: la pantalla sigue mostrando "Provoleta 2 × $2.300 = $4.600", "Subtotal $11.000", y **"Total a pagar $8.700"**. Dos montos distintos en la misma pantalla.
- **Arreglo propuesto:** no agrupar filas con modificaciones distintas, usar la cantidad vigente y no listar lo cancelado.

### B-116 · "Atendido" saca el llamado aunque el servidor falle
- **Dónde:** `web-staff/src/pages/mozo/MozoPanel.tsx:56-67` y `127-138`: el `catch` llama a `onAtendido()` / `onEntregado()` igual que cuando sale bien.
- **Reproducido:** con el servidor devolviendo 500 al tocar "Atendido", el panel pasa a "0 Llamados" y la tarjeta desaparece. Al recargar, **el llamado sigue pendiente** (1 Llamados). El mozo cree que atendió y la mesa sigue esperando.

### B-117 · En el celular, el panel del mozo no se puede usar
- **Dónde:** `mozo/PedidosPage.tsx:334` (3 columnas fijas), `CocinaPage.tsx:596` (2 columnas), `PageHeader.tsx`, y `height: 100vh`.
- **Medido a 360 px:** Pedidos se sale **225 px** de la pantalla; Mesas, 83 px (solo el encabezado); Cocina, 12 px. En la captura de Pedidos las columnas quedan de ~100 px: los platos se cortan ("Hamburgue"), los botones dicen "En reparaci…" y "Entrega", las etiquetas de estado quedan en "P" y "Li", y el encabezado no deja ver el usuario ni "Actualizar".
- **Por qué importa:** el mozo trabaja con el celular.

### B-118 · La cocina puede no sonar
- **Dónde:** `CocinaPage.tsx:66-94`: `playSound` crea un `AudioContext` nuevo por aviso y nunca llama a `resume()`.
- **Reproducido:** una cuenta COCINA entra directo a `/cocina` (sin tocar nada) y el mozo manda un pedido. La tarjeta aparece y **Edge deja en la consola "The AudioContext was not allowed to start. It must be resumed (or created) after a user gesture"**: no suena. Pasa también después de cada recarga.

### B-119 · "No hay nada" en lugar del error
- **Dónde:** `MozoPanel.tsx:350-364`, `PagosMozo.tsx:145-153`, `HistorialPage.tsx`.
- **Reproducido** (la API responde 500 salvo `/auth/me`): `/mozo` dice **"Sin alertas pendientes. Ninguna mesa pidió mozo ni cuenta en este momento"**, `/mozo/pagos` dice **"Sin mesas activas"** y `/mozo/historial`, **"No hay sesiones cerradas en este período"**, sin error ni "Reintentar". En cambio `/mozo/pedidos` sí dice "No se pudieron cargar los pedidos". Se parece a B-84 (que eran Reportes e Historial de web-admin).

### B-120 · La impresora no se reconecta ni avisa
- **Dónde:** `web-staff/src/services/impresora.ts:7-24` y `CocinaPage.tsx:305,325,517-537`. El dispositivo USB vive en una variable del módulo, no se escucha `navigator.usb` `disconnect`, no se reconecta con `getDevices()`, y la impresión automática (`imprimirPedido(...).catch(console.error)`) falla en silencio.
- **Impacto:** al desenchufarse o recargar, el encabezado sigue diciendo "Impresora" en verde y los pedidos entran sin ticket. **No se pudo probar en el navegador (necesita una impresora USB real).**

### B-121 y B-122 · Los dos botones del QR
- **B-121 (`tables/TablesPage.tsx:364`, `gerente/GerenceMesasPage.tsx:176`):** "Imprimir QR" hace `window.open(mesa.qrImage, '_blank')` con una imagen `data:`. **Reproducido:** abre una pestaña **vacía** (sin imagen ni texto). Y aunque abriera, sería la imagen suelta, sin número de mesa ni diálogo de impresión.
- **B-122 (`TablesPage.tsx:371-381`):** "Regenerar QR" está justo debajo de "Imprimir QR". **Reproducido:** un toque cambia el token de la mesa en la base (`TEST-QR-SEED-002` → un UUID nuevo) **sin pedir confirmación**; el QR pegado en la mesa deja de servir. "Eliminar mesa", en el mismo modal, sí pide confirmación.

## Menores

| ID | Qué | Verificación |
|---|---|---|
| B-123 | Con la API fallando, `/admin/menu` muestra "— Sin restaurante" y "No hay platos en el catálogo" (`contextStore.ts:315-319`: el `catch` está vacío y `cargado` queda en `true`) | Ejecución |
| B-124 | "Por consumo" usa `cantidad` y no filtra cancelados (`useEtiquetado.ts:72-78`, `EtiquetarPedidosPage.tsx:44-52`, `MensajePage.tsx:180-201`); el backend sí usa `cantidadEditada` | Código |
| B-125 | Extra con "Cant. mín." = 1: tras "+" el contador dice 1; "−" lo deja en 1 y el botón sigue en $1.700 (`ItemDetailPage.tsx:121-129`) | Ejecución |
| B-126 | Etiquetar: un toque en un chip hizo **11 pedidos a la API** y la pantalla vuelve al spinner; `handleToggle` (`EtiquetarPedidosPage.tsx:224-243`) no tiene `catch`: si el servidor rechaza, el chip no cambia y no se dice nada | Ejecución + código |
| B-127 | Los minutos se calculan en cada render y no hay intervalo (`CocinaPage.tsx:124-125`, `mozo/PedidosPage.tsx:104-105`, `MozoPanel.tsx:31-36`): "3min" y "ahora" no avanzan, y la urgencia (20 min) no se activa hasta que llega otro evento | Código |
| B-128 | `MozoNotifications` está en `MozoLayout` y `/mozo/pagos` y `/mozo/caja` quedaron afuera (`web-staff/App.tsx:136-146`). Con un comensal llamando, `/mozo/mesas` mostró "Llamado al mozo Mesa 101" y `/mozo/pagos` no | Ejecución |
| B-129 | `handleSeleccionarMesa` no descarta la respuesta tardía de `getActiva` (`mozo/MesasPage.tsx:383-397`): con red lenta, el detalle de la mesa 3 puede dibujarse bajo "Mesa 5" | Código |
| B-130 | Con el servidor devolviendo 500, "Listo" en cocina deja la tarjeta como estaba y no dice nada (`CocinaPage.tsx:464-465`, `mozo/PedidosPage.tsx:287-301`, `gerente/PedidosPage.tsx:378,391`) | Ejecución |
| B-131 | `CantidadComensalesPage.tsx:63` muestra `totalSesion / N` y `MensajePage.tsx:163` usa `saldoPendiente / N`: con $10.000 ya cobrados de $30.000 entre 4, uno dice "$7.500" y el otro "$5.000" | Código |
| B-132 | `services/api.ts:41` no captura el error de `fetch`: se ve "Failed to fetch" (en inglés) en el carrito (**visto**), el nombre, Mis pedidos, Pagar y Etiquetar. Una validación del backend se ve como "Error 400". Una búsqueda de más de 60 caracteres dice **"No pudimos buscar. Revisá tu conexión"** (**visto**: el backend responde 400). Sin `maxLength` en el nombre (40), la nota (500) ni la búsqueda | Ejecución |
| B-133 | El resumen de cada pedido va en una línea con `ellipsis` (`MisPedidosPage.tsx:101, 152-162`): "1× Milanesa Napo · 1× Bowl de Quinoa · 1× Empan…"; no se puede abrir ni se ven las modificaciones ni la nota | Ejecución |
| B-134 | A 390 px, `TablesPage.tsx:830` (`repeat(3,1fr)`) corta la tarjeta de la mesa 101 y esconde la 99; `DashboardPage.tsx:299` corta "Top 5 del día"; el ícono "$" de "Ventas del día" pisa el número | Ejecución |
| B-135 | `orders.create` responde 400 "Sesión no activa" y el aviso del cierre solo reacciona a 401 y 403 (`api.ts:47`, `App.tsx:59`): el carrito queda con ese texto sin salida | Ejecución |
| B-136 | Si se pierde la respuesta al guardar el nombre del anfitrión, cada reintento da "La sesión ya tiene un comensal owner" (`ElegirNombrePage.tsx:56`) | Probable |
| B-137 | Al volver atrás se pierden la búsqueda de Discovery (`DiscoveryPage.tsx:46, 55-58`) y los filtros y la posición de la carta (`MenuView.tsx:63-66`) | Código |
| B-138 | Al volver de Mercado Pago con "atrás", los botones de pago quedan bloqueados con el spinner (`PagarPage.tsx:117-128`, `MensajePage.tsx:143-155`). Solo la interfaz | Probable |
| B-139 | Un ingrediente que se puede quitar y agregar admite las dos cosas y el backend rechaza el pedido entero (`ItemDetailPage.tsx:131-132, 385-404`) | Código |
| B-140 | El botón del carrito (y el del asistente) tapan el "+" de las tarjetas de abajo: se vio en la captura a media carta; si pasa al final de la lista, sin asistente, no se verificó (`MenuView.tsx:298`, `BotonCarrito.tsx:20`) | Ejecución parcial |
| B-141 | Al volver del carrito con "Seguir pidiendo", la carta parpadea con un spinner de pantalla completa (`CarritoPage.tsx:51-53`, `publicMenuStore.ts:51-58`, `MenuView.tsx:225`) | Código |
| B-142 | Editar o anular un pedido PENDIENTE hace sonar la cocina y le muestra un "Anulado" de un pedido que nunca vio (`CocinaPage.tsx:410-430`) | Código |
| B-143 | "Tomar pedido" no ofrece los platos con descuento que no tienen categoría y no deja editar uno agregado desde Recomendados sin categoría (`mozo/TomaPedidosPage.tsx:443-445, 494-496`, y el del gerente) | Código |
| B-144 | "Tomar pedido": si el menú no carga queda "Sin ítems encontrados" sin reintento; la flecha atrás vacía el carrito sin preguntar; tocar una mesa libre la abre y queda abierta y vacía si se vuelve sin pedir (`TomaPedidosPage.tsx:446-447, 623, 783`) | Código |
| B-145 | Editar un pedido con el modal abierto manda cantidades absolutas: pisa la edición de otro mozo (`mozo/PedidosPage.tsx:366-373`) | Probable |
| B-146 | "Actualizar" en Caja desmonta `TurnoAbierto` y borra lo escrito del cierre, de un movimiento o de la reasignación (`mozo/CajaPage.tsx:59-63, 106`) | Código |
| B-147 | Cambiar rápido de período en Historial del mozo puede dejar los datos del anterior (`mozo/HistorialPage.tsx:33-44`) | Probable |
| B-148 | Invitar personal: el email va sin `trim` ni validación, y el modal se cierra al tocar el fondo aunque esté "Enviando…" (`mozos/MozosPage.tsx:726-758, 188`) | Código |
| B-149 | Botones que nunca hacen nada: "Imprimir comanda" y "Cobrar mesa" de `GerenceMesasPage.tsx:727-737` (siempre deshabilitados) y "Ver todo" del Dashboard (`DashboardPage.tsx:367`) | Código |
| B-150 | Si falla, el modo de sesión (Abierto / Seguro) vuelve atrás sin avisar (`TablesPage.tsx:566-568`) | Código |
| B-151 | Recargar `/restablecer-contrasena` dice "Este link ya no sirve" aunque el link del mail no se usó (`DefinirContrasenaPage.tsx:47, 55-57, 133-141`) | Código (la pantalla sin link sí se vio) |
| B-152 | En escritorio (1280 px) la carta y Discovery usan solo la mitad izquierda: dos tarjetas a la izquierda y la derecha vacía. Es una app pensada para el celular | Ejecución (captura) |

## Hay que decidir

1. **B-112:** ¿una clave contra duplicados en el pedido, con una columna nueva y su migración (recomendado)? La alternativa, bloquear el reintento en el cliente, no cubre una recarga de la página.
2. **B-114:** ¿cómo se recupera el nombre? Es una pantalla o un botón nuevo, así que va por tu aprobación de diseño. Opciones: (a) cuando el nombre ya existe, ofrecer "¿Sos vos? Recuperar mi nombre"; (b) sugerir "Marga (2)" automáticamente.
3. **B-117:** cómo se ve el panel del mozo en el celular: (a) una columna por vez con pestañas "Pendiente / En preparación / Listo" (recomendado); (b) las tres columnas con scroll lateral.
4. **B-118:** ¿una barrita "Tocá para activar el sonido" cuando el navegador lo bloquea, o solo reanudarlo en el primer toque?
5. **B-121:** ¿"Imprimir QR" abre una hoja para imprimir con el número de mesa y el QR (recomendado), o descarga la imagen?
6. **B-120:** se puede corregir (escuchar `disconnect`, reconectar con `getDevices()`, avisar), pero **solo se puede probar con una impresora USB real**.

## No se probó

- **Celulares y navegadores reales:** nada en Safari, ni en un teléfono; todo en Edge con emulación de celular.
- **La cámara del escáner de QR**, el inicio de sesión con Google, los mails de invitación y de confirmación, y la impresora USB.
- **El pago con Mercado Pago** (es de otro equipo): solo se miró la pantalla "Pagar la cuenta" y su aritmética. Falta saber qué pasa si Mercado Pago vuelve a `/pago/exitoso` en otra pestaña (sin `sessionStorage` manda a `/`).
- **El login completo hacia las otras apps en local:** web-auth manda a la app del rol según el nombre de host (`auth.<ambiente>` → `admin.<ambiente>`); en `localhost` esa redirección no tiene adónde ir, así que las cuentas se entraron con la cookie de sesión del Supabase falso. Lo que sí se probó es el formulario y sus errores.
- **Cargas grandes:** todo con tres mesas, dos restaurantes y unos veinte pedidos.

## Propuesta de corrección

1. **Primero:** B-112, B-113, B-115, B-116, B-119, B-122, B-125, B-126 y B-132 (cambian dinero, pedidos y cosas que se pierden en silencio).
2. **Después:** B-114, B-117, B-118, B-121 y B-120 (necesitan tu decisión de diseño), y B-123, B-124, B-127 a B-131, B-133 a B-135.
3. **Baratos:** B-136 a B-151 que son una condición o un `catch`.
4. **Para dejar anotados:** B-152 (el escritorio de web-cliente) y los "probables" B-136, B-138, B-145 y B-147 hasta poder probarlos.
