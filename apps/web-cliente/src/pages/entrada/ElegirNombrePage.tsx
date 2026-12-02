import { useEffect, useId, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { AppHeader } from '../../components/AppHeader'
import { useSessionStore } from '../../store/sessionStore'
import { useComensalStore } from '../../store/comensalStore'
import { C } from '../../theme'

// ── Shared sub-components ─────────────────────────────────────────────────────

function ErrorBanner({ id, message }: { id: string; message: string }) {
  return (
    <div id={id} role="alert" style={{
      background: C.orangeSoft,
      border: `1px solid ${C.orange}`,
      borderRadius: 10,
      padding: '10px 14px',
    }}>
      <p style={{ fontFamily: 'Inter, sans-serif', fontSize: 13, color: C.error, margin: 0 }}>
        {message}
      </p>
    </div>
  )
}

// ── Page ──────────────────────────────────────────────────────────────────────

export function ElegirNombrePage() {
  const navigate = useNavigate()
  const sesionId = useSessionStore((s) => s.sesionId)
  const esAnfitrion = useSessionStore((s) => s.esAnfitrion)

  const [nombre, setNombre] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // El error es porque falta el nombre (y no, por ejemplo, porque el servidor lo rechazó): el campo queda inválido.
  const [faltaElNombre, setFaltaElNombre] = useState(false)
  const idDelCampo = useId()
  const idDelError = useId()
  const campo = useRef<HTMLInputElement>(null)

  // "¿Sos vos?": el nombre ya está en la mesa (otra pestaña, la cámara del celular abre el QR en una pestaña nueva): con el PIN
  // de la mesa se recupera en lugar de inventar otro nombre (B-114).
  const [puedeRecuperar, setPuedeRecuperar] = useState(false)
  const [recuperando, setRecuperando] = useState(false)
  const [pin, setPin] = useState('')
  const [errorPin, setErrorPin] = useState<string | null>(null)
  const [reclamando, setReclamando] = useState(false)
  const idDelPin = useId()
  const campoDelPin = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (recuperando) campoDelPin.current?.focus()
  }, [recuperando])

  const handleRecuperar = async () => {
    if (reclamando) return
    if (pin.trim().length === 0) {
      setErrorPin('Escribí el PIN de tu mesa.')
      campoDelPin.current?.focus()
      return
    }
    if (!sesionId) return
    setErrorPin(null)
    setReclamando(true)
    try {
      await useComensalStore.getState().reclamarComensal(sesionId, nombre.trim(), pin.trim())
      const { comensalId, error: comensalError } = useComensalStore.getState()
      if (comensalId) navigate('/menu', { replace: true })
      else setErrorPin(comensalError ?? 'No se pudo recuperar tu nombre. Intentá de nuevo.')
    } finally {
      setReclamando(false)
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (isSubmitting) return
    // "Continuar" no se apaga con el campo vacío (no diría por qué): al tocarlo se anuncia qué falta y el foco vuelve al campo.
    if (nombre.trim().length === 0) {
      setError('Escribí tu nombre para continuar.')
      setFaltaElNombre(true)
      campo.current?.focus()
      return
    }
    if (!sesionId) return

    setError(null)
    setIsSubmitting(true)
    try {
      await useComensalStore.getState().crearComensal(sesionId, nombre.trim(), esAnfitrion)
      const { comensalId, error: comensalError, errorStatus } = useComensalStore.getState()
      if (comensalId) {
        navigate('/menu', { replace: true })
      } else {
        setError(comensalError ?? 'No se pudo registrar tu nombre. Intentá de nuevo.')
        setPuedeRecuperar(errorStatus === 409)
      }
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <div style={{ minHeight: '100vh', background: C.bg }}>
      <AppHeader />

      <main style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        minHeight: '100vh',
        padding: '80px 24px 40px',
      }}>
        <div style={{ width: '100%', maxWidth: 380, marginTop: 32 }}>
          <h1 style={{
            fontFamily: 'Montserrat, sans-serif',
            fontWeight: 800,
            fontSize: 26,
            color: C.navy,
            margin: '0 0 10px',
            letterSpacing: '-0.02em',
          }}>
            ¿Cómo te llamás?
          </h1>
          <p style={{
            fontFamily: 'Inter, sans-serif',
            fontSize: 15,
            color: C.textSub,
            margin: '0 0 28px',
            lineHeight: 1.5,
          }}>
            Así te reconocemos en la mesa y sabemos qué pediste vos.
          </p>

          <form onSubmit={(e) => void handleSubmit(e)} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            <div>
              <label htmlFor={idDelCampo} style={labelStyle}>Tu nombre</label>
              {/* Sin `autoFocus`: al llegar el foco va al título (components/SeguimientoDeRuta.tsx) y el lector lo lee con la
                  explicación antes del campo; con el foco en el campo, el teclado del celular se abre y tapa todo. */}
              <input
                ref={campo}
                id={idDelCampo}
                type='text'
                autoComplete='name'
                maxLength={40}
                placeholder='Ej: Juan'
                value={nombre}
                aria-invalid={faltaElNombre ? true : undefined}
                aria-describedby={error ? idDelError : undefined}
                onChange={(e) => {
                  setNombre(e.target.value)
                  setError(null)
                  setFaltaElNombre(false)
                  // Es el nombre de antes el que se podía recuperar: con otro, ya no
                  setPuedeRecuperar(false)
                  setRecuperando(false)
                  setErrorPin(null)
                }}
                style={inputStyle}
              />
            </div>

            {error && <ErrorBanner id={idDelError} message={error} />}

            {puedeRecuperar && !recuperando && (
              <button type='button' onClick={() => setRecuperando(true)} style={linkBtnStyle}>
                ¿Sos vos? Recuperar mi nombre
              </button>
            )}

            {recuperando && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <p style={{ fontFamily: 'Inter, sans-serif', fontSize: 13, color: C.textSub, margin: 0, lineHeight: 1.5 }}>
                  Con el PIN de tu mesa (el que se usa para entrar sin escanear el QR) volvés a entrar como «{nombre.trim()}».
                </p>
                <div>
                  <label htmlFor={idDelPin} style={labelStyle}>PIN de la mesa</label>
                  <input
                    ref={campoDelPin}
                    id={idDelPin}
                    type='text'
                    inputMode='numeric'
                    autoComplete='off'
                    maxLength={8}
                    value={pin}
                    aria-invalid={errorPin ? true : undefined}
                    aria-describedby={errorPin ? `${idDelPin}-error` : undefined}
                    onChange={(e) => { setPin(e.target.value); setErrorPin(null) }}
                    onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void handleRecuperar() } }}
                    style={inputStyle}
                  />
                </div>
                {errorPin && <ErrorBanner id={`${idDelPin}-error`} message={errorPin} />}
                <button type='button' aria-disabled={reclamando} onClick={() => void handleRecuperar()} style={submitBtnStyle(reclamando)}>
                  {reclamando ? 'Recuperando...' : 'Recuperar mi nombre'}
                </button>
              </div>
            )}

            {/* Mientras se envía no se deshabilita (perdería el foco): se marca `aria-disabled` y no hace nada. */}
            <button type='submit' aria-disabled={isSubmitting} style={submitBtnStyle(isSubmitting)}>
              {isSubmitting ? 'Ingresando...' : 'Continuar'}
            </button>
          </form>
        </div>
      </main>
    </div>
  )
}

