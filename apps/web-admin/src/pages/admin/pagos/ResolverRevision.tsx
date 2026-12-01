import { useState } from 'react'
import { api, ApiError } from '../../../services/api'
import { C, botonPrimario, botonSecundario, textoAyuda } from '../marca/estilos'
import { bannerError } from '../cajas/estilos'

/** El largo máximo de la nota: el mismo que valida el backend (la columna es VARCHAR(500)). */
export const MAX_NOTA_DE_REVISION = 500

interface Props {
  pagoId: string
  restauranteId: string
  /** Se resolvió. */
  onResuelto: () => void
  /** El backend dijo que ya estaba resuelto (409): hay que volver a leer la lista. */
  onYaResuelto: (mensaje: string) => void
}

/**
 * "Marcar como resuelto" de un pago para revisar: pide una nota opcional y lo registra. Solo anota que alguien lo atendió:
 * no devuelve ni mueve plata. Se bloquea mientras envía, para que un doble clic no mande dos pedidos.
 */
export function ResolverRevision({ pagoId, restauranteId, onResuelto, onYaResuelto }: Props) {
  const [abierto, setAbierto] = useState(false)
  const [nota, setNota] = useState('')
  const [enviando, setEnviando] = useState(false)
  const [error, setError] = useState<string | null>(null)

  if (!abierto) {
    return (
      <button type="button" onClick={() => setAbierto(true)} style={{ ...botonSecundario, alignSelf: 'flex-start' }}>
        Marcar como resuelto
      </button>
    )
  }

  async function confirmar() {
    if (enviando) return
    setEnviando(true)
    setError(null)
    try {
      await api.pagos.resolverRevision(pagoId, restauranteId, nota.trim() || undefined)
      onResuelto()
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        onYaResuelto(e.message)
        return
      }
      setError('No se pudo marcar como resuelto. Probá de nuevo.')
      setEnviando(false)
    }
  }

  const idNota = `nota-${pagoId}`
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, borderTop: `1px solid ${C.border}`, paddingTop: 10 }}>
      <p style={textoAyuda}>Esto solo registra que alguien atendió el pago: no devuelve ni mueve plata.</p>
      <label htmlFor={idNota} style={{ ...textoAyuda, fontWeight: 600 }}>Nota (opcional)</label>
      <textarea
        id={idNota}
        value={nota}
        maxLength={MAX_NOTA_DE_REVISION}
        rows={2}
        onChange={(e) => setNota(e.target.value)}
        disabled={enviando}
        style={{ fontFamily: 'Inter,sans-serif', fontSize: 13, padding: 8, border: `1px solid ${C.border}`, borderRadius: 8, resize: 'vertical' }}
      />
      <span style={{ ...textoAyuda, textAlign: 'right' }}>{`${nota.length}/${MAX_NOTA_DE_REVISION}`}</span>
      {error && <div role="alert" style={bannerError}>{error}</div>}
      <div style={{ display: 'flex', gap: 8 }}>
        <button type="button" onClick={() => void confirmar()} disabled={enviando} style={{ ...botonPrimario, opacity: enviando ? 0.6 : 1 }}>
          Confirmar
        </button>
        <button type="button" onClick={() => { setAbierto(false); setNota(''); setError(null) }} disabled={enviando} style={botonSecundario}>
          Cancelar
        </button>
      </div>
    </div>
  )
}
