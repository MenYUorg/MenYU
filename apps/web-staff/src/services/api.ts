import { irAlLogin, renovarSesion, tokenDeAcceso, urlDeLaApi } from '@menyu/auth-client'
import type {
  AbrirTurnoBody,
  AperturaDeTurno,
  AsignacionDeMesa,
  CajaDelRestaurante,
  CajasAbiertas,
  CerrarTurnoBody,
  CierreDeTurno,
  Comanda,
  EstadoPedido,
  Mesa,
  MovimientoRegistrado,
  PreparacionDeTurno,
  RegistrarMovimientoBody,
  ResumenDeTurno,
  SesionHistorial,
  TurnoActual,
  TurnoDetalle,
  TurnoReasignado,
} from '@menyu/types'

// ── Base fetch ────────────────────────────────────────────────────────────────

export class ApiError extends Error {
  constructor(message: string, public readonly status: number) {
    super(message)
    this.name = 'ApiError'
  }
}

/**
 * Una llamada a la API con el access token de Supabase (docs/auth/specs/auth.md, API). Ante un 401 pide un token nuevo
 * con el refresh token y reintenta una sola vez; si no se pudo, vuelve a web-auth. No usa localStorage: el token sale
 * de la cookie de dominio compartido en cada llamada, así que un logout hecho en otra app se nota acá.
 */
async function enviar(path: string, opciones: RequestInit, token: string | null): Promise<Response> {
  const headers: Record<string, string> = { ...(opciones.headers as Record<string, string> | undefined) }
  if (token) headers['Authorization'] = `Bearer ${token}`
  return fetch(`${urlDeLaApi()}${path}`, { ...opciones, headers })
}

async function pedir(path: string, opciones: RequestInit): Promise<Response> {
  const res = await enviar(path, opciones, await tokenDeAcceso())
  if (res.status !== 401) return res

  // supabase-js serializa las renovaciones simultáneas con un lock del browser: dos pedidos en paralelo no piden dos.
  const nuevo = await renovarSesion()
  if (!nuevo) {
    irAlLogin()
    throw new ApiError('Sesión expirada', 401)
  }
  return enviar(path, opciones, nuevo)
}

async function authFetch<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = {
    ...(options.headers as Record<string, string> | undefined),
  }
  if (options.body !== undefined && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json'
  }

  const res = await pedir(path, { ...options, headers })

  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as Record<string, unknown>
    throw new ApiError(
      typeof err['message'] === 'string' ? err['message'] : `Error ${res.status}`,
      res.status,
    )
  }

  if (res.status === 204) return undefined as T
  return res.json() as Promise<T>
}

// ── Response types ────────────────────────────────────────────────────────────

export interface IngredienteInfo {
  nombre: string
  esAlergeno: boolean
}

export interface ItemIngredienteRico {
  id: string
  ingredienteId: string
  ingrediente: IngredienteInfo
  esRemovible: boolean
  esAgregable: boolean
  precioExtra: number
  cantidadMax: number
}

export interface ModRico {
  pedidoItemId: string
  itemIngredienteId: string
  accion: string
  cantidad: number
  itemIngrediente?: { ingrediente?: { nombre: string } }
}

export interface ItemPedidoRico {
  id: string
  itemId: string
  cantidad: number
  cantidadEditada: number | null
  precioUnitario: number
  notas: string | null
  comandaId: string | null
  // Cuándo se marcó listo el ítem (null = pendiente): lo marca su comanda, o todo el pedido al cerrarse (#344)
  listoEn: string | null
  item: { nombre: string }
  mods: ModRico[]
}

export interface PedidoRico {
  id: string
  sesionId: string
  mesaId: string
  estado: string
  createdAt: string
  updatedAt: string
  mesa: { numero: string }
  items: ItemPedidoRico[]
  // La sesión del pedido ya tiene un cobro aprobado (GET /api/pedidos)
  pagado?: boolean
}

export interface MenuIngrediente {
  id: string
  ingredienteId: string
  ingrediente: { id: string; nombre: string; esAlergeno: boolean }
  esRemovible: boolean
  esAgregable: boolean
  precioExtra: number
  cantidadMin: number
  cantidadMax: number
}

export interface MenuItem {
  id: string
  nombre: string
  descripcion: string | null
  precioBase: number
  // El backend siempre manda los tres datos del descuento, ya calculados. Son opcionales por si la API
  // todavía no está actualizada: sin ellos el plato se cobra a precioBase.
  precioDescuento?: number | null
  porcentajeDescuento?: number | null
  precioVigente?: number
  imagenUrl: string | null
  disponible: boolean
  ingredientes: MenuIngrediente[]
}

export interface MenuCategoria {
  id: string
  nombre: string
  orden: number
  itemsDirectos: MenuItem[]
}

