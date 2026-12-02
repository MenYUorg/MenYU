import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { io, type Socket } from 'socket.io-client'
import type { Mesa } from '@menyu/types'
import { Bell, Clock, DollarSign, DoorOpen, LayoutGrid, ShoppingBag, Users } from 'lucide-react'
import { authDelSocket, usePerfil } from '@menyu/auth-client'
import { urlDelSocket } from '@menyu/ui/socket'
import { useNombreDelRol, useRestauranteId } from '../../store/contextoStore'
import { api } from '../../services/api'
import type { SesionActivaRico, WaiterCallRico } from '../../services/api'
import { PageHeader } from '../../components/PageHeader'
import { AvisoDeMesasFiltradas } from '../../components/AvisoDeMesasFiltradas'
import { useCajasAbiertas } from '../../store/cajasStore'
import { vigilarConexion } from '../../utils/conexion'

function getInitials(name?: string): string {
  if (!name) return '?'
  return name.split(' ').slice(0, 2).map((w) => w[0]).join('').toUpperCase()
}

// ── Bell animation ────────────────────────────────────────────────────────────
if (typeof document !== 'undefined' && !document.getElementById('mp-bell-css')) {
  const s = document.createElement('style')
  s.id = 'mp-bell-css'
  s.textContent = `
    @keyframes mpBell {
      0%,100%{transform:rotate(0)}
      10%,30%,50%,70%{transform:rotate(-18deg)}
      20%,40%,60%,80%{transform:rotate(18deg)}
      90%{transform:rotate(-10deg)}
    }
    .mp-bell{animation:mpBell 1s ease-in-out infinite;transform-origin:50% 0;display:inline-flex}
  `
  document.head.appendChild(s)
}

// ── Palette & WS ──────────────────────────────────────────────────────────────
const C = {
  orange:       '#E8563A',
  navy:         '#2D3561',
  green:        '#16a34a',
  greenBg:      '#f0fdf4',
  greenBadge:   '#dcfce7',
  orangeBg:     '#fff8f6',
  orangeBadge:  '#FDE5DF',
  amber:        '#d97706',
  amberBg:      '#fef3c7',
  border:       '#e5e7eb',
  textSub:      '#6b7280',
  textMuted:    '#9ca3af',
  red:          '#dc2626',
} as const

const WS_URL: string =
  urlDelSocket(import.meta.env.VITE_WS_URL as string | undefined, import.meta.env.VITE_API_URL as string | undefined) ??
  ''

// ── Helpers ───────────────────────────────────────────────────────────────────
function tiempoTranscurrido(creadaEn: string): string {
  const diff = Date.now() - new Date(creadaEn).getTime()
  const h = Math.floor(diff / 3600000)
  const m = Math.floor((diff % 3600000) / 60000)
  return h > 0 ? `${h}h ${m}m` : `${m} min`
}

function estadoBadge(estado: string): { bg: string; color: string; label: string } {
  const MAP: Record<string, { bg: string; color: string; label: string }> = {
    pendiente:      { bg: '#fef9c3', color: '#854d0e', label: '● Pendiente' },
    en_preparacion: { bg: C.orangeBadge, color: C.orange, label: '● En preparación' },
    listo:          { bg: C.greenBadge, color: C.green, label: '● Listo' },
    entregado:      { bg: '#f3f4f6', color: C.textSub, label: '● Entregado' },
  }
  return MAP[estado] ?? MAP['pendiente']
}

