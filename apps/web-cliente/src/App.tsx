import { useCallback, useEffect, useRef, useState } from 'react'
import { BrowserRouter, Routes, Route, Navigate, useNavigate } from 'react-router-dom'
import { io } from 'socket.io-client'
import { urlDelSocket } from '@menyu/ui/socket'
import { ClienteMenuPage } from './pages/menu/ClienteMenuPage'
import { ItemDetailPage } from './pages/menu/ItemDetailPage'
import { CarritoPage } from './pages/carrito/CarritoPage'
import { PagoExitosoPage } from './pages/pago/PagoExitosoPage'
import { PagoFallidoPage } from './pages/pago/PagoFallidoPage'
import { PagoPendientePage } from './pages/pago/PagoPendientePage'
import { MisPedidosPage } from './pages/pedidos/MisPedidosPage'
import { PagarPage } from './pages/pago/PagarPage'
import { EtiquetarPedidosPage } from './pages/etiquetado/EtiquetarPedidosPage'
import { CantidadComensalesPage } from './pages/dividir/CantidadComensalesPage'
import { MensajePage } from './pages/dividir/MensajePage'
import { DiscoveryPage } from './pages/discovery/DiscoveryPage'
import { ElegirNombrePage } from './pages/entrada/ElegirNombrePage'
import { RestaurantePage } from './pages/restaurante/RestaurantePage'
import { IngresoMesaPage } from './pages/restaurante/IngresoMesaPage'
import { CartaPage } from './pages/carta/CartaPage'
import { RedirigirAWebAuth } from './pages/auth/RedirigirAWebAuth'
import CheckInRedirectPage from './pages/entrada/CheckInRedirectPage'
import { SesionRequiredRoute } from './SesionRequiredRoute'
import { ComensalRequiredRoute } from './ComensalRequiredRoute'
import { useSessionStore } from './store/sessionStore'
import { usePublicMenuStore } from './store/publicMenuStore'
import { GraciasCard } from './components/GraciasCard'
import { Anunciador } from './components/Anunciador'
import { SeguimientoDeRuta } from './components/SeguimientoDeRuta'
import { MesaTerminadaContext } from './hooks/useMesaTerminada'
import { alRechazarElToken, api, ApiError } from './services/api'
import { anunciar } from './utils/anunciador'

const WS_BASE =
  urlDelSocket(import.meta.env.VITE_WS_URL as string | undefined, import.meta.env.VITE_API_URL as string | undefined) ?? ''

