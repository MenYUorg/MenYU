# Revisión de bugs — Correcciones de la tanda 4 (carta y administración)

Rama: `fix/revision-bugs` (sobre `main` en `ed9477e`), 2026-12-01. **Cambios sin commitear.** Los hallazgos están en [07-carta-y-admin.md](07-carta-y-admin.md).

Regla de trabajo: cada arreglo lleva un test que **falla antes y pasa después**.

Decisiones del equipo (2026-12-01): el precio se escribe en formato argentino y se muestra cuánto se va a guardar (**B-61**); "ventas" es lo pedido, sin anulados y con las correcciones del mozo (**B-62**); no se borra una categoría con platos (**B-64**) ni una mesa con una sesión abierta (**B-68**); con el local dado de baja no entran pedidos nuevos y la mesa se puede pagar (**B-69**).

## Qué se corrigió

| ID | Qué cambia para quien usa la app | Cómo |
|---|---|---|
| **B-61** | `12.000` se guarda como doce mil. Debajo del precio dice "Se va a guardar: $12.000"; si no se entiende, cómo escribirlo | `web-admin/src/utils/precio.ts`; el precio extra se lee igual y queda escrito con sus puntos |
| **B-62** | Los reportes no suman lo anulado ni lo cancelado y usan la cantidad corregida | `reportes.service.ts` |
| **B-63** | El día va de medianoche a medianoche de Argentina en reportes, auditoría, historial, mesas pagadas y llamados del mozo | `common/dia-argentino.ts`; los e2e corren en UTC como el servidor |
| **B-64** | "La categoría tiene N platos. Pasalos a otra categoría antes de borrarla." | `categorias.service.ts` |
| **B-65** | Un plato nunca pedido se borra aunque tenga ingredientes, clasificaciones o foto | `items.service.ts` |
| **B-66** | Lo que se cambia en ingredientes y dietas se ve al reabrir el plato; si algo falla se dice qué | `ItemFormModal.tsx`, `menuStore.ts` |
| **B-67** | "Precio extra" y "Máx." se guardan al salir del campo | `ItemFormModal.tsx` |
| **B-68** | "La mesa tiene gente: cobrala o cerrala antes de borrarla." | `mesas.service.ts`; el panel muestra el motivo |
| **B-69** | Con el local de baja, el comensal recibe "Este restaurante no está disponible" al pedir | `orders.service.ts`, `pedidos.service.ts` |
| **B-70** | La pantalla Mesas se actualiza sola cada 30 s; si cerrar una mesa falla, se avisa | `TablesPage.tsx`, `GerenceMesasPage.tsx` |
| **B-71** | Al cambiar de restaurante o de período no aparecen datos del anterior | La pantalla se monta de nuevo por restaurante; la tienda del menú y los períodos descartan respuestas viejas |
| **B-72** | Las validaciones se leen en lugar de "Error 400" | `services/api.ts` |
| **B-73** | Cambiar un plato ya no reemplaza la carta por "Cargando…" | `menuStore.ts` |
| **B-74** | La foto nueva se ve enseguida; al borrar un plato se borra su archivo | `items.service.ts` |
| **B-75** | (Casi sin efecto visible) 400 con un mensaje en lugar de 500 | Validaciones de los DTOs, fechas de los reportes y `common/direccion-sin-caracter-nulo.ts` |
| **B-76** | No se aceptan nombres en blanco ni de miles de caracteres; se guardan sin espacios a los costados | `common/topes-de-la-carta.ts` |
| **B-77** | La cantidad mínima no puede superar a la máxima | `items.service.ts` |
| **B-79** | La descripción de un plato se puede borrar | El panel manda `null` |
| **B-80** | Un plato sin categoría muestra "Sin categoría" | `ItemFormModal.tsx` |
| **B-82** | Si asignar o quitar una mesa a un mozo falla, se ve el motivo; no se asigna una mesa borrada | `mozos.service.ts`, `MozosPage.tsx` |
| **B-83** | El gráfico del Dashboard se estira para mostrar ventas antes de las 12 o después de las 22 | `DashboardPage.tsx` |

No hay cambios de base de datos. El backend y el panel se pueden publicar en cualquier orden.

## Para tener en cuenta al publicar

- **Los reportes van a dar números más bajos** que antes para los mismos días (ya no suman lo anulado) y repartidos distinto entre días (corte a la medianoche de Argentina).
- Un plato, categoría o ingrediente que hoy tenga un nombre más largo que el tope nuevo (120, 80 y 80 caracteres) no se va a poder volver a guardar sin acortarlo.
- Las fotos ya subidas conservan su dirección; la versión aparece al volver a subirlas.

## Revisión independiente

El subagente `revisor` aprobó con observaciones. Qué se hizo con cada una:

| Observación | Resultado |
|---|---|
| Un "Precio extra" o "Máx." mal escrito se descartaba sin aviso al tocar "Guardar" sin salir antes del campo | Corregido: lo escrito queda, se avisa y no se guarda |
| Si ese guardado fallaba justo al tocar "Guardar", el formulario se cerraba sin mostrarlo | Corregido: "Guardar" espera; con el formulario ya cerrado, el aviso va a la pantalla del menú |
| Bloque de error repetido en la vista del gerente | Corregido |
| Algunos mensajes de validación siguen en inglés | Queda: son casos que el panel no llega a producir |
| Crear una categoría o clasificación que el servidor rechaza deja un error sin manejar en la consola (ya existía; el mensaje se ve) | Queda |
| Entre comprobar y borrar (categoría, plato, mesa) podría colarse otra operación | Queda, junto con B-78 |
| El campo de precio conserva el texto de ayuda "0.00" | A decidir |

## Verificación (2026-12-01)

| Chequeo | Resultado |
|---|---|
| `pnpm typecheck` | Pasa (10 paquetes) |
| `pnpm lint` | Pasa (9 tareas) |
| Integración (e2e contra Postgres descartable, por carpetas) | 26 suites y 356 tests |
| Unitarias del backend (en UTC, por carpetas) | 3.234 pasan y 36 saltados; las 8 agregadas después pasan en sus módulos |
| web-admin | 1.186 tests |
| Cobertura de las líneas y ramas nuevas (como la mide SonarCloud) | 95 % |

web-cliente, web-staff, web-auth y los paquetes compartidos no cambiaron. En esta máquina algunas suites fallan al azar por el bloqueo de OneDrive; repetidas, pasan.

**No se probó en un navegador.** Falta, en staging:
1. Cargar un plato escribiendo `12.000` y `1.500,50`; mirar la carta del comensal.
2. Ingredientes: cambiar "Precio extra" y tocar "Guardar cambios" sin salir antes del campo; reabrir el plato.
3. Abrir los reportes después de las 21 h y comparar con lo cobrado.
4. Intentar borrar una categoría con platos y una mesa ocupada.
5. Cambiar de restaurante con la pantalla Menú cargando.

## Lo que quedó anotado

B-78 (dos operaciones a la vez), B-81 y B-84 a B-90. B-86 es de diseño.
