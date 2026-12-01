import { useCallback, useEffect, useState, type CSSProperties, type ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Modal } from '@menyu/ui'
import type { EstadoConexionMercadoPago } from '@menyu/types'
import { api } from '../../../services/api'
import { useContextStore, useRolActual } from '../../../store/contextStore'
import { C, botonPrimario, botonSecundario, conEstado, tarjeta, textoAyuda } from '../marca/estilos'

type Lectura =
  | { restauranteId: string; estado: 'listo'; datos: EstadoConexionMercadoPago }
  | { restauranteId: string; estado: 'error' }

const CONTENEDOR = 'mx-auto w-full max-w-3xl p-4 md:p-6 space-y-6'

const tituloPagina: CSSProperties = { fontFamily: 'Montserrat, sans-serif', fontWeight: 700, fontSize: 22, color: C.navy, margin: 0, lineHeight: 1.2 }
const subtituloPagina: CSSProperties = { fontFamily: 'Inter, sans-serif', fontSize: 13, color: C.muted, margin: '4px 0 0' }
const bannerError: CSSProperties = { padding: '10px 14px', background: '#fef2f2', border: '1px solid #fecaca', borderRadius: 8, fontFamily: 'Inter, sans-serif', fontSize: 13, color: C.red }
const bannerExito: CSSProperties = { ...bannerError, background: '#f0fdf4', borderColor: '#bbf7d0', color: C.green }

const fecha = (iso: string) => new Date(iso).toLocaleDateString('es-AR', { day: 'numeric', month: 'long', year: 'numeric' })

/** El aviso de la vuelta de Mercado Pago (`?mp=`). Solo valores fijos: la URL nunca trae el mensaje de Mercado Pago. */
function avisoDelResultado(mp: string | null, motivo: string | null): { texto: string; error: boolean } | null {
  if (mp === 'conectado') return { texto: 'Mercado Pago quedó conectado.', error: false }
  if (mp !== 'error') return null
  return motivo === 'cancelado'
    ? { texto: 'Cancelaste la conexión en Mercado Pago. No se cambió nada.', error: true }
    : { texto: 'No se pudo conectar Mercado Pago. Probá de nuevo.', error: true }
}

type Situacion = 'conectada' | 'sinConectar' | 'desconectada'

interface Apariencia {
  fondo: string
  color: string
  /** Texto de la pastilla: más oscuro que `color` porque a 11px necesita contraste 4,5:1. */
  textoPastilla: string
  pastilla: string
  icono: ReactNode
}

