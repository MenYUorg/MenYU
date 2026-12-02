import { useCallback, useEffect, useState } from 'react'
import { api } from '../services/api'
import { useSessionStore } from '../store/sessionStore'
import { useComensalStore } from '../store/comensalStore'
import { cantidadVigente } from '../utils/estadoDelPedido'
import { lineasQueSeCobran, type PedidoDeLaCuenta } from '../utils/cuentaDeLaMesa'

export interface Comensal {
  id: string
  sesionId: string
  clienteId: string | null
  nombre: string
  esOwner: boolean
  creadoPorComensalId: string | null
  createdAt: string
}

export interface ItemEtiquetado {
  pedidoItemId: string
  nombre: string
  cantidad: number
  precioUnitario: number
  etiquetas: Comensal[]
}

export function useEtiquetado(sesionId: string) {
  const [items, setItems] = useState<ItemEtiquetado[]>([])
  const [comensales, setComensales] = useState<Comensal[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  // `conSpinner: false` es para lo que se hace con la lista a la vista (agregar o borrar un comensal): se vuelve a leer sin
  // reemplazar la pantalla por el spinner (B-126).
  const cargar = useCallback(async (conSpinner: boolean) => {
    // sesionId falsy: el caller lo está usando en modo inerte a propósito
    // (por ejemplo, una pantalla que solo necesita el hook en una de sus ramas),
    // no un error — no hay nada que pedirle al backend.
    if (!sesionId) {
      setLoading(false)
      setError(null)
      return
    }

    const jwt = useSessionStore.getState().jwt
    if (!jwt) {
      setLoading(false)
      setError('No hay sesión activa')
      return
    }

    if (conSpinner) setLoading(true)
    setError(null)

    try {
      const [pedidosRaw, comensalesData] = await Promise.all([
        api.orders.list(jwt),
        api.comensales.listar(jwt, sesionId),
      ])
      // Lo que el mozo canceló o bajó, y los pedidos anulados, no se reparten: se usa la cantidad vigente (B-124)
      const pedidoItems = lineasQueSeCobran(pedidosRaw as PedidoDeLaCuenta[])

      const etiquetasPorItem = await Promise.all(
        pedidoItems.map((pi) => api.comensales.listarEtiquetasDeItem(jwt, sesionId, pi.id)),
      )

      const itemsCombinados: ItemEtiquetado[] = pedidoItems.map((pi, idx) => ({
        pedidoItemId: pi.id,
        nombre: pi.item.nombre,
        cantidad: cantidadVigente(pi),
        precioUnitario: Number(pi.precioUnitario),
        etiquetas: etiquetasPorItem[idx].map((e) => e.comensal),
      }))

      setItems(itemsCombinados)
      setComensales(comensalesData)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Error al cargar el etiquetado')
    } finally {
      setLoading(false)
    }
  }, [sesionId])

  const refetch = useCallback(() => cargar(true), [cargar])

  useEffect(() => {
    void refetch()
  }, [refetch])

  // Después de tocar un chip solo cambian las etiquetas de ese plato: se vuelven a pedir esas, no toda la pantalla (B-126)
  const actualizarEtiquetasDe = useCallback(
    async (jwt: string, pedidoItemId: string) => {
      const etiquetas = await api.comensales.listarEtiquetasDeItem(jwt, sesionId, pedidoItemId)
      setItems((actuales) =>
        actuales.map((i) => (i.pedidoItemId === pedidoItemId ? { ...i, etiquetas: etiquetas.map((e) => e.comensal) } : i)),
      )
    },
    [sesionId],
  )

  const etiquetar = useCallback(
    async (pedidoItemId: string, comensalId: string) => {
      const jwt = useSessionStore.getState().jwt
      if (!jwt) throw new Error('No hay sesión activa')
      await api.comensales.etiquetar(jwt, sesionId, pedidoItemId, comensalId)
      await actualizarEtiquetasDe(jwt, pedidoItemId)
    },
    [sesionId, actualizarEtiquetasDe],
  )

  const desetiquetar = useCallback(
    async (pedidoItemId: string, comensalId: string) => {
      const jwt = useSessionStore.getState().jwt
      if (!jwt) throw new Error('No hay sesión activa')
      await api.comensales.desetiquetar(jwt, sesionId, pedidoItemId, comensalId)
      await actualizarEtiquetasDe(jwt, pedidoItemId)
    },
    [sesionId, actualizarEtiquetasDe],
  )

  const agregarComensal = useCallback(
    async (nombre: string) => {
      const jwt = useSessionStore.getState().jwt
      if (!jwt) throw new Error('No hay sesión activa')
      const comensalIdActual = useComensalStore.getState().comensalId
      await api.comensales.crear(jwt, sesionId, nombre, false, comensalIdActual ?? undefined)
      await cargar(false)
    },
    [sesionId, cargar],
  )

  const borrarComensal = useCallback(
    async (comensalId: string) => {
      const jwt = useSessionStore.getState().jwt
      if (!jwt) throw new Error('No hay sesión activa')
      const comensalIdActual = useComensalStore.getState().comensalId
      if (!comensalIdActual) throw new Error('No se encontró el comensal actual')
      await api.comensales.borrarComensal(jwt, sesionId, comensalId, comensalIdActual)
      await cargar(false)
    },
    [sesionId, cargar],
  )

  return { items, comensales, loading, error, refetch, etiquetar, desetiquetar, agregarComensal, borrarComensal }
}
