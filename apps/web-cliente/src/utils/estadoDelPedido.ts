/** Los estados de un pedido, como los llama el backend. */
export type EstadoDelPedido = 'pendiente' | 'en_preparacion' | 'listo' | 'entregado' | 'anulado'

/**
 * Lo que ve (y escucha) el comensal de cada estado. Es el texto del distintivo de "Mis pedidos" y, en minúscula, lo que
 * anuncia el lector cuando cocina cambia el pedido ("Tu pedido de Hamburguesa está listo para servir").
 */
export const TEXTO_DEL_ESTADO: Record<EstadoDelPedido, string> = {
  pendiente: 'Enviado a cocina',
  en_preparacion: 'En preparación',
  listo: 'Listo para servir',
  entregado: 'Entregado',
  anulado: 'Cancelado',
}

/** Cómo se dice el estado en medio de una frase: "Tu pedido de … está {estado}". */
export function estadoEnUnaFrase(estado: EstadoDelPedido): string {
  const texto = TEXTO_DEL_ESTADO[estado]
  // "Enviado a cocina" empieza con mayúscula por ser un título; en la frase va en minúscula.
  return texto.charAt(0).toLowerCase() + texto.slice(1)
}

/**
 * De qué es el pedido, para decirlo en voz alta: un plato por su nombre, dos con "y", y desde tres, el primero y cuántos
 * más ("Hamburguesa y 2 más"). Un pedido sin platos (no debería pasar) es "tu pedido" a secas.
 */
export function platosDelPedido(items: ReadonlyArray<{ item: { nombre: string } }>): string {
  const nombres = items.map((i) => i.item.nombre)
  if (nombres.length === 0) return ''
  if (nombres.length === 1) return nombres[0]
  if (nombres.length === 2) return `${nombres[0]} y ${nombres[1]}`
  return `${nombres[0]} y ${nombres.length - 1} más`
}

/**
 * Una línea de un pedido, con lo que el mozo pudo cambiar: `cantidadEditada` es la cantidad que quedó (0 si canceló el plato) y
 * es `null` o falta si no la tocó. Lo que se cobra es `cantidadEditada ?? cantidad`.
 */
export interface LineaConCantidad {
  id: string
  cantidad: number
  cantidadEditada?: number | null
}

/** La cantidad que se cobra: la que dejó el mozo si la editó (0 si canceló el plato); si no, la original. */
export function cantidadVigente(linea: Pick<LineaConCantidad, 'cantidad' | 'cantidadEditada'>): number {
  return linea.cantidadEditada ?? linea.cantidad
}

function fueEditada(linea: Pick<LineaConCantidad, 'cantidad' | 'cantidadEditada'>): boolean {
  return cantidadVigente(linea) !== linea.cantidad
}

/** Qué le pasó a una línea del pedido: nada, el mozo le bajó la cantidad, o la canceló (la dejó en 0). */
export type TipoDeLinea = 'normal' | 'modificada' | 'cancelada'

export function tipoDeLaLinea(linea: Pick<LineaConCantidad, 'cantidad' | 'cantidadEditada'>): TipoDeLinea {
  if (!fueEditada(linea)) return 'normal'
  return cantidadVigente(linea) === 0 ? 'cancelada' : 'modificada'
}

/** El texto del distintivo de un plato que el mozo cambió. Uno cancelado lleva el del estado: `TEXTO_DEL_ESTADO.anulado`. */
export const TEXTO_DE_LA_LINEA_MODIFICADA = 'Modificado'

/** Si el mozo cambió la cantidad de alguna línea (o la canceló). */
export function hayLineasEditadas(items: ReadonlyArray<Pick<LineaConCantidad, 'cantidad' | 'cantidadEditada'>>): boolean {
  return items.some(fueEditada)
}

/** Si entre dos versiones del mismo pedido cambió la cantidad vigente de alguna línea: eso es una edición del mozo. */
export function cambiaronLasCantidades(antes: ReadonlyArray<LineaConCantidad>, despues: ReadonlyArray<LineaConCantidad>): boolean {
  const vigentesAntes = new Map(antes.map((l) => [l.id, cantidadVigente(l)]))
  return despues.some((l) => vigentesAntes.has(l.id) && vigentesAntes.get(l.id) !== cantidadVigente(l))
}

/** Lo que se anuncia cuando el mozo edita un pedido que se está mirando. */
export const ANUNCIO_DE_LA_EDICION = 'Tu pedido se modificó: revisá las cantidades'

/** La frase que se anuncia cuando cambia el estado de un pedido. */
export function anuncioDelCambioDeEstado(
  items: ReadonlyArray<{ item: { nombre: string } }>,
  estado: EstadoDelPedido,
): string {
  const platos = platosDelPedido(items)
  return `${platos ? `Tu pedido de ${platos}` : 'Tu pedido'} está ${estadoEnUnaFrase(estado)}`
}
