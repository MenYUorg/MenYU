# Revisión de bugs — Correcciones de la tanda 6 (las cuatro apps web)

Rama: `fix/revision-bugs`, 2026-12-02. **Cambios sin commitear.** Los hallazgos están en [11-frontends.md](11-frontends.md). Solo se tocó frontend (web-cliente, web-staff, web-admin y web-auth): no hay cambios de backend, de base de datos ni de `@menyu/types`.

Regla de trabajo: cada arreglo lleva un test que **falla antes y pasa después**.

Decisiones del equipo (2026-12-01 y 2-12): **B-112** no se resuelve (queda anotado); **B-114** con "¿Sos vos? Recuperar mi nombre" y el PIN de la mesa; **B-117** con pestañas por estado en el celular; **B-118**, **B-125**, **B-131**, **B-137** y **B-149** se dejan como están; **B-120** (impresora USB) no se toca; **B-121** como una tarjeta de **8 × 11 cm** para un marco chico sobre la mesa (número de mesa arriba, el QR y debajo `PIN: xxxx`); **B-122** pide confirmación; **B-133** con el resumen en varias líneas; **B-143** y **B-144** se arreglan (menos "tocar una mesa libre la abre"). Lo que no se nombró se hizo como estaba recomendado.

## Qué se corrigió

### web-cliente (el comensal)

| ID | Qué cambia para quien usa la app | Cómo |
|---|---|---|
| **B-113** | El carrito ya no aparece en la mesa siguiente ni en otro restaurante: vive en `sessionStorage` y se vacía (junto con el comensal) al abrir una sesión distinta | `carritoStore.ts`, `sessionStore.ts` (`openSession`) |
| **B-114** | Si el nombre ya existe en la mesa, aparece "¿Sos vos? Recuperar mi nombre": pide el PIN de la mesa y la persona vuelve con su nombre (en vez de inventar otro y quedar duplicada en "Por consumo") | `ElegirNombrePage.tsx`, `comensalStore.ts` (`reclamarComensal`) |
| **B-115** | "Pagar la cuenta" muestra una fila por variante (la hamburguesa con queso y la que no, por separado, con "Sin Cebolla · Con Queso Extra, 1" debajo), usa la cantidad vigente y no lista lo cancelado: el subtotal ya coincide con las filas y con "Total a pagar". **Solo aritmética de la pantalla; no se tocó nada de Mercado Pago** | `utils/cuentaDeLaMesa.ts` (nuevo), `PagarPage.tsx` |
| **B-124** | "Por consumo" (Etiquetar y el mensaje para dividir) cuenta la cantidad vigente y no incluye platos cancelados | `hooks/useEtiquetado.ts` (usa `lineasQueSeCobran`) |
| **B-126** | Etiquetar: un toque en un chip ya no recarga la pantalla entera (de 11 pedidos a la API a 1) y, si el servidor rechaza, se ve el motivo | `useEtiquetado.ts` (`cargar(false)`, solo refresca las etiquetas de ese plato), `EtiquetarPedidosPage.tsx` |
| **B-132** | Sin conexión se lee "No pudimos conectarnos…" en vez de "Failed to fetch"; un 500 dice "Hubo un problema de nuestro lado"; un 400 sin cuerpo, "Algún dato no es válido". El carrito, si se corta la respuesta de un pedido, dice "No pudimos confirmar si tu pedido llegó. Mirá en «Mis pedidos» antes de volver a enviarlo" (**es lo único que se hizo por B-112**). Tope de largo en el nombre (40), la nota (500) y la búsqueda (60): ya no dice "revisá tu conexión" con una búsqueda larga. Un 503 con un texto pensado para la persona (por ejemplo el de Mercado Pago) se conserva tal cual | `services/errorDeRed.ts` (nuevo), `services/api.ts` (`mensajeDelRechazo`), `CarritoPage.tsx`, `ItemDetailPage.tsx`, `DiscoveryPage.tsx`, `ElegirNombrePage.tsx` |
| **B-133** | En "Mis pedidos" el resumen de cada pedido ya no se corta con "…": baja de línea | `MisPedidosPage.tsx` |
| **B-135** | Pedir con la mesa ya cerrada (400 "Sesión no activa") avisa como un cierre y la persona sale de ahí | `services/api.ts` |
| **B-139** | Un ingrediente que se puede quitar y agregar ya no admite las dos cosas a la vez (el backend rechazaba el pedido entero): tocar una desmarca la otra | `ItemDetailPage.tsx` |
| **B-140** | El botón del carrito deja lugar abajo y no tapa el "+" del último plato | `MenuView.tsx` |
| **B-141** | Al volver del carrito con "Seguir pidiendo" la carta ya no parpadea con un spinner de pantalla completa | `CarritoPage.tsx` (`actualizarMenu`) |

