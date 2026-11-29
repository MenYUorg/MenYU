import { useCallback, useEffect, useState } from 'react'
import type { PagoParaRevision } from '@menyu/types'
import { formatearFechaHoraCompleta, formatearMonto } from '@menyu/ui/caja'
import { api } from '../../../services/api'
import { C, textoAyuda } from '../marca/estilos'
import { bannerError } from '../cajas/estilos'
import { textoDeRevision } from './motivosDeRevision'
import { ResolverRevision } from './ResolverRevision'

type Lectura =
  | { restauranteId: string; estado: 'listo'; pagos: PagoParaRevision[] }
  | { restauranteId: string; estado: 'error' }

const enlaceDeTexto = { background: 'none', border: 'none', padding: 0, color: 'inherit', textDecoration: 'underline', cursor: 'pointer' } as const

/**
 * Los pagos de Mercado Pago que el webhook marcó para revisión (OWNER y GERENTE): una sección plegable arriba de la caja,
 * con el contador. Solo lectura. Sin pagos para revisar no ocupa lugar.
 */
export function PagosParaRevision({ restauranteId }: { restauranteId: string }) {
  const [lectura, setLectura] = useState<Lectura | null>(null)
  const [abierta, setAbierta] = useState(false)
  const [aviso, setAviso] = useState<string | null>(null)

  const leer = useCallback(async () => {
    try {
      const pagos = await api.pagos.paraRevision(restauranteId)
      setLectura({ restauranteId, estado: 'listo', pagos })
    } catch {
      setLectura({ restauranteId, estado: 'error' })
    }
  }, [restauranteId])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- la lectura al cambiar de restaurante
    void leer()
  }, [leer])

  const alResolver = (pagoId: string) => {
    setAviso('Pago marcado como resuelto.')
    setLectura((l) => (l?.estado === 'listo' ? { ...l, pagos: l.pagos.filter((p) => p.pagoId !== pagoId) } : l))
  }
  const alYaResuelto = (mensaje: string) => {
    setAviso(`${mensaje}. Se actualizó la lista.`)
    void leer()
  }

  // Lo de otro restaurante no vale: hasta que llegue la lectura del elegido, no se muestra nada.
  const actual = lectura?.restauranteId === restauranteId ? lectura : null
  if (!actual) return null

  if (actual.estado === 'error') {
    return (
      <div role="alert" style={{ ...bannerError, marginBottom: 20 }}>
        No se pudieron leer los pagos para revisar.{' '}
        <button type="button" onClick={() => void leer()} style={enlaceDeTexto}>Reintentar</button>
      </div>
    )
  }
  if (actual.pagos.length === 0) {
    return aviso ? <div role="status" style={{ ...textoAyuda, marginBottom: 20 }}>{aviso}</div> : null
  }

  const { pagos } = actual
  return (
    <section aria-label="Pagos para revisar" style={{ marginBottom: 24, background: '#FFFBEB', border: '1px solid #FDE68A', borderRadius: 12 }}>
      <button
        type="button"
        aria-expanded={abierta}
        onClick={() => setAbierta((a) => !a)}
        style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 8, padding: '12px 16px', background: 'none', border: 'none', cursor: 'pointer', textAlign: 'left' }}
      >
        <span style={{ fontFamily: 'Montserrat,sans-serif', fontWeight: 700, fontSize: 15, color: C.navy }}>
          {`Para revisar (${pagos.length})`}
        </span>
        <span style={{ ...textoAyuda, flex: 1 }}>Pagos de Mercado Pago que hay que mirar a mano</span>
        <span aria-hidden="true">{abierta ? '▲' : '▼'}</span>
      </button>

      {aviso && <p role="status" style={{ ...textoAyuda, padding: '0 16px 10px' }}>{aviso}</p>}

      {abierta && (
        <ul style={{ listStyle: 'none', margin: 0, padding: '0 16px 16px', display: 'flex', flexDirection: 'column', gap: 10 }}>
          {pagos.map((pago) => {
            const texto = textoDeRevision(pago.motivo)
            return (
              <li key={pago.pagoId} style={{ background: 'white', border: `1px solid ${C.border}`, borderRadius: 10, padding: 14, display: 'flex', flexDirection: 'column', gap: 6 }}>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 12px', alignItems: 'baseline' }}>
                  <strong style={{ fontFamily: 'Montserrat,sans-serif', fontSize: 14, color: C.navy }}>{`Mesa ${pago.mesaNumero}`}</strong>
                  <span style={{ fontFamily: 'Inter,sans-serif', fontWeight: 600, fontSize: 14 }}>{formatearMonto(pago.monto)}</span>
                  <span style={textoAyuda}>{formatearFechaHoraCompleta(pago.fechaCobro ?? pago.creadoEn)}</span>
                  <span style={textoAyuda}>
                    {pago.referenciaExterna ? `Pago de Mercado Pago n.º ${pago.referenciaExterna}` : 'Sin número de pago de Mercado Pago'}
                  </span>
                </div>
                <p style={{ ...textoAyuda, color: C.navy, fontWeight: 600 }}>{texto.titulo}</p>
                <p style={textoAyuda}>{texto.que}</p>
                <p style={{ ...textoAyuda, color: '#374151' }}><strong>Qué hacer: </strong>{texto.hacer}</p>
                <ResolverRevision pagoId={pago.pagoId} restauranteId={restauranteId} onResuelto={() => alResolver(pago.pagoId)} onYaResuelto={alYaResuelto} />
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
