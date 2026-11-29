import { useCallback, useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import type { EstadoConexionMercadoPago } from '@menyu/types'
import { api } from '../../../services/api'
import { useContextStore, useRolActual } from '../../../store/contextStore'
import { C, botonPrimario, tarjeta, tituloSeccion, textoAyuda } from '../marca/estilos'
import { bannerError, subtituloPagina, tituloPagina } from '../cajas/estilos'

type Lectura =
  | { restauranteId: string; estado: 'listo'; datos: EstadoConexionMercadoPago }
  | { restauranteId: string; estado: 'error' }

const fecha = (iso: string) => new Date(iso).toLocaleDateString('es-AR', { day: 'numeric', month: 'long', year: 'numeric' })

/** El aviso de la vuelta de Mercado Pago (`?mp=`). Solo valores fijos: la URL nunca trae el mensaje de Mercado Pago. */
function avisoDelResultado(mp: string | null, motivo: string | null): { texto: string; error: boolean } | null {
  if (mp === 'conectado') return { texto: 'Mercado Pago quedó conectado.', error: false }
  if (mp !== 'error') return null
  return motivo === 'cancelado'
    ? { texto: 'Cancelaste la conexión en Mercado Pago. No se cambió nada.', error: true }
    : { texto: 'No se pudo conectar Mercado Pago. Probá de nuevo.', error: true }
}

/**
 * La conexión de Mercado Pago del restaurante: si está conectada, hasta cuándo, y el botón para conectar o reconectar.
 * OWNER y GERENTE ven el estado; conectar y reconectar es solo del OWNER (define a qué cuenta va la plata). El botón pide la URL de autorización y navega a Mercado Pago; la vuelta es `?mp=`.
 */
export function MercadoPagoPage() {
  const { selectedRestauranteId } = useContextStore()
  const puedeConectar = useRolActual() === 'OWNER'
  const [params] = useSearchParams()
  const [lectura, setLectura] = useState<Lectura | null>(null)
  const [yendo, setYendo] = useState(false)
  const [errorAlConectar, setErrorAlConectar] = useState(false)

  const leer = useCallback(async () => {
    if (!selectedRestauranteId) return
    try {
      const datos = await api.mercadoPago.estado(selectedRestauranteId)
      setLectura({ restauranteId: selectedRestauranteId, estado: 'listo', datos })
    } catch {
      setLectura({ restauranteId: selectedRestauranteId, estado: 'error' })
    }
  }, [selectedRestauranteId])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- la lectura al cambiar de restaurante
    void leer()
  }, [leer])

  if (!selectedRestauranteId) {
    return <div className="flex items-center justify-center h-48 text-gray-400 text-sm">Elegí un restaurante para ver su conexión con Mercado Pago</div>
  }

  async function conectar() {
    if (!selectedRestauranteId) return
    setYendo(true)
    setErrorAlConectar(false)
    try {
      const { url } = await api.mercadoPago.urlDeConexion(selectedRestauranteId)
      window.location.assign(url)
    } catch {
      setErrorAlConectar(true)
      setYendo(false)
    }
  }

  const actual = lectura?.restauranteId === selectedRestauranteId ? lectura : null
  const aviso = avisoDelResultado(params.get('mp'), params.get('motivo'))
  const datos = actual?.estado === 'listo' ? actual.datos : null

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16, maxWidth: 640 }}>
      <div>
        <h1 style={tituloPagina}>Mercado Pago</h1>
        <p style={subtituloPagina}>La cuenta donde se acreditan los cobros de las mesas de este restaurante.</p>
      </div>

      {aviso && (
        <div role="status" style={aviso.error ? bannerError : { ...bannerError, background: '#f0fdf4', borderColor: '#bbf7d0', color: C.green }}>
          {aviso.texto}
        </div>
      )}
      {errorAlConectar && <div role="alert" style={bannerError}>No se pudo iniciar la conexión con Mercado Pago. Probá de nuevo.</div>}

      <section style={{ ...tarjeta, display: 'flex', flexDirection: 'column', gap: 12 }} aria-label="Estado de la conexión">
        <h2 style={tituloSeccion}>Estado</h2>
        {!actual && <p style={textoAyuda}>Cargando…</p>}
        {actual?.estado === 'error' && (
          <div role="alert" style={bannerError}>
            No se pudo leer el estado de Mercado Pago.{' '}
            <button type="button" onClick={() => void leer()} style={{ background: 'none', border: 'none', padding: 0, color: 'inherit', textDecoration: 'underline', cursor: 'pointer' }}>
              Reintentar
            </button>
          </div>
        )}
        {datos?.conectado && (
          <>
            <p style={{ ...textoAyuda, color: C.green, fontWeight: 600 }}>Conectado</p>
            {datos.venceEn && <p style={textoAyuda}>La conexión vence el {fecha(datos.venceEn)}. Se renueva sola: no hace falta hacer nada.</p>}
          </>
        )}
        {datos && !datos.conectado && !datos.desconectadoEn && (
          <p style={textoAyuda}>Todavía no conectaste Mercado Pago. Sin la conexión, los comensales no pueden pagar desde la app.</p>
        )}
        {datos && !datos.conectado && datos.desconectadoEn && (
          <p style={textoAyuda}>
            <strong>Se desconectó el {fecha(datos.desconectadoEn)}.</strong> Mercado Pago rechazó el acceso (por ejemplo, si se revocó desde la cuenta del vendedor). Reconectá para volver a cobrar desde la app.
          </p>
        )}
        {datos && !puedeConectar && <p style={textoAyuda}>Solo el dueño puede conectar o reconectar Mercado Pago.</p>}
        {datos && puedeConectar && (
          <button type="button" onClick={() => void conectar()} disabled={yendo} style={{ ...botonPrimario, alignSelf: 'flex-start', opacity: yendo ? 0.6 : 1 }}>
            {datos.conectado || datos.desconectadoEn ? 'Reconectar' : 'Conectar'} Mercado Pago
          </button>
        )}
      </section>
    </div>
  )
}