### web-staff (mozo y cocina)

| ID | Qué cambia para quien usa la app | Cómo |
|---|---|---|
| **B-116** | Si falla "Atendido" o "Entregado", la tarjeta se queda y se dice que no se pudo (antes desaparecía y la mesa seguía esperando). Si el servidor dice que ya estaba resuelto (400, 404 o 409 "cambió mientras tanto"), sí se saca | `MozoPanel.tsx`, `utils/yaResuelto.ts` (nuevo) |
| **B-117** | En el celular, Pedidos muestra una columna por vez con pestañas Pendiente / En preparación / Listo (con su contador, manejables con las flechas, Inicio y Fin) y el encabezado se compacta ("Actualizar" queda como ícono): ya no se desborda | `pages/mozo/PedidosPage.tsx`, `components/PageHeader.tsx`, `hooks/useEsPantallaChica.ts` (nuevo) |
| **B-119** | Si falla la carga, el panel del mozo, Pagos e Historial lo dicen y ofrecen "Reintentar" (antes decían "Sin alertas", "Sin mesas activas", "No hay sesiones") | `MozoPanel.tsx`, `PagosMozo.tsx`, `HistorialPage.tsx` |
| **B-127** | Los minutos de espera y el aviso de urgencia avanzan solos (un latido cada 30 s) en cocina, Pedidos y el panel del mozo | `CocinaPage.tsx`, `PedidosPage.tsx`, `MozoPanel.tsx` |
| **B-128** | Los avisos de llamados también suenan y se ven en Pagos y Caja | `App.tsx` (`ConAvisos`) |
| **B-129** | El detalle de una mesa no puede mostrar los pedidos de otra si la respuesta llega tarde | `MesasPage.tsx` |
| **B-130** | Si falla "Listo", "En preparación" o "Entregar", se dice y la tarjeta vuelve a su lugar (en cocina, Pedidos del mozo y, abajo, Pedidos del gerente) | `CocinaPage.tsx`, `PedidosPage.tsx` |
| **B-142** | Editar o anular un pedido pendiente ya no hace sonar la cocina ni le muestra un "Anulado" de un pedido que nunca vio | `CocinaPage.tsx` (`pedidosRef`) |
| **B-143** | "Tomar pedido" ofrece los platos con descuento que no tienen categoría (chip y sección "Descuentos", como en la carta del comensal) y deja editar desde la comanda uno agregado desde "Recomendados" o "Descuentos" | `TomaPedidosPage.tsx`, `services/api.ts` |
| **B-144** | Si el menú no carga, lo dice y deja reintentar (antes, "Sin ítems encontrados"); la flecha atrás con platos en la comanda pregunta antes de vaciarla, con una confirmación de la app ("¿Salir de la comanda?", con el estilo de "¿Eliminar mesa?") y no con el cuadro del navegador | `TomaPedidosPage.tsx`, `@menyu/ui/confirmar` (nuevo, compartido con web-admin) |
| **B-146** | "Actualizar" en Caja ya no desarma la pantalla: lo escrito en el cierre, un movimiento o la reasignación se conserva; si la lectura falla, avisa que lo que se ve puede estar desactualizado | `CajaPage.tsx`, `TurnoAbierto.tsx`, `MovimientosDelTurno.tsx` |
| **B-147** | Cambiar rápido de período en el Historial no deja los datos del anterior | `HistorialPage.tsx` |

### web-admin

