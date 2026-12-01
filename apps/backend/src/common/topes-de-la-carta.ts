/** Largos y valores máximos de lo que se carga en el panel. Holgados: están para que un dato absurdo responda 400. */
export const MAX_NOMBRE_PLATO = 120
export const MAX_DESCRIPCION_PLATO = 2000
export const MAX_NOMBRE_CATEGORIA = 80
export const MAX_NOMBRE_INGREDIENTE = 80
export const MAX_NOMBRE_CLASIFICACION = 60
export const MAX_NOMBRE_SECCION = 60
export const MAX_NUMERO_MESA = 20
export const MAX_NOMBRE_MOZO = 120
export const MAX_TELEFONO = 40
/** En pesos. Por debajo del máximo de la columna, `Decimal(10,2)`. */
export const MAX_PRECIO = 99_999_999
/** Cantidad de un ingrediente en su unidad (columna `Decimal(10,3)`). */
export const MAX_CANTIDAD_INGREDIENTE = 100_000
/** Cuántas unidades de un ingrediente se pueden pedir en un plato. */
export const MAX_UNIDADES_INGREDIENTE = 1000
export const MAX_ORDEN = 100_000
