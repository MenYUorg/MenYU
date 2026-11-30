import { useEffect, useRef, useState } from 'react'
import { io } from 'socket.io-client'
import { urlDelSocket } from '@menyu/ui/socket'
import { api } from '../services/api'
import { useSessionStore } from '../store/sessionStore'
import { anunciar } from '../utils/anunciador'
import { ANUNCIO_DE_LA_EDICION, anuncioDelCambioDeEstado, cambiaronLasCantidades } from '../utils/estadoDelPedido'

export interface PedidoCliente {
  id: string
  sesionId: string
  estado: 'pendiente' | 'en_preparacion' | 'listo' | 'entregado' | 'anulado'
  createdAt: string
  items: Array<{
    id: string
    cantidad: number
    /** La que dejó el mozo si la editó (0 = canceló el plato); null o ausente si no. Se cobra `cantidadEditada ?? cantidad`. */
    cantidadEditada?: number | null
    item: { nombre: string }
  }>
}

const BASE    = (import.meta.env.VITE_API_URL as string) ?? ''
const WS_BASE = urlDelSocket(import.meta.env.VITE_WS_URL as string | undefined, BASE) ?? ''

export function usePedidosCliente() {
  const jwt           = useSessionStore((s) => s.jwt)
  const sesionId      = useSessionStore((s) => s.sesionId)
  const restauranteId = useSessionStore((s) => s.restauranteId)

  const [pedidos, setPedidos] = useState<PedidoCliente[]>([])
  const [loading, setLoading] = useState(true)
  const [error,   setError]   = useState<string | null>(null)

  // Lo último que se mostró, para saber si el pedido que llega por el socket cambió de estado (y no anunciar lo que ya se vio).
  const pedidosMostrados = useRef<PedidoCliente[]>([])
  useEffect(() => { pedidosMostrados.current = pedidos }, [pedidos])

  useEffect(() => {
    if (!jwt) {
      setLoading(false)
      setError('No hay sesión activa')
      return
    }

    setLoading(true)
    setError(null)

    // Con otro token (otra mesa), una respuesta que llega tarde no pisa la lista nueva
    let vigente = true
    const pedir = () => api.orders.list(jwt).then((data) => {
      if (vigente) setPedidos(data as PedidoCliente[])
    })

    pedir()
      .then(() => setLoading(false))
      .catch((e: unknown) => {
        setError(e instanceof Error ? e.message : 'Error al cargar pedidos')
        setLoading(false)
      })

    if (!restauranteId) return

    // El JWT de la mesa viaja en el handshake (`auth`) y el gateway lo verifica al unirse a la sala.
    const socket = io(`${WS_BASE}/ws`, { transports: ['websocket'], auth: { token: jwt } })

    let yaConecto = false
    socket.on('connect', () => {
      socket.emit('session:join', { restauranteId })
      // Al volver de un corte, lo que pasó en el medio no vuelve a llegar. Si falla queda lo que se veía.
      if (yaConecto) pedir().then(() => setError(null)).catch(() => {})
      yaConecto = true
    })

    // Un pedido de la mesa que no estaba (lo hizo otra persona o lo cargó el mozo) se suma al final
    const poner = (pedido: PedidoCliente) =>
      setPedidos((prev) =>
        prev.some((p) => p.id === pedido.id) ? prev.map((p) => (p.id === pedido.id ? pedido : p)) : [...prev, pedido],
      )
    socket.on('order:new', (pedido: PedidoCliente) => {
      if (pedido.sesionId === sesionId) poner(pedido)
    })

    socket.on('order:updated', (pedido: PedidoCliente) => {
      if (pedido.sesionId !== sesionId) return
      // El pedido se actualiza solo, sin que nadie toque nada: si cambió de estado o el mozo le cambió las cantidades, se dice
      // en voz alta (las dos cosas en un solo mensaje, porque un segundo anuncio reemplazaría al primero).
      const anterior = pedidosMostrados.current.find((p) => p.id === pedido.id)
      if (anterior) {
        const anuncios = [
          anterior.estado !== pedido.estado ? anuncioDelCambioDeEstado(pedido.items, pedido.estado) : '',
          cambiaronLasCantidades(anterior.items, pedido.items) ? ANUNCIO_DE_LA_EDICION : '',
        ].filter(Boolean)
        if (anuncios.length > 0) anunciar(anuncios.join('. '))
      }
      poner(pedido)
    })

    return () => {
      vigente = false
      socket.disconnect()
    }
  }, [jwt, sesionId, restauranteId])

  return { pedidos, loading, error }
}