| ID | Qué cambia para quien usa la app | Cómo |
|---|---|---|
| **B-121** | "Imprimir QR" ya no abre una pestaña en blanco: imprime una **tarjeta de 8 × 11 cm** con "Mesa N" arriba, el QR y debajo "PIN: xxxx", desde un iframe escondido (el diálogo de impresión de siempre; sin pestañas que el navegador pueda bloquear). Está en Mesas y en la vista del gerente | `utils/imprimirQr.ts` (nuevo), `tables/TablesPage.tsx`, `gerente/GerenceMesasPage.tsx` |
| **B-122** | "Regenerar QR" pide confirmación ("El QR que está impreso en la mesa va a dejar de servir… El PIN no cambia"), igual que "Eliminar mesa" | las dos mismas pantallas |
| **B-123** | Si no se puede cargar el contexto (la API caída), se ve "No pudimos cargar tus restaurantes" con "Reintentar" (que conserva el restaurante que se había elegido en web-auth) en lugar de "Sin restaurante" y "No hay platos"; con un 403 dice que la cuenta no tiene acceso; un 401 sigue resolviéndolo la capa de la API. Una recarga que falla cuando ya había datos no tapa la pantalla | `store/contextStore.ts` (`errorDeCarga`, `reintentarContexto`), `components/shell/Shell.tsx`, `AdminLayout.tsx` |
| **B-134** | En el celular, la grilla de Mesas pasa a tarjetas enteras (1 columna en 390 px, 2 en tablet, 3 como siempre en escritorio) y el Dashboard apila "Ventas por hora" y "Top 5 del día". **El ícono de cada KPI se oculta por debajo de 640 px** (pisaba el número): es decorativo, pero es un cambio visual a confirmar | `TablesPage.tsx`, `dashboard/DashboardPage.tsx` |
| **B-143 / B-144** | Lo mismo que en el mozo, en "Tomar pedido" del gerente | `gerente/TomaPedidosPage.tsx` |
| **B-130** | Pedidos del gerente: si falla avanzar o entregar, se dice | `gerente/PedidosPage.tsx` |
| **B-148** | Invitar personal: el email y el nombre se mandan sin espacios de más, un email sin forma de email se rechaza con un mensaje claro, y el modal no se cierra (fondo, X ni "Cancelar") mientras dice "Enviando…" | `mozos/MozosPage.tsx` |
| **B-150** | Si falla el cambio del modo de acceso (Abierto / Seguro), vuelve atrás y dice "No se pudo guardar el cambio" | `TablesPage.tsx` (`ModalConfig`) |

### web-auth

| ID | Qué cambia para quien usa la app | Cómo |
|---|---|---|
| **B-151** | Recargar `/restablecer-contrasena` (o abrirla sin link) dice "Abrí el link del mail" con "Pedir un link nuevo" en lugar de "Este link ya no sirve" | `DefinirContrasenaPage.tsx` |

## Lo que se dejó anotado

| ID | Por qué no se corrigió |
|---|---|
| **B-112** | **No resuelto, por decisión del equipo.** Si se pierde la respuesta de un pedido y la persona lo reenvía igual, la cocina lo recibe dos veces. Lo que sí se hizo: el carrito, ante un error de red, avisa que no se sabe si el pedido llegó y manda a mirar "Mis pedidos" antes de reenviar (**B-132**). La solución de fondo (una clave contra duplicados con una columna nueva en `pedido`) sigue sin hacerse. |
| **B-118** | La cocina puede no sonar hasta que alguien toca la pantalla (política de audio del navegador). Decisión: no es importante. |
| **B-120** | La impresora USB de cocina no se reconecta ni avisa. **No se tocó** (necesita una impresora real para probarse). |
| **B-125** | Un extra con "Cant. mín." de 1 o más no baja a 0 tras agregarlo: es el diseño (según el equipo, lo que se vio eran ingredientes agregables con mínimo, que no bajan de ese mínimo). |
| **B-131** | Partes iguales: la pantalla y el mensaje pueden dar montos distintos si ya se pagó una parte. Es aritmética del flujo de pago (de Coty y Lautaro). |
| **B-136** | Probable (depende de perder la respuesta al guardar el nombre del anfitrión). Sin reproducir. |
| **B-137** | Al volver atrás se pierden la búsqueda de Discovery y los filtros de la carta. Decisión: no se hace. |
| **B-138** | Los botones de pago quedan bloqueados al volver de Mercado Pago con "atrás": es parte del pago (de Coty y Lautaro). |
| **B-144 (en parte)** | Tocar una mesa libre la abre y queda abierta y vacía si se vuelve sin pedir: se deja como está. Y el "atrás" del **navegador** (no la flecha de la pantalla) sigue vaciando la comanda sin preguntar. |
| **B-145** | Editar un pedido con el modal abierto pisa la edición de otro mozo (manda cantidades absolutas). Probable, sin reproducir. |
| **B-149** | "Imprimir comanda", "Cobrar mesa" y "Ver todo" no hacen nada: **no se tocan** (decisión del equipo). |
| **B-152** | En escritorio, la carta y Discovery usan solo la mitad izquierda: es una app pensada para el celular. |
| **B-117 (Cocina)** | En un celular de 360 px la pantalla de Cocina sigue apretada (dos columnas angostas y 12 px de desborde en el encabezado). La decisión de las pestañas fue para Pedidos del mozo; Cocina es una pantalla de tablet o monitor y no se tocó. |

