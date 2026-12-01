import type { Pedido } from '../order.types'
import type { LlamadoMozo } from '../waiter.types'

export interface ServerToClientEvents {
  'order:new': (pedido: Pedido) => void
  'order:updated': (pedido: Pedido) => void
  'waiter:called': (llamado: LlamadoMozo) => void
  'session:closed': (sesionId: string) => void
  /** Otro mozo atendió un llamado: los paneles del salón sacan esa tarjeta. Va solo al salón. */
  'waiter:attended': (data: { llamadoId: string; sesionId: string }) => void
  /** Se abrió una mesa: las pantallas de mesas del salón la muestran ocupada. Va solo al salón. */
  'sesion:abierta': (data: { sesionId: string; mesaId: string }) => void
}

export interface ClientToServerEvents {
  'session:join': (data: { restauranteId: string }) => void
  'waiter:call': (sesionId: string) => void
}
