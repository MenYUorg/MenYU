# Revisión de bugs — Tanda 4: carta y administración

Rama: `fix/revision-bugs` (al día con `main` en `ed9477e`), 2026-12-01. Estado: **B-61 a B-74 y B-75, B-76, B-77, B-79, B-80, B-82 y B-83 corregidos** (ver [08-correcciones-tanda-4.md](08-correcciones-tanda-4.md)); el resto sigue abierto. Lo que sigue describe el código como estaba antes de corregirlo.

## Cómo se detectó

1. **Prueba por HTTP contra una base descartable.** Altas, ediciones y bajas del panel con casos límite: datos raros, cosas en uso, operaciones simultáneas, reportes con pedidos a la noche y anulados, y lo que queda visible en la carta pública.
2. **Dos revisores** leyeron el código: uno el backend y otro `web-admin`.
3. El ingreso de precios se probó en un navegador (Edge).

Columna **Verificación**: **Ejecución** (reproducido), **Código** (releído por mí), **Reportado** (solo el revisor).

## Lo que salió bien

- Los permisos de los botones del panel coinciden con los del backend.
- Descuentos: redondeo, límites y el rechazo de un precio menor al descuento están bien.
- No se borra un plato ya pedido, ni un ingrediente asociado, ni se quita uno que figura en pedidos viejos.
- Pantalla Asistente, Cajas, Comandas, Turnos, Marca y sucursales y la consola de ROOT: sin hallazgos nuevos importantes.

## Resumen

| ID | Hallazgo | Gravedad | Verificación |
|---|---|---|---|
| B-61 | Un precio escrito con punto de miles se guarda mil veces más barato | Alta | Ejecución (navegador) |
| B-62 | Los reportes suman platos anulados e ignoran las correcciones del mozo | Alta | Ejecución |
| B-63 | "Hoy" y los rangos de fechas se cortan en horario UTC, tres horas antes | Alta | Ejecución (rangos) y código ("hoy") |
| B-64 | Borrar una categoría saca sus platos de la carta y del panel, sin avisar | Alta | Ejecución (carta) y código (panel) |
| B-65 | No se puede borrar un plato que tiene ingredientes o clasificaciones (error 500) | Media | Ejecución |
| B-66 | Los cambios de ingredientes y dietas no se ven al reabrir el plato, y los errores se ocultan | Media | Código |
| B-67 | "Precio extra" y "Máx." se guardan con cada tecla | Media | Código |
| B-68 | Se puede borrar una mesa con gente: desaparece de la grilla y ellos siguen pidiendo | Media | Ejecución |
| B-69 | Con el restaurante dado de baja, una mesa abierta sigue mandando pedidos | Media | Ejecución |
| B-70 | La pantalla Mesas del panel no se actualiza y "Cerrar mesa" puede quedar trabado | Media | Código |
| B-71 | Al cambiar de restaurante, una respuesta atrasada puede mostrar datos del otro | Media | Código |
| B-72 | Los errores de validación se muestran como "Error 400" | Media | Código y ejecución (la respuesta) |
| B-73 | Cada interruptor de un plato reemplaza la carta por "Cargando…" y vuelve arriba | Media | Código |
| B-74 | Al cambiar la foto de un plato puede seguir viéndose la anterior | Media-baja | Código |
| B-75 a B-90 | Menores | Baja | Ver abajo |

## Hallazgos principales

### B-61 · El precio con punto de miles
- **Dónde:** `ItemFormModal.tsx` (`parseFloat` sobre un campo numérico). Lo mismo "Precio extra".
- **Reproducido** en Edge, en español y en inglés: escribir `1.500` guarda **1,5**; `12.000` guarda **12**; `1,500` guarda 1,5. El backend lo acepta y el comensal paga eso.
- **Arreglo propuesto:** un campo que entienda el formato argentino y muestre cuánto se va a guardar.

