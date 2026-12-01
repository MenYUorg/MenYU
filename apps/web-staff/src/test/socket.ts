import type { Socket } from 'socket.io-client'

type Oyente = (...datos: unknown[]) => void

/** Un socket de prueba: `llega('evento', …)` dispara lo que se registró con `on`, como si viniera del servidor. */
export function socketDePrueba() {
  const registrados = new Map<string, Oyente[]>()
  const socket = {
    connected: false,
    emit: vi.fn(),
    disconnect: vi.fn(),
    on: vi.fn((evento: string, fn: Oyente) => {
      registrados.set(evento, [...(registrados.get(evento) ?? []), fn])
      return socket
    }),
    off: vi.fn((evento: string, fn?: Oyente) => {
      registrados.set(evento, fn ? (registrados.get(evento) ?? []).filter((f) => f !== fn) : [])
      return socket
    }),
    llega: (evento: string, ...datos: unknown[]) => {
      for (const fn of [...(registrados.get(evento) ?? [])]) fn(...datos)
    },
    oyentes: (evento: string) => registrados.get(evento) ?? [],
  }
  return socket as unknown as Socket & {
    llega: (evento: string, ...datos: unknown[]) => void
    oyentes: (evento: string) => Oyente[]
  }
}