// ── Style constants ───────────────────────────────────────────────────────────

const labelStyle: React.CSSProperties = {
  display: 'block',
  fontFamily: 'Inter, sans-serif',
  fontWeight: 600,
  fontSize: 13,
  color: '#374151',
  marginBottom: 6,
}

const inputStyle: React.CSSProperties = {
  width: '100%',
  padding: '12px 14px',
  background: '#FFFFFF',
  border: `1.5px solid ${C.borderInput}`,
  borderRadius: 10,
  fontFamily: 'Inter, sans-serif',
  fontSize: 15,
  color: '#1A1A2E',
  boxSizing: 'border-box',
}

const linkBtnStyle: React.CSSProperties = {
  alignSelf: 'flex-start',
  padding: '4px 0',
  background: 'none',
  border: 'none',
  color: C.orange,
  fontFamily: 'Inter, sans-serif',
  fontWeight: 600,
  fontSize: 14,
  textDecoration: 'underline',
  cursor: 'pointer',
}

function submitBtnStyle(disabled: boolean): React.CSSProperties {
  return {
    width: '100%',
    padding: '15px 0',
    background: disabled ? '#ccc' : C.orange,
    color: C.white,
    border: 'none',
    borderRadius: 14,
    fontFamily: 'Montserrat, sans-serif',
    fontWeight: 700,
    fontSize: 16,
    cursor: disabled ? 'not-allowed' : 'pointer',
    marginTop: 4,
  }
}
