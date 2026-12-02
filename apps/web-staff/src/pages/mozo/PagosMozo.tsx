import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { usePerfil } from '@menyu/auth-client'
import { Bell, CreditCard, RefreshCw } from 'lucide-react'
import { api } from '../../services/api'
import type { SesionActivaItem } from '../../services/api'
import { puedeVerCaja, useNombreDelRol, useRestauranteId, useRolesActuales } from '../../store/contextoStore'
import { useCajasAbiertas, useCajasStore } from '../../store/cajasStore'
import * as socketService from '../../services/socket'
import { PageHeader } from '../../components/PageHeader'
import { CobroModal } from '../../components/CobroModal'
import { AvisoDeMesasFiltradas } from '../../components/AvisoDeMesasFiltradas'

function getInitials(name?: string): string {
  if (!name) return '?'
  return name.split(' ').slice(0, 2).map((w) => w[0]).join('').toUpperCase()
}

const C = {
  orange:   '#E8563A',
  navy:     '#2D3561',
  bg:       '#F6F7F9',
  white:    '#FFFFFF',
  border:   '#E6E8EF',
  chipBg:   '#EEF0F8',
  green:    '#1F9D57',
  orangeBg: '#FDF0ED',
  textMut:  '#6B7280',
  red:      '#dc2626',
} as const

function fmtTiempo(min: number): string {
  if (min < 60) return `${min} min`
  return `${Math.floor(min / 60)}h ${min % 60}m`
}

function fmtMoney(n: number): string {
  return '$' + n.toLocaleString('es-AR', { minimumFractionDigits: 0, maximumFractionDigits: 2 })
}