export interface MenuResponse {
  categorias: MenuCategoria[]
  recomendados: MenuItem[]
  /** Los platos con descuento, también los que no tienen categoría (la carta del comensal los muestra en "Descuentos"). */
  descuentos?: MenuItem[]
  restaurante: { id: string; nombre: string; nombreSeccionRecomendados: string }
}

export interface WaiterCallRico {
  id: string
  sesionId: string
  mozoId: string | null
  estado: string
  motivo: string | null
  createdAt: string
  sesion: {
    mesa: { numero: string }
  }
}

export interface SesionActivaItem {
  id: string
  mesaId: string
  mesaNumero: string
  tiempoTranscurrido: number
  cantidadItems: number
  cantidadPersonas: number
  totalAcumulado: number
  quierePagar: boolean
}

export type { SesionHistorial } from '@menyu/types'

export interface SesionAbierta {
  sesionId: string
  mesaId: string
  restauranteId: string
  codigoSesion: string
  numeroMesa: string
  esNueva: boolean
}

export interface SesionActivaRico {
  sesionId: string
  creadaEn: string
  cantidadClientes: number
  totalAcumulado: number
  llamadoActivo: { id: string; motivo: string } | null
  pedidos: {
    id: string
    estado: string
    createdAt: string
    items: {
      id: string
      cantidad: number
      /** La que corrigió el mozo (0 si anuló el plato); null si no la tocó. Se cobra `cantidadEditada ?? cantidad`. */
      cantidadEditada?: number | null
      precioUnitario: number
      itemNombre: string
      modificaciones: { ingredienteNombre: string; tipo: string }[]
    }[]
  }[]
}

export interface CrearPedidoBody {
  sesionId: string
  mesaId: string
  items: {
    itemId: string
    cantidad: number
    notas?: string
    mods?: { itemIngredienteId: string; accion: string; cantidad: number }[]
  }[]
}

export interface EditarItemBody {
  justificacion: string
  ediciones: { pedidoItemId: string; cantidadNueva: number }[]
}

// ── API ───────────────────────────────────────────────────────────────────────