function SessionGuard({ children }: { children: React.ReactNode }) {
  const restauranteId = useSessionStore((s) => s.restauranteId)
  const jwt           = useSessionStore((s) => s.jwt)
  const sesionId      = useSessionStore((s) => s.sesionId)
  const clear         = useSessionStore((s) => s.clear)
  const navigate      = useNavigate()
  const [showGracias, setShowGracias] = useState(false)

  // Ref para siempre tener el sesionId actual dentro del handler del socket
  // sin necesidad de recrear el socket cada vez que cambia.
  const sesionIdRef = useRef(sesionId)
  useEffect(() => { sesionIdRef.current = sesionId }, [sesionId])

  // La mesa se pudo cerrar (o el token vencer) sin que llegara el aviso, con el celular desconectado: se pregunta (B-28).
  // Sin respuesta (sin conexión, un error del servidor) no se sabe nada y no se muestra nada.
  const comprobarLaSesion = useCallback(async () => {
    const sid = sesionIdRef.current
    if (!jwt || !sid) return
    let termino: boolean
    try {
      termino = !(await api.sessions.estado(jwt, sid)).activa
    } catch (e) {
      termino = e instanceof ApiError && (e.status === 401 || e.status === 403)
    }
    // La pantalla del pago acreditado ya agradece y despide
    if (termino && sesionIdRef.current === sid && window.location.pathname !== '/pago/exitoso') setShowGracias(true)
  }, [jwt])

  // Lo mismo si un pedido de la mesa vuelve rechazado
  useEffect(
    () => alRechazarElToken((token) => { if (token === jwt) void comprobarLaSesion() }),
    [jwt, comprobarLaSesion],
  )

  useEffect(() => {
    if (!restauranteId) return
    // El JWT de la mesa viaja en el handshake (`auth`) y el gateway lo verifica al unirse a la sala. Con un JWT nuevo
    // (otra mesa del mismo restaurante) se reconecta: socket.io reusa el `auth` en cada reconexión.
    const socket = io(`${WS_BASE}/ws`, { transports: ['websocket'], auth: jwt ? { token: jwt } : {} })
    socket.on('connect', () => {
      socket.emit('session:join', { restauranteId })
      void comprobarLaSesion()
    })
    socket.on('sesion:cerrada', ({ sesionId: sid }: { sesionId: string }) => {
      if (sesionIdRef.current && sid === sesionIdRef.current) setShowGracias(true)
    })
    socket.on('sesion:cobrada', ({ sesionId: sid }: { sesionId: string }) => {
      if (sesionIdRef.current && sid === sesionIdRef.current) setShowGracias(true)
    })
    socket.on('menu:updated', ({ restauranteId: rid }: { restauranteId: string }) => {
      if (rid !== restauranteId) return
      // Se recarga solo, sin que nadie toque nada, y sin sacar la que se está mirando (B-35): cuando llegó el menú nuevo se
      // avisa (y si no llegó, no se dice que se actualizó).
      void usePublicMenuStore.getState().actualizarMenu(rid).then((llego) => {
        if (llego) anunciar('El menú se actualizó')
      })
    })
    return () => { socket.off('sesion:cobrada'); socket.disconnect() }
  }, [restauranteId, jwt, comprobarLaSesion])

  return (
    <>
      {showGracias && (
        <div style={{
          position: 'fixed',
          inset: 0,
          zIndex: 9999,
          background: 'rgba(45, 53, 97, 0.85)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: 24,
        }}>
          <GraciasCard
            comoDialogo
            subtitulo="Su sesión ha sido cerrada. Esperamos verle pronto."
            onSalir={() => { setShowGracias(false); clear(); navigate('/') }}
          />
        </div>
      )}
      {/* Con la tarjeta de gracias abierta (un diálogo de alerta), la pantalla de abajo queda inerte: sin foco ni lectura. */}
      {/* El chat del asistente va en el <body>, fuera de lo inerte: se entera por acá y se cierra (B-102). */}
      <MesaTerminadaContext.Provider value={showGracias}>
        <div inert={showGracias}>{children}</div>
      </MesaTerminadaContext.Provider>
    </>
  )
}

export function App() {
  return (
    <BrowserRouter>
      {/* Desde el arranque, antes de cualquier mensaje: los lectores no leen una región viva recién insertada. */}
      <Anunciador />
      <SeguimientoDeRuta />
      <SessionGuard>
        <Routes>
          <Route path="/" element={<DiscoveryPage />} />
          <Route path="/restaurante/:restauranteId" element={<RestaurantePage />} />
          <Route path="/restaurante/:restauranteId/mesa" element={<IngresoMesaPage />} />
          {/* La carta en modo vista es pública: no pide sesión de mesa. */}
          <Route path="/restaurante/:restauranteId/carta" element={<CartaPage />} />
          {/* El PIN se pide dentro del restaurante elegido (D12). */}
          <Route path="/ingresar-pin" element={<Navigate to="/" replace />} />
          {/* El login propio se retiró en la Fase 5 de auth: /auth manda a web-auth (ver RedirigirAWebAuth). */}
          <Route path="/auth" element={<RedirigirAWebAuth />} />
          <Route path="/check-in" element={<CheckInRedirectPage />} />

          <Route element={<SesionRequiredRoute />}>
            <Route path="/elegir-nombre" element={<ElegirNombrePage />} />

            <Route element={<ComensalRequiredRoute />}>
              <Route path="/menu" element={<ClienteMenuPage />} />
              <Route path="/menu/:itemId" element={<ItemDetailPage />} />
              <Route path="/carrito" element={<CarritoPage />} />
              <Route path="/pago/exitoso" element={<PagoExitosoPage />} />
              <Route path="/pago/fallido" element={<PagoFallidoPage />} />
              <Route path="/pago/pendiente" element={<PagoPendientePage />} />
              <Route path="/pedidos" element={<MisPedidosPage />} />
              <Route path="/pagar" element={<PagarPage />} />
              <Route path="/etiquetar" element={<EtiquetarPedidosPage />} />
              <Route path="/dividir/cantidad" element={<CantidadComensalesPage />} />
              <Route path="/dividir/mensaje" element={<MensajePage />} />
            </Route>
          </Route>

          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </SessionGuard>
    </BrowserRouter>
  )
}