## Para tener en cuenta al publicar

- **No hay cambios de base de datos ni de backend.** Cada frontend se publica solo; no hace falta un orden.
- **B-113:** el carrito de quien tenía platos sin enviar guardados en el navegador (antes en `localStorage`) no se migra: la próxima vez empieza vacío. Es lo que corresponde, pero conviene saberlo si se prueba con una sesión vieja.
- **B-121 y el tamaño de papel:** la tarjeta pide una página de 8 × 11 cm (`@page`). Con "Guardar como PDF" sale de ese tamaño; en una impresora de oficina, según el navegador y el driver, sale chica en una hoja A4 o se ajusta al papel que ofrezca: **conviene probarla con la impresora real** y un celular real para el QR (la verificación fue en Edge, con un PDF de 8 × 11 cm).
- **B-134:** el ícono de los KPI del Dashboard desaparece en celulares (< 640 px). Si se prefiere conservarlo, la alternativa es apilar las tarjetas en una columna.
- **B-127:** los latidos (30 s) refrescan la pantalla sin pedir datos nuevos: solo recalculan los minutos.
- **Salir de "Tomar pedido" con platos cargados** (mozo y gerente) pregunta con `ConfirmarAccion`, un diálogo compartido nuevo en `packages/ui/src/confirmar/` (subpath `@menyu/ui/confirmar`): con el estilo de las confirmaciones de web-admin, `role="alertdialog"`, el foco arranca en "Seguir pidiendo" (el botón seguro), Tab no sale del diálogo, Escape y tocar el fondo se arrepienten y el foco vuelve al botón que lo abrió. Está probado en celular y escritorio. **"Cerrar la sesión de Mesa N" del mozo (`MesasPage.tsx`) sigue usando el `window.confirm` del navegador** (no es de esta tanda): se puede pasar al mismo diálogo.

## Lo que encontró la revisión independiente (`revisor`)

Aprobada con observaciones, sin bloqueantes. Se corrigió, con su test (verificado que falla sin el arreglo):

- **El 409 "El pedido cambió mientras tanto" no se tomaba como "ya resuelto"** (B-116/B-130, media): cuando dos personas tocaban el mismo pedido a la vez, la tarjeta volvía a su estado viejo con un "No se pudo…" y el tablero no se releía. Ahora el 409 se trata como el 400 y el 404 (web-staff y Pedidos del gerente).
- **El carrito podía quedar con precios viejos** (B-141): si se estaba mirando la carta de otro restaurante desde Discovery, "Seguir pidiendo" ya no pedía la carta de la mesa. Ahora el carrito la pide si la que está cargada es de otro local.
- **Cocina: un pedido anulado podía no tacharse** (B-142): si llegaban pegados "pedido nuevo" y su anulación, la anulación se ignoraba. Ahora el registro se actualiza en el mismo aviso.
- **Reintentar el contexto de web-admin** (B-123) podía abrir otro restaurante que el elegido: ahora conserva la preferencia de web-auth. Y un 403 ya no dice "revisá tu conexión".
- **Los 503 con texto propio** (por ejemplo "No se pudo renovar la conexión con Mercado Pago") se conservan en web-cliente: el cambio de B-132 los tapaba con el texto genérico. No toca el flujo de pago, solo lo que se lee.
- **Accesibilidad de lo nuevo:** las pestañas del mozo ahora están enlazadas con su panel (`aria-controls`, `tabpanel`), entran al orden del teclado de a una y se mueven con las flechas; los avisos de error de Pedidos y de Cocina se anuncian (`role="alert"`); y el error del campo del PIN al recuperar el nombre está enlazado con el campo (`aria-invalid`, `aria-describedby`).

Quedó anotado, sin corregir:

