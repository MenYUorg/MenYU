/**
 * Los topes de un pedido, para que una cantidad absurda o un texto enorme sea un 400 y no un precio descontrolado, un error
 * de la base o un pedido que traba la cocina (B-19 de docs/calidad/revision-bugs). Valen para los dos endpoints que crean
 * pedidos del comensal (`POST /orders` y `POST /pedidos`) y el del salón.
 */
/** Unidades de un mismo plato en una línea del pedido. */
export const CANTIDAD_MAXIMA_POR_LINEA = 99
/** Líneas (platos distintos) en un mismo pedido. */
export const LINEAS_MAXIMAS_POR_PEDIDO = 100
/** Modificaciones de ingredientes en un mismo plato. */
export const MODIFICACIONES_MAXIMAS_POR_LINEA = 30
/** Largo de la nota que el comensal le deja a la cocina. */
export const LARGO_MAXIMO_DE_NOTA = 500