function SesionActivaCard({
  sesion,
  onRegistrar,
  onVerPedidos,
  sinTurno,
}: {
  sesion: SesionActivaItem
  onRegistrar: () => void
  onVerPedidos: () => void
  /** No hay un turno abierto: el cobro no se puede registrar. */
  sinTurno: boolean
}) {
  const { quierePagar } = sesion
  return (
    <div style={{
      background: C.white, borderRadius: 10,
      border: `1px solid ${quierePagar ? C.orange : C.border}`,
      borderLeft: `3px solid ${quierePagar ? C.orange : C.border}`,
      padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 10,
    }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span style={{
            background: C.chipBg, color: C.navy,
            fontFamily: 'Montserrat,sans-serif', fontWeight: 800, fontSize: 13,
            padding: '4px 10px', borderRadius: 6, flexShrink: 0,
          }}>
            {sesion.mesaNumero}
          </span>
          <div>
            <div style={{ fontFamily: 'Montserrat,sans-serif', fontWeight: 700, fontSize: 15, color: C.navy }}>
              Mesa {sesion.mesaNumero}
            </div>
            <div style={{ fontFamily: 'Inter,sans-serif', fontSize: 12, color: C.textMut, marginTop: 1 }}>
              {fmtTiempo(sesion.tiempoTranscurrido)} · {sesion.cantidadItems} ítem{sesion.cantidadItems !== 1 ? 's' : ''} · {sesion.cantidadPersonas} pers.
            </div>
          </div>
        </div>
        {quierePagar && (
          <span style={{
            display: 'flex', alignItems: 'center', gap: 5,
            background: C.orangeBg, color: C.orange,
            fontFamily: 'Inter,sans-serif', fontWeight: 600, fontSize: 11,
            padding: '4px 9px', borderRadius: 20, flexShrink: 0,
          }}>
            <Bell size={12} style={{ animation: 'ring 1.2s ease-in-out infinite' }} />
            Quiere pagar
          </span>
        )}
      </div>

      <div style={{ fontFamily: 'Montserrat,sans-serif', fontWeight: 800, fontSize: 22, color: C.navy, lineHeight: 1 }}>
        {fmtMoney(sesion.totalAcumulado)}
      </div>

      <div style={{ display: 'flex', gap: 8 }}>
        <button
          onClick={onRegistrar}
          disabled={sinTurno}
          style={{
            flex: 1, padding: '9px 0', borderRadius: 8, border: 'none',
            background: sinTurno ? '#d1d5db' : C.orange, color: sinTurno ? '#9ca3af' : C.white,
            fontFamily: 'Montserrat,sans-serif', fontWeight: 700, fontSize: 13,
            cursor: sinTurno ? 'not-allowed' : 'pointer',
          }}
        >
          Registrar pago
        </button>
        <button
          onClick={onVerPedidos}
          style={{
            padding: '9px 14px', borderRadius: 8,
            border: `1.5px solid ${C.navy}`, background: 'transparent', color: C.navy,
            fontFamily: 'Inter,sans-serif', fontSize: 13, cursor: 'pointer',
          }}
        >
          Ver pedidos
        </button>
      </div>
    </div>
  )
}

// ── PagosMozo ─────────────────────────────────────────────────────────────────
export function PagosMozo() {
  const navigate = useNavigate()
  const perfil             = usePerfil()
  const restauranteId      = useRestauranteId()
  const nombreUsuario      = perfil.nombre || perfil.email
  const rolMostrado        = useNombreDelRol()
  // Abrir el turno es del grupo CAJA (#359): el MOZO ve el aviso pero no el enlace.
  const abreTurnos         = puedeVerCaja(useRolesActuales())

  const [sesionesActivas, setSesionesActivas] = useState<SesionActivaItem[]>([])
  const [loadingActivas, setLoadingActivas]   = useState(false)
  // La última carga falló: no es lo mismo que "no hay mesas" (B-119)
  const [falloLaCarga, setFalloLaCarga]       = useState(false)
  const [modalSesion, setModalSesion]         = useState<SesionActivaItem | null>(null)
  const [toast, setToast]                     = useState<string | null>(null)
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Las cajas abiertas las lee solo esta pantalla (al montar y al cambiar de restaurante); el modal las recibe.
  const cajas = useCajasAbiertas(restauranteId)
  const cargarCajas = useCajasStore((st) => st.cargar)
  const sinTurno = cajas !== null && cajas.length === 0

  const fetchActivas = useCallback(async () => {
    if (!restauranteId) return
    setLoadingActivas(true)
    try {
      const data = await api.sesiones.getActivas(restauranteId)
      setSesionesActivas(data)
      setFalloLaCarga(false)
    } catch { setFalloLaCarga(true) }
    finally { setLoadingActivas(false) }
  }, [restauranteId])

  // Al salir, el timer que borra el aviso "Pago registrado" no puede quedar vivo: saltaba con la pantalla ya desmontada.
  useEffect(() => () => { if (toastTimer.current) clearTimeout(toastTimer.current) }, [])

  useEffect(() => { void fetchActivas() }, [fetchActivas])

  useEffect(() => {
    if (!restauranteId) return
    const id = setInterval(() => {
      void fetchActivas()
      void cargarCajas(restauranteId)
    }, 30000)
    return () => clearInterval(id)
  }, [restauranteId, fetchActivas, cargarCajas])

  useEffect(() => {
    if (!restauranteId) return
    socketService.joinRestauranteComoMozo(restauranteId)

    const unsubQuiere = socketService.onSesionQuierePagar((data: { sesionId: string }) => {
      setSesionesActivas((prev) =>
        prev.map((s) =>
          s.id === data.sesionId ? { ...s, quierePagar: true } : s
        )
      )
    })

    // Cobrada o cerrada a mano, la mesa deja de estar pendiente
    const sacar = ({ sesionId }: { sesionId: string }) => setSesionesActivas((prev) => prev.filter((s) => s.id !== sesionId))
    const unsubCobrada = socketService.onSesionCobrada(sacar)
    const unsubCerrada = socketService.onSesionCerrada(sacar)
    const unsubAbierta = socketService.onSesionAbierta(() => { void fetchActivas() })
    // Lo que pasó durante un corte no vuelve a llegar: se pide de nuevo (B-26)
    const unsubReconectado = socketService.onReconectado(() => {
      void fetchActivas()
      void cargarCajas(restauranteId)
    })

    return () => {
      unsubQuiere()
      unsubCobrada()
      unsubCerrada()
      unsubAbierta()
      unsubReconectado()
    }
  }, [restauranteId, fetchActivas, cargarCajas])

  function abrirModal(sesion: SesionActivaItem) {
    if (restauranteId) void cargarCajas(restauranteId)
    setModalSesion(sesion)
  }

  function handleCobroDone(mesaNumero: string) {
    setModalSesion(null)
    void fetchActivas()
    if (toastTimer.current) clearTimeout(toastTimer.current)
    setToast(`Pago registrado · Mesa ${mesaNumero}`)
    toastTimer.current = setTimeout(() => setToast(null), 2500)
  }

  return (
    <div style={{ minHeight: '100vh', background: C.bg, display: 'flex', flexDirection: 'column' }}>
      <PageHeader
        title="Pagos"
        breadcrumb="PANEL › MOZO"
        icon={<CreditCard size={18} />}
        onBack={() => navigate('/mozo')}
        userName={nombreUsuario}
        userRole={rolMostrado}
        userInitials={getInitials(nombreUsuario)}
      />

      <div style={{ flex: 1, padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 40 }}>
          <h2 style={{ fontFamily: 'Montserrat,sans-serif', fontWeight: 700, fontSize: 15, color: C.navy, margin: 0 }}>
            Pendientes de cobro
          </h2>
          {sesionesActivas.length > 0 && (
            <span style={{
              background: C.chipBg, color: C.navy,
              fontFamily: 'Montserrat,sans-serif', fontWeight: 700, fontSize: 12,
              padding: '2px 9px', borderRadius: 20,
            }}>
              {sesionesActivas.length}
            </span>
          )}
        </div>

        <AvisoDeMesasFiltradas cajas={cajas} />

        {sinTurno && (
          <div
            role="alert"
            style={{
              background: C.orangeBg, border: `1px solid ${C.orange}`, borderRadius: 10,
              padding: '12px 16px', fontFamily: 'Inter,sans-serif', fontSize: 13, color: C.navy,
            }}
          >
            No hay un turno abierto: no se pueden registrar pagos hasta que se abra uno.
            {abreTurnos && (
              <>
                {' '}
                <Link to="/mozo/caja" style={{ color: C.orange, fontWeight: 700 }}>Abrir turno</Link>
              </>
            )}
          </div>
        )}

        {falloLaCarga && sesionesActivas.length > 0 && (
          <p role="alert" style={{ fontFamily: 'Inter,sans-serif', fontSize: 12, color: '#DC2626', margin: 0 }}>
            No pudimos actualizar las mesas: lo que ves puede estar desactualizado.
          </p>
        )}

        {loadingActivas && sesionesActivas.length === 0 ? (
          <div style={{ display: 'flex', justifyContent: 'center', padding: 28 }}>
            <RefreshCw size={18} color={C.textMut} style={{ animation: 'spin 0.8s linear infinite' }} />
          </div>
        ) : sesionesActivas.length === 0 && falloLaCarga ? (
          <div role="alert" style={{
            background: C.white, borderRadius: 10, border: `1px solid ${C.border}`,
            padding: '32px 20px', textAlign: 'center',
            fontFamily: 'Inter,sans-serif', fontSize: 13, color: '#DC2626',
          }}>
            No pudimos cargar las mesas para cobrar.
            <div style={{ marginTop: 12 }}>
              <button
                onClick={() => void fetchActivas()}
                style={{
                  background: C.navy, color: 'white', border: 'none', borderRadius: 8, padding: '8px 16px',
                  fontFamily: 'Montserrat,sans-serif', fontWeight: 600, fontSize: 12, cursor: 'pointer',
                }}
              >
                Reintentar
              </button>
            </div>
          </div>
        ) : sesionesActivas.length === 0 ? (
          <div style={{
            background: C.white, borderRadius: 10, border: `1px solid ${C.border}`,
            padding: '32px 20px', textAlign: 'center',
            fontFamily: 'Inter,sans-serif', fontSize: 13, color: C.textMut,
          }}>
            Sin mesas activas
          </div>
        ) : (
          sesionesActivas.map((s) => (
            <SesionActivaCard
              key={s.id}
              sesion={s}
              onRegistrar={() => abrirModal(s)}
              sinTurno={sinTurno}
              onVerPedidos={() => navigate(`/mozo/mesas?mesaId=${s.mesaId}`)}
            />
          ))
        )}
      </div>

      {modalSesion && (
        <CobroModal
          sesion={modalSesion}
          onClose={() => setModalSesion(null)}
          onDone={handleCobroDone}
          cajas={cajas}
          onTurnoCambio={() => { if (restauranteId) void cargarCajas(restauranteId) }}
        />
      )}

      {toast && (
        <div style={{
          position: 'fixed', bottom: 24, right: 24, zIndex: 2000,
          background: C.green, color: 'white',
          fontFamily: 'Inter,sans-serif', fontSize: 13, fontWeight: 600,
          padding: '12px 20px', borderRadius: 10,
          boxShadow: '0 8px 24px rgba(0,0,0,0.18)',
          animation: 'fadeIn 0.2s ease-out',
        }}>
          {toast}
        </div>
      )}

      <style>{`
        @keyframes spin {
          from { transform: rotate(0deg); }
          to   { transform: rotate(360deg); }
        }
        @keyframes ring {
          0%,100% { transform: rotate(0deg); }
          10%     { transform: rotate(18deg); }
          20%     { transform: rotate(-14deg); }
          30%     { transform: rotate(12deg); }
          40%     { transform: rotate(-8deg); }
          50%     { transform: rotate(5deg); }
          65%     { transform: rotate(-3deg); }
          80%     { transform: rotate(2deg); }
        }
        @keyframes fadeIn {
          from { opacity: 0; transform: translateY(8px); }
          to   { opacity: 1; transform: translateY(0); }
        }
      `}</style>
    </div>
  )
}
