import { cantidadVigente } from './estadoDelPedido'

// Lo que la mesa tiene que pagar, visto desde los pedidos que devuelve `GET /orders`: lo cancelado no se cobra y lo que el mozo
// bajó cuenta por la cantidad que dejó. Lo usan "Pagar la cuenta" (B-115) y "Por consumo" (B-124); el backend calcula lo mismo
// con `cantidadEditada ?? cantidad` y sin los pedidos anulados.

export interface ModDeLaLinea {
  accion: string
  cantidad: number | string
  itemIngrediente?: { ingrediente?: { nombre?: string } | null } | null
}

export interface LineaDeLaCuenta {
  id: string
  cantidad: number
  cantidadEditada?: number | null
  precioUnitario: number | string
  item: { nombre: string }
  mods?: ModDeLaLinea[]
}

export interface PedidoDeLaCuenta {
  estado?: string
  items: LineaDeLaCuenta[]
}

/** Una fila de la cuenta: el mismo plato, con las mismas modificaciones y al mismo precio. */
export interface FilaDeLaCuenta {
  clave: string
  nombre: string
  /** "Sin Cebolla · Con Queso Extra, 1", o vacío si el plato va como en la carta. */
  modificaciones: string
  precioUnitario: number
  cantidad: number
}

/** Las líneas que se cobran, con su cantidad vigente: sin los platos cancelados ni los pedidos anulados. */
export function lineasQueSeCobran(pedidos: readonly PedidoDeLaCuenta[]): Array<LineaDeLaCuenta & { cantidadVigente: number }> {
  return pedidos
    .filter((p) => p.estado !== 'anulado')
    .flatMap((p) => p.items)
    .map((linea) => ({ ...linea, cantidadVigente: cantidadVigente(linea) }))
    .filter((linea) => linea.cantidadVigente > 0)
}

/** Las modificaciones de una línea, en palabras y en un orden fijo: "Sin Cebolla · Con Queso Extra, 1". */
export function describirModificaciones(mods: readonly ModDeLaLinea[] | undefined): string {
  return [...(mods ?? [])]
    .map((m) => {
      const nombre = m.itemIngrediente?.ingrediente?.nombre ?? (m.accion === 'quitar' ? 'ingrediente' : 'extra')
      return m.accion === 'quitar' ? `Sin ${nombre}` : `Con ${nombre}, ${Number(m.cantidad)}`
    })
    .sort((a, b) => a.localeCompare(b))
    .join(' · ')
}

/** La cuenta en filas: una por plato, con sus modificaciones y su precio; dos hamburguesas distintas no se mezclan (B-115). */
export function filasDeLaCuenta(pedidos: readonly PedidoDeLaCuenta[]): FilaDeLaCuenta[] {
  const filas = new Map<string, FilaDeLaCuenta>()
  for (const linea of lineasQueSeCobran(pedidos)) {
    const modificaciones = describirModificaciones(linea.mods)
    const precioUnitario = Number(linea.precioUnitario)
    const clave = `${linea.item.nombre}|${precioUnitario}|${modificaciones}`
    const fila = filas.get(clave)
    if (fila) fila.cantidad += linea.cantidadVigente
    else filas.set(clave, { clave, nombre: linea.item.nombre, modificaciones, precioUnitario, cantidad: linea.cantidadVigente })
  }
  return [...filas.values()]
}

/** La suma de las filas: lo que dice el subtotal tiene que coincidir con lo que suman sus filas. */
export const subtotalDeLaCuenta = (filas: readonly FilaDeLaCuenta[]): number =>
  filas.reduce((suma, f) => suma + f.precioUnitario * f.cantidad, 0)
