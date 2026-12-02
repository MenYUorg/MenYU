import { useEffect, useId, useRef } from 'react'
import type { KeyboardEvent } from 'react'
import { AlertTriangle } from 'lucide-react'
import { useCerrarConEscape } from '../useCerrarConEscape'

// Confirmación de una acción que se pierde o no se puede deshacer, con el aspecto de las confirmaciones de la app
// ("¿Eliminar mesa?", "¿Cerrar mesa?") en lugar del `window.confirm` del navegador. Lo usan web-staff y web-admin.
// No conoce qué se confirma: cada pantalla pasa el texto y lo que hace cada botón.

export interface ConfirmarAccionProps {
  titulo: string
  texto: string
  /** Lo que dice el botón que sigue adelante ("Sí, salir"). */
  confirmar: string
  /** Lo que dice el botón que se arrepiente ("Seguir pidiendo"). */
  cancelar?: string
  onConfirmar: () => void
  /** También se llama con Escape y al tocar el fondo. */
  onCancelar: () => void
}

const ANARANJADO = '#E8563A'
const AZUL = '#2D3561'

export function ConfirmarAccion({ titulo, texto, confirmar, cancelar = 'Cancelar', onConfirmar, onCancelar }: ConfirmarAccionProps) {
  const idTitulo = useId()
  const idTexto = useId()
  const botonCancelar = useRef<HTMLButtonElement>(null)
  const botonConfirmar = useRef<HTMLButtonElement>(null)
  useCerrarConEscape(onCancelar)

  // El foco arranca en el botón seguro (el de arrepentirse), así un Enter sin mirar no pierde lo que se cargó, y al cerrar
  // vuelve adonde estaba (el botón que abrió la confirmación).
  useEffect(() => {
    const previo = document.activeElement instanceof HTMLElement ? document.activeElement : null
    botonCancelar.current?.focus()
    return () => { if (previo?.isConnected) previo.focus() }
  }, [])

  // Con la confirmación abierta el foco no se va a la pantalla de atrás: Tab y Mayús+Tab pasan de un botón al otro.
  function atraparElTab(e: KeyboardEvent) {
    if (e.key !== 'Tab') return
    e.preventDefault()
    const botones = [botonCancelar.current, botonConfirmar.current]
    const actual = botones.indexOf(document.activeElement as HTMLButtonElement)
    const siguiente = (actual + (e.shiftKey ? -1 : 1) + botones.length) % botones.length
    botones[siguiente]?.focus()
  }

  const boton = { flex: 1, minHeight: 44, padding: '10px 16px', borderRadius: 10, fontFamily: 'Montserrat, sans-serif', fontSize: 13, cursor: 'pointer' } as const

  return (
    <div
      onClick={onCancelar}
      style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.4)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 300, padding: 16 }}
    >
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={idTitulo}
        aria-describedby={idTexto}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={atraparElTab}
        style={{ background: 'white', width: 360, maxWidth: '100%', borderRadius: 16, padding: 28 }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12, marginBottom: 20 }}>
          <AlertTriangle size={32} color={ANARANJADO} aria-hidden="true" />
          <h3 id={idTitulo} style={{ fontFamily: 'Montserrat, sans-serif', fontWeight: 700, fontSize: 18, color: AZUL, margin: 0, textAlign: 'center' }}>
            {titulo}
          </h3>
          <p id={idTexto} style={{ fontFamily: 'Inter, sans-serif', fontSize: 13, color: '#6b7280', margin: 0, textAlign: 'center' }}>
            {texto}
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button
            ref={botonCancelar}
            type="button"
            onClick={onCancelar}
            style={{ ...boton, border: '1px solid #e5e7eb', background: 'white', color: '#374151', fontWeight: 600 }}
          >
            {cancelar}
          </button>
          <button
            ref={botonConfirmar}
            type="button"
            onClick={onConfirmar}
            style={{ ...boton, border: 'none', background: ANARANJADO, color: 'white', fontWeight: 700 }}
          >
            {confirmar}
          </button>
        </div>
      </div>
    </div>
  )
}