- **El PIN de la mesa va impreso en la tarjeta del QR (B-121), y el mismo PIN sirve para recuperar un nombre (B-114).** Cualquiera sentado en la mesa podría tomar el nombre de otro comensal (etiquetar o pagar a su nombre). El backend limita los intentos. El PIN en la tarjeta fue un pedido expreso del equipo; conviene que lo sepan.
- **La tarjeta se imprime desde un iframe sin `sandbox`.** Con el escape de todo lo que se interpola no se puede inyectar nada (hay un test de inyección); un `sandbox` sumaría una defensa, pero puede interferir con el diálogo de impresión según el navegador, así que no se agregó sin poder probarlo en todos. En Safari, Firefox y iOS imprimir desde un iframe escondido a veces imprime la página de afuera: **probar a mano**.
- **B-134** (grilla de Mesas y Dashboard) no tiene test automático: es un tema de estilos y se verificó en Edge. **B-140** se prueba mirando el estilo en línea.
- **B-143/B-144, la parte de "tocar una mesa libre la abre"**: sigue como estaba (ver arriba).
- Cambió el relleno inferior de la carta del comensal (siempre 88 px, B-140): es chico y evita que el botón del carrito tape el último plato, pero es un ajuste visual que no se había pedido.

## Cómo se verificó

- **Tests de cada app**: ver abajo; tsc y eslint (`--max-warnings 0`) sin errores en las cuatro. Cada arreglo tiene su test, que se escribió para fallar con el comportamiento anterior.
- **Edge contra el entorno descartable** (Postgres propio, Supabase falso, backend real y las cuatro apps con Vite; nada de staging ni producción), repitiendo los mismos recorridos de la detección:
  - **web-cliente:** B-113 (el carrito de un local ya no aparece en el otro), B-115 (una fila por variante, y el subtotal coincide con el total antes y después de cancelar un plato), B-126 (un toque en un chip hace 2 pedidos a la API, antes 11), B-132 (el pedido cuya respuesta se perdió dice "No pudimos confirmar si tu pedido llegó…"), B-135 (pedir con la mesa cerrada) y B-114 (nombre repetido → "¿Sos vos?" → PIN malo da el error del servidor → PIN bueno vuelve al menú de la mesa).
  - **web-staff:** B-116/B-119/B-130 con el servidor devolviendo 500 (el panel del mozo, Pagos e Historial dicen que no pudieron cargar y ofrecen "Reintentar"; cocina dice "No se pudo marcar el pedido como listo"), B-117 a 360 px (sin desborde; las pestañas se mueven con las flechas) y B-128 (el aviso "Llamado al mozo" aparece en Pagos y en Caja).
  - **web-admin:** B-121 (la tarjeta se ve como 8 × 11 cm, con "Mesa 99", el QR y "PIN: 9998", y el PDF sale de ese tamaño), B-122 (el token solo cambia al confirmar), B-123 (con la API caída aparece el aviso y "Reintentar" recupera), B-134 (sin desborde a 360, 390, 820 y 1280 px; la grilla de Mesas queda en 3 columnas a 1280) y B-150.
  - Solo con tests, sin repetirlo en el navegador: B-124, B-127, B-129, B-133, B-139 a B-148 y B-151.
- **No se probó:** una impresora real, un celular real, Safari, ni la cámara del escáner (como en la detección). **B-120** no se tocó y queda sin probar.

## Resultado de las pruebas

| App | Archivos de test | Tests | tsc y eslint (`--max-warnings 0`) |
|---|---|---|---|
| web-cliente | 74 | 1441 | sin errores |
| web-staff | 37 | 872 | sin errores |
| web-admin | 62 | 1274 | sin errores |
| web-auth | 11 | 113 | sin errores |
| @menyu/ui | 18 | 171 | — |

- **Cobertura de las líneas y ramas nuevas** (como la cuenta SonarCloud): **97 %** (1148 de 1181 antes de sumar `comensalStore.spec.ts`, que cubre las 6 líneas que faltaban de B-114). Lo que queda sin cubrir son ramas sueltas de condiciones defensivas.
- **Dos archivos de test por corrida fallaron al cargar con `EBUSY`** (OneDrive bloquea un archivo del `node_modules` al azar, también con `lru-cache` en Node 24): cada uno pasó al correrlo solo. No es de la tanda: pasa en cualquier corrida completa en esta carpeta.
- Cada arreglo nuevo de la revisión (409, carrito con la carta de otro local, carrera de cocina) se verificó **quitando el arreglo y viendo fallar su test**.

## Para el commit

`design-lab/` y `resultados/` (sin seguimiento) **no son de esta tanda**: no agregarlos. Los informes 11 y 12 van juntos con los arreglos.
