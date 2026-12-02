/**
 * El servidor responde 400, 404 o 409 cuando lo que se quiere hacer ya no corresponde: otro mozo ya atendió el llamado, el
 * pedido ya cambió de estado (dos personas lo tocaron a la vez: 409 "cambió mientras tanto") o ya no existe. La tarjeta sobra y
 * se saca. Cualquier otra falla (sin conexión, un 5xx, un 403) no
 * dice que esté resuelto: la tarjeta se queda y se avisa (B-116, B-130).
 */
export function yaEstabaResuelto(error: unknown): boolean {
  const status = (error as { status?: unknown } | null)?.status
  return status === 400 || status === 404 || status === 409
}