export const api = {
  cajas: {
    /** Las cajas abiertas del turno abierto (#359), para elegir en cuál se cobra. Vacío = no hay un turno abierto. */
    abiertas: (restauranteId: string) =>
      authFetch<CajasAbiertas>(`/cajas/abiertas?restauranteId=${encodeURIComponent(restauranteId)}`),

    /** Todas las cajas del restaurante, activas y dadas de baja, por nombre: para elegir con cuáles se abre el turno. */
    todas: (restauranteId: string) =>
      authFetch<CajaDelRestaurante[]>(`/cajas?restauranteId=${encodeURIComponent(restauranteId)}`),
  },

  turnos: {
    /** El turno abierto del restaurante; `turno` en `null` si no hay uno (#359). */
    actual: (restauranteId: string) =>
      authFetch<TurnoActual>(`/turnos/actual?restauranteId=${encodeURIComponent(restauranteId)}`),

    /** Los mozos, las mesas y la precarga de asignaciones: para abrir el turno o reasignar sus mesas. */
    preparacion: (restauranteId: string) =>
      authFetch<PreparacionDeTurno>(`/turnos/preparacion?restauranteId=${encodeURIComponent(restauranteId)}`),

    /** Abre el turno. Desde staff `asignaciones` va siempre: es la lista que se ve en pantalla ([] = ninguna). */
    abrir: (body: AbrirTurnoBody) =>
      authFetch<AperturaDeTurno>('/turnos', {
        method: 'POST',
        body: JSON.stringify(body),
      }),

    /** Reemplaza la lista entera de asignaciones de mesas del turno. */
    reasignar: (turnoId: string, asignaciones: AsignacionDeMesa[]) =>
      authFetch<TurnoReasignado>(`/turnos/${encodeURIComponent(turnoId)}/asignaciones`, {
        method: 'PUT',
        body: JSON.stringify({ asignaciones }),
      }),

    /** El turno, abierto o cerrado, con los movimientos de cada caja (del más viejo al más nuevo). */
    detalle: (turnoId: string) =>
      authFetch<TurnoDetalle>(`/turnos/${encodeURIComponent(turnoId)}`),

    /** Registra un ingreso o un egreso en una caja del turno. Quién lo carga lo deduce el backend de la cuenta. */
    registrarMovimiento: (turnoId: string, body: RegistrarMovimientoBody) =>
      authFetch<MovimientoRegistrado>(`/turnos/${encodeURIComponent(turnoId)}/movimientos`, {
        method: 'POST',
        body: JSON.stringify(body),
      }),

    /** Cierra el turno y todas sus cajas con lo declarado en cada una. No se deshace. */
    cerrar: (turnoId: string, body: CerrarTurnoBody) =>
      authFetch<CierreDeTurno>(`/turnos/${encodeURIComponent(turnoId)}/cierre`, {
        method: 'POST',
        body: JSON.stringify(body),
      }),

    /** Lo cobrado en las cajas del turno por método y por mozo, y Mercado Pago aparte (que no entra al arqueo). */
    resumen: (turnoId: string) =>
      authFetch<ResumenDeTurno>(`/turnos/${encodeURIComponent(turnoId)}/resumen`),
  },

  comandas: {
    /** Las comandas del restaurante (cocina, barra...), activas y no: la cocina filtra por las activas. */
    listar: (restauranteId: string) =>
      authFetch<Comanda[]>(`/comandas?restauranteId=${encodeURIComponent(restauranteId)}`),
  },

  mesas: {
    getAll: (restauranteId: string) =>
      authFetch<Mesa[]>(`/mesas?restauranteId=${encodeURIComponent(restauranteId)}`),
  },

  pedidos: {
    getByRestaurante: (restauranteId: string, filtros?: { estado?: EstadoPedido | string }) => {
      const params = new URLSearchParams({ restauranteId })
      if (filtros?.estado) params.set('estado', filtros.estado)
      return authFetch<PedidoRico[]>(`/pedidos?${params.toString()}`)
    },

    // `comandaId` solo con "listo": marca lo pendiente de esa comanda (el backend decide si además cierra el pedido).
    cambiarEstado: (id: string, estado: string, comandaId?: string) =>
      authFetch<PedidoRico>(`/pedidos/${id}/estado`, {
        method: 'PATCH',
        body: JSON.stringify(comandaId === undefined ? { estado } : { estado, comandaId }),
      }),

    crear: (body: CrearPedidoBody) =>
      authFetch<PedidoRico>('/pedidos/staff', {
        method: 'POST',
        body: JSON.stringify(body),
      }),

    editarItem: (pedidoId: string, body: EditarItemBody) =>
      authFetch<PedidoRico>(`/pedidos/${pedidoId}/editar`, {
        method: 'PATCH',
        body: JSON.stringify(body),
      }),
  },

  menu: {
    getByRestaurante: (restauranteId: string) =>
      authFetch<MenuResponse>(`/menu/${encodeURIComponent(restauranteId)}`),
  },

  waiterCalls: {
    getAll: (restauranteId: string) =>
      authFetch<WaiterCallRico[]>(
        `/waiter-calls?restauranteId=${encodeURIComponent(restauranteId)}`,
      ),

    atender: (id: string) =>
      authFetch<{ id: string; estado: string; mozoId: string | null }>(
        `/waiter-calls/${id}/atender`,
        { method: 'PATCH' },
      ),
  },

  sesiones: {
    abrir: (mesaId: string) =>
      authFetch<SesionAbierta>('/sessions/open-staff', {
        method: 'POST',
        body: JSON.stringify({ mesaId }),
      }),

    getActiva: (mesaId: string) =>
      authFetch<SesionActivaRico | null>(`/sessions/mesa/${mesaId}/activa`),

    cerrar: (mesaId: string) =>
      authFetch<{ ok: boolean }>(`/sessions/mesa/${mesaId}/cerrar`, { method: 'POST' }),

    getActivas: (restauranteId: string) =>
      authFetch<SesionActivaItem[]>(`/sessions/activas?restauranteId=${encodeURIComponent(restauranteId)}`),

    /**
     * Quién cobró lo deduce el backend de la cuenta (`common/atribucion-del-cobro.ts`): desde la entrega 4.3 el
     * `mozoId` del body se ignora para un MOZO o JEFE_SALON, y `cobradoPorNombre` le ganaría al nombre del mozo en las
     * sesiones pagadas. Por eso no se mandan desde staff. `cajaId` (el id de la Caja) va solo con dos o más cajas
     * abiertas; con una, el backend la elige (#358). La propina no suma al total de la mesa.
     */
    registrarCobro: (
      sesionId: string,
      body: {
        metodoPago: string
        referenciaExterna?: string
        confirmarCancelacionPagosPendientes?: boolean
        cajaId?: string
        propina?: number
      },
    ) =>
      authFetch<{ ok: boolean }>(`/sessions/${sesionId}/cobro`, {
        method: 'PATCH',
        body: JSON.stringify(body),
      }),

    historial: (restauranteId: string, desde?: string, hasta?: string) => {
      const params = new URLSearchParams({ restauranteId })
      if (desde) params.set('desde', desde)
      if (hasta) params.set('hasta', hasta)
      return authFetch<SesionHistorial[]>(`/sessions/historial?${params.toString()}`)
    },
  },
}