const trazo = { fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round' } as const

const APARIENCIA: Record<Situacion, Apariencia> = {
  conectada: {
    fondo: '#dcfce7',
    color: C.green,
    textoPastilla: '#166534',
    pastilla: 'Activa',
    icono: <path d="M5 12.5l4.5 4.5L19 7.5" {...trazo} />,
  },
  sinConectar: {
    fondo: '#f3f4f6',
    color: C.sub,
    textoPastilla: '#4b5563',
    pastilla: 'Inactiva',
    icono: <path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" {...trazo} />,
  },
  desconectada: {
    fondo: '#fee2e2',
    color: C.red,
    textoPastilla: '#b91c1c',
    pastilla: 'Desconectada',
    icono: <path d="M12 8v5M12 16.5v.01M10.3 4.5L3 17.5A2 2 0 0 0 4.7 20.5h14.6A2 2 0 0 0 21 17.5L13.7 4.5a2 2 0 0 0-3.4 0z" {...trazo} />,
  },
}

function textosDe(datos: EstadoConexionMercadoPago): { situacion: Situacion; titulo: string; frase: string } {
  if (datos.conectado) {
    return { situacion: 'conectada', titulo: 'Cuenta conectada', frase: 'Los comensales ya pueden pagar desde la mesa' }
  }
  if (datos.desconectadoEn) {
    return {
      situacion: 'desconectada',
      titulo: `Se desconectó el ${fecha(datos.desconectadoEn)}`,
      frase: 'Mercado Pago rechazó el acceso. Reconectá para volver a cobrar desde la app',
    }
  }
  return { situacion: 'sinConectar', titulo: 'Sin conectar', frase: 'Sin la conexión, en la mesa solo se puede pagar en efectivo' }
}

const botonTexto: CSSProperties = { background: 'none', border: 'none', padding: 0, color: 'inherit', textDecoration: 'underline', cursor: 'pointer' }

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
  const [confirmando, setConfirmando] = useState(false)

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
    void leer()
  }, [leer])

  if (!selectedRestauranteId) {
    return (
      <div className={CONTENEDOR}>
        <div className="flex items-center justify-center h-48 text-gray-400 text-sm">Elegí un restaurante para ver su conexión con Mercado Pago</div>
      </div>
    )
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
      setConfirmando(false)
    }
  }

  const actual = lectura?.restauranteId === selectedRestauranteId ? lectura : null
  const aviso = avisoDelResultado(params.get('mp'), params.get('motivo'))
  const datos = actual?.estado === 'listo' ? actual.datos : null
  const textos = datos ? textosDe(datos) : null
  const apariencia = textos ? APARIENCIA[textos.situacion] : null
  const sinConectar = textos?.situacion === 'sinConectar'

  return (
    <div className={CONTENEDOR}>
      <div>
        <h1 style={tituloPagina}>Mercado Pago</h1>
        <p style={subtituloPagina}>La cuenta donde se acreditan los cobros de las mesas de este restaurante.</p>
      </div>

      {aviso && (
        <div role="status" style={aviso.error ? bannerError : bannerExito}>
          {aviso.texto}
        </div>
      )}
      {errorAlConectar && <div role="alert" style={bannerError}>No se pudo iniciar la conexión con Mercado Pago. Probá de nuevo.</div>}

      <section style={{ ...tarjeta, display: 'flex', flexDirection: 'column', gap: 16 }} aria-label="Estado de la conexión">
        {!actual && <p style={textoAyuda}>Cargando…</p>}
        {actual?.estado === 'error' && (
          <div role="alert" style={bannerError}>
            No se pudo leer el estado de Mercado Pago.{' '}
            <button type="button" onClick={() => void leer()} style={botonTexto}>
              Reintentar
            </button>
          </div>
        )}

        {textos && apariencia && (
          <>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <span
                aria-hidden="true"
                style={{ width: 40, height: 40, borderRadius: 10, background: apariencia.fondo, color: apariencia.color, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}
              >
                <svg width="20" height="20" viewBox="0 0 24 24">{apariencia.icono}</svg>
              </span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <h2 style={{ fontFamily: 'Montserrat, sans-serif', fontWeight: 700, fontSize: 15, color: C.text, margin: 0 }}>{textos.titulo}</h2>
                <p style={{ ...textoAyuda, marginTop: 2 }}>{textos.frase}</p>
              </div>
              <span style={{ fontFamily: 'Inter, sans-serif', fontWeight: 600, fontSize: 11, padding: '3px 10px', borderRadius: 999, background: apariencia.fondo, color: apariencia.textoPastilla, flexShrink: 0 }}>
                {apariencia.pastilla}
              </span>
            </div>

            <div style={{ borderTop: `1px solid ${C.border}`, paddingTop: 16, display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
              <p style={textoAyuda}>
                {[
                  datos?.conectado && 'Se renueva sola.',
                  datos?.conectado && datos.venceEn && `Vence el ${fecha(datos.venceEn)}.`,
                  !puedeConectar && 'Solo el dueño puede conectar o reconectar Mercado Pago.',
                ]
                  .filter(Boolean)
                  .join(' ')}
              </p>
              {puedeConectar &&
                (sinConectar ? (
                  <button type="button" onClick={() => void conectar()} disabled={yendo} style={conEstado(botonPrimario, yendo)}>
                    Conectar Mercado Pago
                  </button>
                ) : (
                  <button type="button" onClick={() => setConfirmando(true)} style={botonSecundario}>
                    Reconectar
                  </button>
                ))}
            </div>
          </>
        )}
      </section>

      <Modal open={confirmando} onClose={() => setConfirmando(false)} title="¿Reconectar Mercado Pago?" size="sm">
        <p style={{ ...textoAyuda, fontSize: 13, color: '#374151' }}>
          Vas a reemplazar la cuenta conectada. Los cobros nuevos van a ir a la cuenta que autorices en Mercado Pago.
        </p>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 20 }}>
          <button type="button" onClick={() => setConfirmando(false)} style={botonSecundario}>
            Cancelar
          </button>
          <button type="button" onClick={() => void conectar()} disabled={yendo} style={conEstado(botonPrimario, yendo)}>
            Reconectar
          </button>
        </div>
      </Modal>
    </div>
  )
}