### B-62 · Reportes con platos anulados
- **Dónde:** `reportes/reportes.service.ts` (las cuatro consultas y el ticket promedio).
- **Reproducido:** en un día con $2.000 de venta (2 unidades), el reporte marca **$20.000**: suma un pedido cancelado de $15.000 y cuenta 5 unidades de un plato que el mozo corrigió a 1. El plato anulado aparece en "más vendidos".
- El resto del sistema cobra `cantidadEditada ?? cantidad` sin cancelados.
- **Hay que decidir:** (a) "ventas" es lo pedido, sin lo anulado y con las correcciones (recomendada); (b) lo efectivamente cobrado (pagos aprobados).

### B-63 · El día se corta a las 21
- **Dónde:** `reportes.service.ts` (`parseRange`), y el mismo patrón en la auditoría (`pedidos.service.ts`), el historial y las sesiones pagadas (`sessions.service.ts`) y los "llamados hoy" del mozo (`mozos.service.ts`).
- **Reproducido:** un pedido del 20 a las 22:30 **no aparece** al consultar el 20 y aparece al consultar el 21 (rotulado "20").
- **Por código:** el Dashboard no manda fechas y el servidor corre en UTC: a las 21:00, en plena cena, "ventas del día" vuelve a cero.
- **Arreglo propuesto:** una sola utilidad que calcule los días en hora de Argentina.

### B-64 · Borrar una categoría
- **Dónde:** `categorias.service.ts` (borra directo; la base deja los platos sin categoría), `AdminMenuPage.tsx` (la confirmación) y `menuStore.ts` (`deleteCategoria`).
- Los platos sin categoría no entran en la carta (salvo recomendados o en oferta). En el panel desaparecen hasta recargar. La confirmación solo pregunta "¿Eliminar categoría?".
- **Hay que decidir:** (a) no permitir borrar una categoría con platos (recomendada, como comandas e ingredientes); (b) permitirlo, avisando cuántos platos dejan de verse.

### B-65 · Borrar un plato con ingredientes
- **Reproducido:** un plato nunca pedido, con un ingrediente y una clasificación, responde **500**. `items.service.ts` (`remove`) no borra antes esas relaciones.
- **Arreglo propuesto:** borrarlas en la misma transacción.

### B-66 · Ingredientes y dietas del formulario
- **Dónde:** `ItemFormModal.tsx` llama a la API sin actualizar la lista y descarta los errores.
- Al crear un plato con ingredientes y reabrirlo, figura sin ellos. Quitar un ingrediente usado en pedidos viejos responde 409, no se avisa y la pantalla igual lo saca. Si en el alta falla uno, el plato queda creado sin él.
- **Arreglo propuesto:** actualizar la lista con la respuesta y mostrar los errores.

### B-67 · Un guardado por tecla
- Escribir "1500" manda cuatro cambios (1, 15, 150, 1500) y recarga la carta de cada comensal cuatro veces. Si llegan desordenados puede quedar guardado un valor intermedio.
- **Arreglo propuesto:** guardar al salir del campo.

### B-68 · Borrar una mesa ocupada
- **Reproducido:** el dueño la borra (204). Los comensales **siguen pidiendo** y la cocina recibe el pedido; la mesa ya no está en la grilla; quien vuelva a escanear el QR recibe 404. Se puede cobrar desde Cobros, que lista las sesiones activas.
- **Arreglo propuesto:** rechazar (409) mientras haya una sesión abierta.

### B-69 · Pedidos con el local dado de baja
- **Reproducido:** con la mesa abierta y el restaurante dado de baja, `POST /orders` y `POST /pedidos` responden **201** (llamar al mozo, 403). El personal ya no tiene acceso: esos pedidos no los ve nadie.
- Puede pasarle a quien ya tenía la carta o el carrito abiertos.
- **Arreglo propuesto:** rechazar los pedidos nuevos; la mesa se puede seguir pagando.

### B-70 · Mesas del panel
- Solo vuelve a consultar las mesas que ya creía ocupadas. Si un mozo cobra, el dueño la sigue viendo ocupada; "Cerrar mesa" responde 404 y la ventana queda abierta sin mensaje (`TablesPage.tsx`; parecido en `GerenceMesasPage.tsx`).

