/**
 * El pedido de un `order:edited` (o de la respuesta de la edición) aplicado a la lista de un kanban de pedidos (el del mozo y el del gerente).
 *
 * - Sin estado en el tablero (anulado, entregado…): el pedido sale.
 * - Si ya está, se reemplaza por id: dos veces el mismo evento, o el evento y la respuesta HTTP de la propia edición,
 *   dejan una sola tarjeta. Salvo que el que ya está tenga un `updatedAt` más nuevo: un evento o una respuesta atrasados
 *   no hacen retroceder la tarjeta (por ejemplo, de listo a en_preparacion). Con el mismo `updatedAt` se reemplaza: editar
 *   las cantidades de un ítem no toca la fila del pedido, así que su `updatedAt` no cambia y esa es justo la edición.
 * - Si no está, se inserta (el kanban muestra todos los pedidos del restaurante y el payload trae todo lo que usa la tarjeta).
 *
 * El payload de la edición no trae `pagado`: al reemplazar se conserva el que ya tenía el pedido.
 */
export function aplicarPedidoEditado<P extends { id: string; estado: string; updatedAt?: string; pagado?: boolean }>(
  prev: P[],
  pedido: P,
  estadosDelTablero: readonly string[],
): P[] {
  if (!estadosDelTablero.includes(pedido.estado)) return prev.filter((p) => p.id !== pedido.id)
  const idx = prev.findIndex((p) => p.id === pedido.id)
  if (idx === -1) return [pedido, ...prev]
  if (esMasViejo(pedido, prev[idx])) return prev
  const next = [...prev]
  next[idx] = { ...pedido, pagado: pedido.pagado ?? prev[idx].pagado }
  return next
}

/** `true` solo si los dos tienen un `updatedAt` válido y el del primero es anterior. Sin fecha no se inventa nada. */
function esMasViejo(nuevo: { updatedAt?: string }, actual: { updatedAt?: string }): boolean {
  const a = Date.parse(nuevo.updatedAt ?? '')
  const b = Date.parse(actual.updatedAt ?? '')
  return !Number.isNaN(a) && !Number.isNaN(b) && a < b
}