// ── MesaTile ──────────────────────────────────────────────────────────────────
function MesaTile({
  mesa, sesion, tieneLlamado, onClick,
}: {
  mesa: Mesa
  sesion: SesionActivaRico | undefined
  tieneLlamado: boolean
  onClick: () => void
}) {
  const ocupada = mesa.estado === 'ocupada'
  const [hov, setHov] = useState(false)

  return (
    <div
      onClick={onClick}
      onMouseEnter={() => setHov(true)}
      onMouseLeave={() => setHov(false)}
      style={{
        background:    ocupada ? C.orangeBg : C.greenBg,
        borderRadius:  16,
        border:        `2px solid ${tieneLlamado ? C.amber : ocupada ? C.orange : C.green}`,
        padding:       20,
        cursor:        'pointer',
        minHeight:     160,
        display:       'flex',
        flexDirection: 'column',
        transition:    'box-shadow 0.2s',
        boxShadow:     hov ? '0 4px 12px rgba(0,0,0,0.08)' : 'none',
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
        <span style={{ fontFamily: 'Montserrat,sans-serif', fontWeight: 800, fontSize: 32, color: C.navy, lineHeight: 1 }}>
          {mesa.numero}
        </span>
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 4 }}>
          {tieneLlamado && (
            <span className="mp-bell"><Bell size={16} color={C.amber} /></span>
          )}
          <span style={{
            background: ocupada ? C.orangeBadge : C.greenBadge,
            color:      ocupada ? C.orange : C.green,
            fontSize: 11, fontWeight: 700, textTransform: 'uppercase',
            padding: '3px 8px', borderRadius: 999, fontFamily: 'Inter,sans-serif',
          }}>
            {ocupada ? 'Ocupada' : 'Libre'}
          </span>
        </div>
      </div>

      {ocupada && sesion ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <Users size={13} color={C.textSub} />
            <span style={{ fontSize: 13, color: C.textSub, fontFamily: 'Inter,sans-serif' }}>
              {sesion.cantidadClientes} {sesion.cantidadClientes === 1 ? 'cliente' : 'clientes'}
            </span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <Clock size={13} color={C.textSub} />
            <span style={{ fontSize: 13, color: C.textSub, fontFamily: 'Inter,sans-serif' }}>
              {tiempoTranscurrido(sesion.creadaEn)}
            </span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <DollarSign size={13} color={C.navy} />
            <span style={{ fontSize: 14, fontWeight: 700, color: C.navy, fontFamily: 'Montserrat,sans-serif' }}>
              ${sesion.totalAcumulado.toLocaleString('es-AR')}
            </span>
          </div>
        </div>
      ) : (
        <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <span style={{ fontSize: 13, color: C.textMuted, fontFamily: 'Inter,sans-serif' }}>
            {ocupada ? 'Cargando...' : 'Mesa disponible'}
          </span>
        </div>
      )}

      {tieneLlamado && (
        <div style={{
          display: 'inline-flex', alignItems: 'center', gap: 5,
          background: C.amberBg, color: C.amber,
          borderRadius: 999, padding: '4px 10px',
          fontSize: 11, fontWeight: 700, fontFamily: 'Inter,sans-serif',
          marginTop: 10, alignSelf: 'flex-start',
        }}>
          <Bell size={11} />
          Llamado al mozo
        </div>
      )}
    </div>
  )
}