### B-71 · Respuestas atrasadas
- Menú, Mesas, Dashboard, Reportes, Auditoría, Historial y Personal no descartan la respuesta de un restaurante anterior (`menuStore.ts` entre otros). Cajas, Turnos y Asistente sí. Depende de los tiempos de red.

### B-72 · "Error 400"
- `services/api.ts` (`leerError`) solo usa `message` si es un texto; las validaciones del backend mandan una lista. Pasa, por ejemplo, al invitar con un email mal escrito.

### B-73 · "Cargando…" en cada cambio
- `menuStore.updateItem` usa el indicador de carga de toda la página. En una carta larga hay que volver a buscar el plato después de cada interruptor o reordenamiento.

### B-74 · Foto anterior
- La foto se sube siempre a la misma dirección, sin versión (los logos sí la llevan): los celulares pueden seguir mostrando la vieja. Al borrar un plato su foto queda guardada para siempre.

## Menores

| ID | Qué | Verificación |
|---|---|---|
| B-75 | **Error 500 en vez de un mensaje:** carácter nulo en nombres (categoría, plato, ingrediente, mesa, mozo, dirección, clasificación) y en rutas públicas (`/menu/…?buscar=`); `null` en campos obligatorios; números enormes (precio, cantidad, orden); reportes con fecha o `limit` inválidos | Ejecución |
| B-76 | Se aceptan nombres en blanco o de miles de caracteres (categorías, platos, ingredientes, mesas, mozos, marca, restaurante). Una clasificación `"   "` se guarda vacía y es global | Ejecución |
| B-77 | Un ingrediente acepta cantidad mínima mayor que la máxima | Ejecución |
| B-78 | **Dos operaciones a la vez:** se crean mesas con el mismo número (5 de 5); el mismo PIN o la misma clasificación responden 500; cambiar descuento y precio juntos, también | Ejecución |
| B-79 | No se puede borrar la descripción de un plato: queda la anterior | Código |
| B-80 | Un plato sin categoría muestra la primera en el selector, pero guarda "sin categoría" | Código |
| B-81 | Una foto en un formato no admitido (HEIC) o muy pesada falla sin aviso en el alta | Reportado |
| B-82 | Asignar o quitar una mesa a un mozo falla sin mensaje; se puede asignar una mesa borrada | Código y ejecución |
| B-83 | El gráfico del Dashboard solo dibuja de 12 a 22 h; lo vendido fuera de ese horario no se ve | Código |
| B-84 | Reportes e Historial ocultan los errores (datos viejos o "sin sesiones") | Reportado |
| B-85 | Los modales de plato y mesa se cierran al tocar el fondo, aun guardando | Reportado |
| B-86 | "Cerrar mesa" no muestra cuánto quedó sin cobrar | Reportado |
| B-87 | Por la API se puede marcar "libre" una mesa con sesión; las mesas se ordenan 1, 10, 11, 2 | Ejecución (estado) y código |
| B-88 | El dueño puede guardar un identificador de marca con espacios y símbolos (ROOT no lo admite) | Ejecución |
| B-89 | Discovery muestra un restaurante por un plato que no está en su carta | Ejecución |
| B-90 | Cambiar un ingrediente, el asistente o los datos del local no avisa a los comensales conectados (categorías y clasificaciones ya estaban anotadas en la tanda 2) | Código |

## Sin confirmar

- Que "Imprimir QR" abra bien la imagen en todos los navegadores.
- Quitar al último dueño de una marca dada de baja y reactivarla la deja sin dueño (lo permite el plan).

## No se probó

- Las pantallas del panel en un navegador (salvo el campo de precio), la subida de imágenes contra un almacenamiento real y el módulo de pagos.
- No se revisaron en detalle las pantallas de salón del gerente ni la consola de ROOT de cuentas e historial.

## Propuesta de corrección

1. **Primero:** B-61 a B-65 (precio, reportes, categoría y borrado de platos).
2. **Después:** B-66 a B-74.
3. **Menores baratos:** B-75, B-76, B-77, B-79, B-80, B-82, B-83.
4. **Para dejar:** B-86 (diseño) y las ampliaciones de B-78 que requieran cambios de esquema.
