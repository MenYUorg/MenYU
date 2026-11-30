import type {
  DiscoveryBusquedaResponse,
  DiscoveryResponse,
  DiscoveryRestauranteDetalle,
  MenuPublico,
  PeticionAlAsistente,
} from '@menyu/types'
import { tokenParaAbrirMesa } from '../utils/cuenta'

const BASE = import.meta.env.VITE_API_URL ?? ''

export class ApiError extends Error {
  status: number
  constructor(message: string, status: number) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

const oyentesDelRechazo = new Set<(token: string) => void>()

/** Avisa cuando un pedido con token vuelve con 401 o 403: la app mira si la mesa de ese token sigue abierta (B-28). */
export function alRechazarElToken(oyente: (token: string) => void): () => void {
  oyentesDelRechazo.add(oyente)
  return () => {
    oyentesDelRechazo.delete(oyente)
  }
}

async function req<T>(
  method: string,
  path: string,
  body?: unknown,
  token?: string,
  { avisarElRechazo = true }: { avisarElRechazo?: boolean } = {},
): Promise<T> {
  const headers: Record<string, string> = {}
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  if (token) headers['Authorization'] = `Bearer ${token}`
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  if (!res.ok) {
    if (avisarElRechazo && token && (res.status === 401 || res.status === 403)) oyentesDelRechazo.forEach((oyente) => oyente(token))
    const err = (await res.json().catch(() => ({}))) as Record<string, unknown>
    throw new ApiError(
      typeof err['message'] === 'string' ? err['message'] : `Error ${res.status}`,
      res.status,
    )
  }
  if (res.status === 204) return undefined as T
  return res.json() as Promise<T>
}

export const api = {
  menu: {
    publico: (
      restauranteId: string,
      params?: {
        categoriaId?: string
        buscar?: string
        dieta?: string[]
        evitarAlergenos?: boolean
      },
    ) => {
      const q = new URLSearchParams()
      if (params?.categoriaId) q.set('categoriaId', params.categoriaId)
      if (params?.buscar) q.set('buscar', params.buscar)
      if (params?.evitarAlergenos) q.set('evitarAlergenos', 'true')
      params?.dieta?.forEach((d) => q.append('dieta', d))
      const qs = q.toString()
      return req<MenuPublico>('GET', `/menu/${restauranteId}${qs ? `?${qs}` : ''}`)
    },
  },

  // Públicos: sin token.
  discovery: {
    listar: () => req<DiscoveryResponse>('GET', '/discovery'),
    buscar: (texto: string) =>
      req<DiscoveryBusquedaResponse>('GET', `/discovery/buscar?q=${encodeURIComponent(texto)}`),
    restaurante: (id: string) =>
      req<DiscoveryRestauranteDetalle>('GET', `/discovery/restaurantes/${encodeURIComponent(id)}`),
  },

  sessions: {
    // No avisa el rechazo: es la consulta que se hace al recibir ese aviso.
    estado: (jwt: string, sesionId: string) =>
      req<{ activa: boolean }>('GET', `/sesiones/${sesionId}/estado`, undefined, jwt, { avisarElRechazo: false }),
    // Con una cuenta iniciada se manda su token de Supabase: el servidor registra la mesa a su nombre y no como
    // "Invitado". Sin cuenta, o con un token que ya no sirve, la persona entra como invitada.
    open: async (data: {
      qrToken?: string
      restauranteId?: string
      pin?: string
      codigoSesion?: string
    }) =>
      req<{ sesionId: string; mesaId: string; restauranteId: string; esAnfitrion: boolean; codigoSesion: string; jwt: string; numeroMesa: string; modoSesion: string }>(
        'POST',
        '/sessions/open',
        { tableCode: data.qrToken, restauranteId: data.restauranteId, pin: data.pin, codigoSesion: data.codigoSesion },
        await tokenParaAbrirMesa(),
      ),
  },

  waiterCalls: {
    llamar: (sesionId: string, jwt: string, motivo?: string) =>
      req<{ ok: boolean }>('POST', '/waiter-calls', { sesionId, motivo }, jwt),
  },

  orders: {
    list: (jwt: string) => req<unknown[]>('GET', '/orders', undefined, jwt),
    create: (
      jwt: string,
      items: Array<{
        itemMenuId: string
        cantidad: number
        nota?: string
        modificaciones: Array<{ itemIngredienteId: string; accion: 'agregar' | 'quitar'; cantidad: number }>
      }>,
    ) => req<{ id: string }>('POST', '/orders', { items }, jwt),
  },

  payments: {
    solicitarEfectivo: (jwt: string, sesionId: string) =>
      req<{ pagoId: string; sesionId: string; estado: string }>(
        'POST',
        '/payments/solicitar-efectivo',
        { sesionId },
        jwt,
      ),
    pagarConMercadoPago: (jwt: string, sesionId: string) =>
      req<{ initPoint: string; preferenceId: string }>(
        'POST',
        '/payments/mercadopago/crear-preferencia',
        { sesionId },
        jwt,
      ),
  },

  comensales: {
    crear: (jwt: string, sesionId: string, nombre: string, esOwner: boolean, creadoPorComensalId?: string) =>
      req<{ id: string; sesionId: string; nombre: string; esOwner: boolean; creadoPorComensalId: string | null }>(
        'POST',
        `/sesiones/${sesionId}/comensales`,
        { nombre, esOwner, ...(creadoPorComensalId ? { creadoPorComensalId } : {}) },
        jwt,
      ),
    reclamar: (jwt: string, sesionId: string, nombre: string, pin: string) =>
      req<{
        id: string
        sesionId: string
        clienteId: string | null
        nombre: string
        esOwner: boolean
        createdAt: string
      }>(
        'POST',
        `/sesiones/${sesionId}/comensales/reclamar`,
        { nombre, pin },
        jwt,
      ),
    listar: (jwt: string, sesionId: string) =>
      req<Array<{
        id: string
        sesionId: string
        clienteId: string | null
        nombre: string
        esOwner: boolean
        creadoPorComensalId: string | null
        createdAt: string
      }>>('GET', `/sesiones/${sesionId}/comensales`, undefined, jwt),
    calcularPorConsumo: (jwt: string, sesionId: string) =>
      req<{
        partes: Array<{ comensalId: string; nombre: string; montoCentavos: number; monto: number }>
        huerfanos: {
          items: Array<{ pedidoItemId: string; nombre: string; montoCentavos: number; monto: number }>
          totalCentavos: number
          total: number
        }
      }>('GET', `/sesiones/${sesionId}/comensales/division/por-consumo`, undefined, jwt),
    etiquetar: (jwt: string, sesionId: string, pedidoItemId: string, comensalId: string) =>
      req<{ id: string; pedidoItemId: string; comensalId: string; createdAt: string }>(
        'POST',
        `/sesiones/${sesionId}/comensales/etiquetas`,
        { pedidoItemId, comensalId },
        jwt,
      ),
    desetiquetar: (jwt: string, sesionId: string, pedidoItemId: string, comensalId: string) =>
      req<void>(
        'DELETE',
        `/sesiones/${sesionId}/comensales/etiquetas/${pedidoItemId}/${comensalId}`,
        undefined,
        jwt,
      ),
    listarEtiquetasDeItem: (jwt: string, sesionId: string, pedidoItemId: string) =>
      req<Array<{
        id: string
        pedidoItemId: string
        comensalId: string
        createdAt: string
        comensal: { id: string; sesionId: string; clienteId: string | null; nombre: string; esOwner: boolean; creadoPorComensalId: string | null; createdAt: string }
      }>>('GET', `/sesiones/${sesionId}/comensales/etiquetas/${pedidoItemId}`, undefined, jwt),
    borrarComensal: (jwt: string, sesionId: string, comensalId: string, solicitante: string) =>
      req<{ id: string }>(
        'DELETE',
        `/sesiones/${sesionId}/comensales/${comensalId}?solicitante=${encodeURIComponent(solicitante)}`,
        undefined,
        jwt,
      ),
  },

  sesiones: {
    saldo: (jwt: string, sesionId: string) =>
      req<{ totalSesion: number; totalCobrado: number; saldoPendiente: number }>(
        'GET',
        `/sesiones/${sesionId}/saldo`,
        undefined,
        jwt,
      ),
  },

  // El asistente de la carta (docs/asistente/specs/asistente.md, Fase 6). Responde en streaming (SSE), así que devuelve
  // la respuesta cruda: la lee `components/asistente/streamDelAsistente.ts`. El token de la sesión de mesa es opcional.
  asistente: {
    preguntar: (restauranteId: string, peticion: PeticionAlAsistente, token: string | null, signal?: AbortSignal) => {
      const headers: Record<string, string> = { 'Content-Type': 'application/json', Accept: 'text/event-stream' }
      if (token) headers['Authorization'] = `Bearer ${token}`
      return fetch(`${BASE}/asistente/${encodeURIComponent(restauranteId)}/mensajes`, {
        method: 'POST',
        headers,
        body: JSON.stringify(peticion),
        signal,
      })
    },
  },

  marca: {
    publicas: () =>
      req<Array<{ id: string; nombre: string; restaurantesActivos: number }>>('GET', '/marca/publicas'),
    restaurantes: (marcaId: string) =>
      req<Array<{ id: string; nombre: string; direccion: string | null }>>('GET', `/marca/${marcaId}/restaurantes`),
  },
}