// ── PedidoSesionCard ──────────────────────────────────────────────────────────
function PedidoSesionCard({ pedido }: { pedido: SesionActivaRico['pedidos'][0] }) {
  const badge = estadoBadge(pedido.estado)
  const shortId = '#' + pedido.id.slice(0, 6).toUpperCase()
  return (
    <div style={{ background: 'white', border: `1px solid ${C.border}`, borderRadius: 10, padding: 14 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
        <span style={{ fontFamily: 'Montserrat,sans-serif', fontWeight: 700, fontSize: 13, color: C.navy }}>
          {shortId}
        </span>
        <span style={{ background: badge.bg, color: badge.color, fontSize: 11, fontWeight: 600, padding: '2px 8px', borderRadius: 999 }}>
          {badge.label}
        </span>
      </div>
      {pedido.items.map((item) => (
        <div key={item.id} style={{ fontSize: 13, color: '#374151', marginBottom: 2 }}>
          {item.cantidadEditada ?? item.cantidad}× {item.itemNombre}
          {item.modificaciones.length > 0 && (
            <div style={{ paddingLeft: 12 }}>
              {item.modificaciones.map((mod, i) => (
                <div key={i} style={{ fontSize: 11, color: C.textMuted, fontStyle: 'italic' }}>
                  {mod.tipo === 'quitar' || mod.tipo === 'QUITAR'
                    ? `sin ${mod.ingredienteNombre}`
                    : `+ ${mod.ingredienteNombre}`}
                </div>
              ))}
            </div>
          )}
        </div>
      ))}
      <p style={{ fontSize: 11, color: C.textMuted, marginTop: 6 }}>
        {new Date(pedido.createdAt).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' })}
      </p>
    </div>
  )
}

// ── Main ──────────────────────────────────────────────────────────────────────
export function MesasPage() {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const perfil = usePerfil()
  const restauranteId = useRestauranteId()
  const cajas = useCajasAbiertas(restauranteId)
  const nombreMozo = perfil.nombre || perfil.email
  const rolMostrado = useNombreDelRol()

  const [mesas,            setMesas]            = useState<Mesa[]>([])
  const [sesiones,         setSesiones]         = useState<Map<string, SesionActivaRico>>(new Map())
  const [llamados,         setLlamados]         = useState<WaiterCallRico[]>([])
  const [loading,          setLoading]          = useState(false)
  const [error,            setError]            = useState<string | null>(null)
  const [mesaSeleccionada, setMesaSeleccionada] = useState<Mesa | null>(null)
  const [sesionDetalle,    setSesionDetalle]    = useState<SesionActivaRico | null>(null)
  const [loadingSesion,    setLoadingSesion]    = useState(false)
  const [cerrando,         setCerrando]         = useState(false)

  const mesasRef    = useRef<Mesa[]>([])
  const sesionesRef = useRef<Map<string, SesionActivaRico>>(new Map())
  const mesaSeleccionadaRef = useRef<Mesa | null>(null)
  // La mesa que ya se abrió por `?mesaId`: la lista se vuelve a pedir y no tiene que reabrirla después de volver a la grilla
  const mesaDeLaUrlAbierta = useRef<string | null>(null)
  // Cada lectura de las mesas lleva un número: si dos se cruzan, la respuesta de la anterior se descarta
  const ultimaLectura = useRef(0)
  useEffect(() => { mesasRef.current = mesas },       [mesas])
  useEffect(() => { sesionesRef.current = sesiones }, [sesiones])
  useEffect(() => { mesaSeleccionadaRef.current = mesaSeleccionada }, [mesaSeleccionada])

  const cargarSesiones = useCallback(async (ocupadas: Mesa[]) => {
    if (ocupadas.length === 0) return
    const results = await Promise.allSettled(ocupadas.map((m) => api.sesiones.getActiva(m.id)))
    setSesiones((prev) => {
      const next = new Map(prev)
      ocupadas.forEach((m, i) => {
        const r = results[i]
        if (r.status === 'fulfilled' && r.value) next.set(m.id, r.value)
        else if (r.status === 'fulfilled')        next.delete(m.id)
      })
      return next
    })
  }, [])

  const cargarMesas = useCallback(async () => {
    if (!restauranteId) return
    const lectura = ++ultimaLectura.current
    setLoading(true); setError(null)
    try {
      const data = await api.mesas.getAll(restauranteId)
      if (lectura !== ultimaLectura.current) return
      setMesas(data)
      mesasRef.current = data
      await cargarSesiones(data.filter((m) => m.estado === 'ocupada'))
    } catch (e) {
      if (lectura === ultimaLectura.current) setError(e instanceof Error ? e.message : 'Error al cargar mesas')
    } finally {
      if (lectura === ultimaLectura.current) setLoading(false)
    }
  }, [restauranteId, cargarSesiones])

  // Las mesas de nuevo, sin el "Cargando mesas...": para lo que cambia con la pantalla abierta (una mesa que se abre, el sondeo
  // y la vuelta de un corte, B-26 y B-27). Si falla queda lo que se veía y lo reintenta el próximo sondeo.
  const refrescarMesas = useCallback(async () => {
    if (!restauranteId) return
    const lectura = ++ultimaLectura.current
    try {
      const data = await api.mesas.getAll(restauranteId)
      if (lectura !== ultimaLectura.current) return
      setMesas(data)
      mesasRef.current = data
      setError(null)
      const ocupadas = data.filter((m) => m.estado === 'ocupada')
      setSesiones((prev) => new Map([...prev].filter(([mesaId]) => ocupadas.some((m) => m.id === mesaId))))
      // El detalle abierto sigue a su mesa: si cambió de estado, deja de mostrar lo de antes
      const abierta = mesaSeleccionadaRef.current
      const ahora = abierta ? data.find((m) => m.id === abierta.id) : undefined
      if (abierta && ahora && ahora.estado !== abierta.estado) {
        setMesaSeleccionada(ahora)
        setSesionDetalle(null)
        if (ahora.estado === 'ocupada') {
          const detalle = await api.sesiones.getActiva(ahora.id)
          if (mesaSeleccionadaRef.current?.id === ahora.id) setSesionDetalle(detalle)
        }
      }
      await cargarSesiones(ocupadas)
    } catch (e) {
      // Queda lo que se veía; solo si todavía no había nada se dice el error
      if (lectura === ultimaLectura.current && mesasRef.current.length === 0) {
        setError(e instanceof Error ? e.message : 'Error al cargar mesas')
      }
    } finally {
      // Si esta lectura le ganó a la primera, la carga termina acá
      if (lectura === ultimaLectura.current) setLoading(false)
    }
  }, [restauranteId, cargarSesiones])

  const cargarLlamados = useCallback(async () => {
    if (!restauranteId) return
    try {
      const data = await api.waiterCalls.getAll(restauranteId)
      setLlamados(data)
    } catch {
      // silencioso — el badge simplemente no se muestra
    }
  }, [restauranteId])

  useEffect(() => {
    void cargarMesas()
    void cargarLlamados()
  }, [cargarMesas, cargarLlamados])

  // Polling 30s
  useEffect(() => {
    if (!restauranteId) return
    const id = setInterval(() => {
      void refrescarMesas()
      void cargarLlamados()
    }, 30_000)
    return () => clearInterval(id)
  }, [restauranteId, refrescarMesas, cargarLlamados])

  // WebSocket
  useEffect(() => {
    if (!restauranteId) return
    // El token viaja en el handshake (`auth`) y el gateway lo verifica al unirse a la sala.
    const socket: Socket = io(`${WS_URL}/ws`, { transports: ['websocket'], auth: authDelSocket })
    socket.on('connect', () => {
      socket.emit('mozo:join', { restauranteId })
    })
    // Lo que pasó durante un corte no vuelve a llegar: se pide de nuevo
    const dejarDeVigilar = vigilarConexion(socket, () => {
      void refrescarMesas()
      void cargarLlamados()
    })
    socket.on('waiter:called', () => {
      void cargarLlamados()
    })
    socket.on('waiter:attended', () => {
      void cargarLlamados()
    })
    socket.on('sesion:abierta', () => {
      void refrescarMesas()
    })
    const onSesionCerrada = ({ sesionId }: { sesionId: string }) => {
      setMesas((prev) => prev.map((m) => {
        const s = sesionesRef.current.get(m.id)
        return s?.sesionId === sesionId ? { ...m, estado: 'libre' } : m
      }))
      setSesiones((prev) => {
        const next = new Map(prev)
        for (const [mesaId, sesion] of next) {
          if (sesion.sesionId === sesionId) { next.delete(mesaId); break }
        }
        return next
      })
      // Actualización funcional: el handler no depende del detalle abierto, así el socket no se
      // reabre cada vez que cambia y un evento que llega justo después de abrirlo no se pierde.
      setSesionDetalle((actual) => (actual?.sesionId === sesionId ? null : actual))
    }
    socket.on('sesion:cerrada', onSesionCerrada)
    // Cobrar la mesa también la libera, y avisa con otro evento
    socket.on('sesion:cobrada', onSesionCerrada)
    socket.on('session:closed', onSesionCerrada)
    return () => {
      dejarDeVigilar()
      socket.disconnect()
    }
  }, [restauranteId, cargarLlamados, refrescarMesas])

  const mesasConLlamado = useMemo(
    () => new Set(llamados.map((l) => l.sesion.mesa.numero)),
    [llamados],
  )

  // Cada toque lleva un número: la respuesta de una mesa que ya no es la última tocada se descarta (B-129)
  const ultimaSeleccion = useRef(0)

  const handleSeleccionarMesa = async (mesa: Mesa) => {
    const toque = ++ultimaSeleccion.current
    setMesaSeleccionada(mesa)
    setSesionDetalle(null)
    if (mesa.estado === 'ocupada') {
      setLoadingSesion(true)
      try {
        const sesion = await api.sesiones.getActiva(mesa.id)
        if (toque === ultimaSeleccion.current) setSesionDetalle(sesion)
      } catch {
        // sin acceso o sin sesión
      } finally {
        if (toque === ultimaSeleccion.current) setLoadingSesion(false)
      }
    } else {
      setLoadingSesion(false)
    }
  }

  const handleCerrarSesion = async () => {
    if (!mesaSeleccionada || !window.confirm(`¿Cerrar la sesión de Mesa ${mesaSeleccionada.numero}?`)) return
    setCerrando(true)
    try {
      await api.sesiones.cerrar(mesaSeleccionada.id)
      setMesas((prev) => prev.map((m) => m.id === mesaSeleccionada.id ? { ...m, estado: 'libre' } : m))
      setSesiones((prev) => { const next = new Map(prev); next.delete(mesaSeleccionada.id); return next })
      setSesionDetalle(null)
      setMesaSeleccionada(null)
    } catch (e) {
      alert(e instanceof Error ? e.message : 'Error al cerrar sesión')
    } finally {
      setCerrando(false)
    }
  }

  useEffect(() => {
    const mesaIdParam = searchParams.get('mesaId')
    if (!mesaIdParam || mesas.length === 0 || mesaSeleccionada || mesaDeLaUrlAbierta.current === mesaIdParam) return
    const mesa = mesas.find((m) => m.id === mesaIdParam)
    if (!mesa) return
    mesaDeLaUrlAbierta.current = mesaIdParam
    void handleSeleccionarMesa(mesa)
  }, [mesas, searchParams]) // eslint-disable-line react-hooks/exhaustive-deps

  // ── Vista B ──────────────────────────────────────────────────────────────────
  if (mesaSeleccionada) {
    const ocupada = mesaSeleccionada.estado === 'ocupada'

    return (
      <div className="min-h-screen bg-gray-50 flex flex-col">
        <PageHeader
          title={`Mesa ${mesaSeleccionada.numero}`}
          icon={<LayoutGrid size={18} />}
          onBack={() => { setMesaSeleccionada(null); setSesionDetalle(null) }}
          userName={nombreMozo}
          userRole={rolMostrado}
          userInitials={getInitials(nombreMozo)}
        />

        {/* Content */}
        <div style={{ flex: 1, overflowY: 'auto', padding: '20px 20px 120px' }}>
          {ocupada && sesionDetalle ? (
            <>
              {/* Métricas */}
              <div style={{ display: 'flex', gap: 20, marginBottom: 20 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Clock size={15} color={C.textSub} />
                  <span style={{ fontSize: 14, color: '#374151', fontFamily: 'Inter,sans-serif' }}>
                    {tiempoTranscurrido(sesionDetalle.creadaEn)}
                  </span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Users size={15} color={C.textSub} />
                  <span style={{ fontSize: 14, color: '#374151', fontFamily: 'Inter,sans-serif' }}>
                    {sesionDetalle.cantidadClientes} {sesionDetalle.cantidadClientes === 1 ? 'cliente' : 'clientes'}
                  </span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <DollarSign size={15} color={C.navy} />
                  <span style={{ fontSize: 15, fontWeight: 700, color: C.navy, fontFamily: 'Montserrat,sans-serif' }}>
                    ${sesionDetalle.totalAcumulado.toLocaleString('es-AR')}
                  </span>
                </div>
              </div>

              {/* Pedidos */}
              <p style={{ fontFamily: 'Montserrat,sans-serif', fontWeight: 700, fontSize: 15, color: C.navy, margin: '0 0 12px' }}>
                Pedidos de la sesión
              </p>
              {sesionDetalle.pedidos.length === 0 ? (
                <p style={{ fontSize: 13, color: C.textMuted, fontFamily: 'Inter,sans-serif' }}>Sin pedidos aún.</p>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {sesionDetalle.pedidos.map((p) => (
                    <PedidoSesionCard key={p.id} pedido={p} />
                  ))}
                </div>
              )}
            </>
          ) : ocupada && loadingSesion ? (
            <p style={{ fontSize: 13, color: C.textMuted, fontFamily: 'Inter,sans-serif' }}>Cargando sesión...</p>
          ) : ocupada ? (
            <p style={{ fontSize: 13, color: C.textMuted, fontFamily: 'Inter,sans-serif' }}>Sin información de sesión.</p>
          ) : (
            <p style={{ fontSize: 13, color: C.textMuted, fontFamily: 'Inter,sans-serif', textAlign: 'center', padding: '40px 0' }}>
              Mesa disponible
            </p>
          )}
        </div>

        {/* Botones sticky */}
        <div style={{
          position: 'sticky', bottom: 0,
          background: 'white', borderTop: `1px solid ${C.border}`,
          padding: '14px 20px',
          display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10,
        }}>
          <button
            onClick={() => navigate(`/mozo/toma-pedidos?mesaId=${mesaSeleccionada.id}`)}
            style={{
              display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6,
              border: `1px solid ${C.navy}`, background: 'white', color: C.navy,
              borderRadius: 10, padding: 12, fontSize: 13, fontWeight: 600,
              fontFamily: 'Inter,sans-serif', cursor: 'pointer',
            }}
          >
            <ShoppingBag size={18} />
            Tomar pedido
          </button>
          <button
            onClick={() => { void handleCerrarSesion() }}
            disabled={!ocupada || cerrando}
            style={{
              display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6,
              border: 'none',
              background: ocupada ? C.orange : '#d1d5db',
              color: 'white',
              borderRadius: 10, padding: 12, fontSize: 13, fontWeight: 700,
              fontFamily: 'Montserrat,sans-serif',
              cursor: ocupada && !cerrando ? 'pointer' : 'not-allowed',
              opacity: cerrando ? 0.7 : 1,
            }}
          >
            <DoorOpen size={18} />
            {cerrando ? 'Cerrando...' : 'Cerrar sesión'}
          </button>
        </div>
      </div>
    )
  }

  // ── Vista A ──────────────────────────────────────────────────────────────────
  return (
    <div className="min-h-screen bg-gray-50">
      <PageHeader
        title="Mesas"
        icon={<LayoutGrid size={18} />}
        onBack={() => navigate('/mozo')}
        userName={nombreMozo}
        userRole={rolMostrado}
        userInitials={getInitials(nombreMozo)}
      />

      <main style={{ padding: 20 }}>
        <AvisoDeMesasFiltradas cajas={cajas} />
        {error && (
          <p style={{ fontFamily: 'Inter,sans-serif', fontSize: 13, color: C.red, background: '#fef2f2', border: '1px solid #fecaca', borderRadius: 8, padding: '10px 14px', marginBottom: 16 }}>
            {error}
          </p>
        )}

        {loading ? (
          <p style={{ fontFamily: 'Inter,sans-serif', fontSize: 13, color: C.textMuted, textAlign: 'center', paddingTop: 48 }}>
            Cargando mesas...
          </p>
        ) : (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(160px, 1fr))', gap: 14 }}>
            {mesas.map((mesa) => (
              <MesaTile
                key={mesa.id}
                mesa={mesa}
                sesion={sesiones.get(mesa.id)}
                tieneLlamado={mesasConLlamado.has(mesa.numero)}
                onClick={() => void handleSeleccionarMesa(mesa)}
              />
            ))}
            {mesas.length === 0 && !loading && (
              <div style={{ gridColumn: '1/-1', textAlign: 'center', padding: '48px 0' }}>
                <span style={{ fontFamily: 'Inter,sans-serif', fontSize: 14, color: C.textMuted }}>
                  Sin mesas asignadas a este restaurante.
                </span>
              </div>
            )}
          </div>
        )}
      </main>
    </div>
  )
}
