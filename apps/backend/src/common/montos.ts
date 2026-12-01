import { Prisma } from '@prisma/client'

/**
 * Cuentas con plata. Los montos son pesos con a lo sumo dos decimales (`Decimal(10,2)` en la base), así que se suman, se
 * restan y se comparan en CENTAVOS ENTEROS: con `number` en pesos, 2500,15 × 3 da 7500.450000000001, que es más que el
 * 7500,45 que queda guardado en un pago, y una mesa pagada completa no se cierra (B-09 de docs/calidad/revision-bugs).
 *
 * Todo entra y sale en pesos; los centavos enteros quedan adentro de cada función.
 */
export type Monto = number | string | Prisma.Decimal

/** Un monto en pesos, en centavos enteros. */
export function aCentavos(monto: Monto): number {
  return Math.round(Number(monto) * 100)
}

function aPesos(centavos: number): number {
  return centavos / 100
}

/** La suma de los montos, exacta al centavo. */
export function sumarMontos(montos: Iterable<Monto>): number {
  let centavos = 0
  for (const monto of montos) centavos += aCentavos(monto)
  return aPesos(centavos)
}

/** `a - b`, exacto al centavo. */
export function restarMontos(a: Monto, b: Monto): number {
  return aPesos(aCentavos(a) - aCentavos(b))
}

/** `precioUnitario × cantidad` (la cantidad es un entero), exacto al centavo. */
export function importeDeLinea(precioUnitario: Monto, cantidad: number): number {
  return aPesos(aCentavos(precioUnitario) * cantidad)
}

/** Una línea de pedido: el precio con el que se cobra y la cantidad, que el mozo pudo corregir (`cantidadEditada`). */
export interface LineaDeCuenta {
  precioUnitario: Monto
  cantidad: number
  cantidadEditada?: number | null
}

/**
 * El total de una cuenta: cada línea a su precio y a su cantidad VIGENTE (`cantidadEditada` si el mozo la corrigió o la
 * anuló; si no, la original). Es la única fórmula del total de una mesa: los listados, el detalle y el cobro la comparten.
 */
export function totalDeItems(items: Iterable<LineaDeCuenta>): number {
  let centavos = 0
  for (const item of items) centavos += aCentavos(item.precioUnitario) * (item.cantidadEditada ?? item.cantidad)
  return aPesos(centavos)
}
