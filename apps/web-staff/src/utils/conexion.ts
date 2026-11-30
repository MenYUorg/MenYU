import type { Socket } from 'socket.io-client'
import { create } from 'zustand'

/**
 * El estado del tiempo real de la app (B-26 de docs/calidad/revision-bugs). Socket.io reconecta solo, pero lo que pasó mientras
 * estaba caído se pierde: cada pantalla que mira una conexión pide los datos de nuevo al recuperarla, y mientras alguna está caída
 * se muestra el aviso `AvisoSinConexion`.
 */
interface ConexionStore {
  /** Las conexiones que se cayeron y todavía no volvieron. */
  caidos: ReadonlySet<Socket>
  marcarCaido: (socket: Socket) => void
  marcarConectado: (socket: Socket) => void
}

export const useConexionStore = create<ConexionStore>()((set) => ({
  caidos: new Set(),
  marcarCaido: (socket) => set(({ caidos }) => (caidos.has(socket) ? { caidos } : { caidos: new Set(caidos).add(socket) })),
  marcarConectado: (socket) =>
    set(({ caidos }) => {
      if (!caidos.has(socket)) return { caidos }
      const quedan = new Set(caidos)
      quedan.delete(socket)
      return { caidos: quedan }
    }),
}))

/**
 * Sigue la conexión de un socket: la marca caída o conectada para el aviso, y llama a `alReconectar` cuando vuelve después de un
 * corte (o conecta por primera vez después de haber fallado). Cortarla desde la app (salir de la pantalla, cambiar de
 * restaurante) no es un corte. Devuelve la función que deja de seguirla.
 */
export function vigilarConexion(socket: Socket, alReconectar?: () => void): () => void {
  let seCayo = false
  const cayo = (motivo?: unknown) => {
    if (motivo === 'io client disconnect') return
    seCayo = true
    useConexionStore.getState().marcarCaido(socket)
  }
  const volvio = () => {
    useConexionStore.getState().marcarConectado(socket)
    if (!seCayo) return
    seCayo = false
    alReconectar?.()
  }
  // `connect_error` llega con el error como argumento: nunca es el corte que pide la app
  const falloAlConectar = () => cayo()

  socket.on('disconnect', cayo)
  socket.on('connect_error', falloAlConectar)
  socket.on('connect', volvio)

  return () => {
    socket.off('disconnect', cayo)
    socket.off('connect_error', falloAlConectar)
    socket.off('connect', volvio)
    useConexionStore.getState().marcarConectado(socket)
  }
}
